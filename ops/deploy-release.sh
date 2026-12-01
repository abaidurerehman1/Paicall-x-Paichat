#!/usr/bin/env bash
# Installs a built release on the server (run by CI after every green push to main; can be run by hand).
#
#   bash <release-dir>/ops/deploy-release.sh <release-dir> [--dry-run]
#
# <release-dir> is the unpacked release (source + dist/ + built plugins), on the same disk as APP_DIR.
# The running app keeps serving until the swap:
#   1. carry over what only exists on the server (uploads, data, …) into the release; the .env is
#      written from the GitHub secrets when CI uploaded them (.env.from-github), else kept as it is
#   2. node_modules: reuse (hard links) when package-lock.json is unchanged, else `npm ci`
#   3. back up the database, apply migrations (node dist/migrate.js; stops on the first error)
#   4. stop → swap folders → start, then health-check
#   5. health check fails → the previous folder is put back and started again; exit 1
# Keeps the previous KEEP_RELEASES folders as <APP_DIR>.prev-<time> for manual rollback.
# --dry-run: steps 1–2 and `migrate --status` only; nothing on the live app changes.
set -euo pipefail

NEW="$(cd "${1:?usage: deploy-release.sh <release-dir> [--dry-run]}" && pwd)"
DRY_RUN="${2:-}"
APP_DIR="${APP_DIR:-$HOME/paicall-merged}"
SERVICE="${SERVICE:-paicall-merged}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:9301/api/health}"
KEEP_RELEASES="${KEEP_RELEASES:-2}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
# Server-only content, copied into the new release (files and folders, relative to APP_DIR).
CARRY=(.env .appointment-webhook-secret data uploads public exports kyc client/public/uploads dist/public/uploads)
# Moved (not copied) at the swap: large, and written to by the running app.
MOVE=(logs backups recordings)

say() { printf '[deploy %s] %s\n' "$(date -u +%T)" "$*"; }
die() { say "FAILED: $*"; exit 1; }

[ -f "$NEW/dist/index.js" ] && [ -f "$NEW/dist/migrate.js" ] || die "$NEW has no built dist/ (index.js, migrate.js)"
[ -d "$APP_DIR" ] || die "APP_DIR $APP_DIR does not exist"
[ "$NEW" != "$(cd "$APP_DIR" && pwd)" ] || die "the release folder is the live folder"

say "release $(cat "$NEW/VERSION" 2>/dev/null || echo ?) from $NEW into $APP_DIR (service $SERVICE)"

# 1. Server-only content. --update=none: files that ship with the release win; runtime files are added.
for p in "${CARRY[@]}"; do
  [ -e "$APP_DIR/$p" ] || continue
  if [ -d "$APP_DIR/$p" ]; then
    mkdir -p "$NEW/$p" && cp -a --update=none "$APP_DIR/$p/." "$NEW/$p/"
  else
    mkdir -p "$(dirname "$NEW/$p")" && cp -a "$APP_DIR/$p" "$NEW/$p"
  fi
done
say "server-only files carried over"

# 1b. Settings from GitHub (CI uploads them as .env.from-github): GitHub's values win; keys that exist
#     only in the server's .env are kept (and listed) so nothing disappears silently.
FROM_GITHUB="$NEW/.env.from-github"
if [ -f "$FROM_GITHUB" ]; then
  for k in DATABASE_URL JWT_SECRET SESSION_SECRET; do
    grep -qE "^$k=.+" "$FROM_GITHUB" || { rm -f "$FROM_GITHUB"; die "$k is missing from the GitHub secrets; .env not changed"; }
  done
  mkdir -p "$APP_DIR/backups"
  if [ -f "$APP_DIR/.env" ]; then
    cp "$APP_DIR/.env" "$APP_DIR/backups/env-before-deploy-$STAMP" && chmod 600 "$APP_DIR/backups/env-before-deploy-$STAMP"
  fi
  server_only="$(awk -F= 'NR==FNR { if ($0 ~ /^[A-Za-z_][A-Za-z0-9_]*=/) gh[$1]=1; next }
                         /^[A-Za-z_][A-Za-z0-9_]*=/ && !($1 in gh) { print }' "$FROM_GITHUB" "$APP_DIR/.env" 2>/dev/null || true)"
  umask_old="$(umask)"; umask 077
  {
    echo "# Written by ops/deploy-release.sh on $STAMP from the GitHub \"production\" secrets. Change keys there."
    cat "$FROM_GITHUB"
    if [ -n "$server_only" ]; then
      echo "# Kept from the server's previous .env (not in GitHub secrets):"
      printf '%s\n' "$server_only"
    fi
  } > "$NEW/.env"
  umask "$umask_old"
  rm -f "$FROM_GITHUB"
  say "settings written from GitHub secrets ($(grep -cE '^[A-Za-z_][A-Za-z0-9_]*=' "$NEW/.env") keys; previous .env in backups/env-before-deploy-$STAMP)"
  if [ -n "$server_only" ]; then
    say "kept server-only keys: $(printf '%s\n' "$server_only" | cut -d= -f1 | tr '\n' ' ')"
  fi
fi

# 2. Dependencies.
if [ -d "$APP_DIR/node_modules" ] && cmp -s "$APP_DIR/package-lock.json" "$NEW/package-lock.json"; then
  cp -al "$APP_DIR/node_modules" "$NEW/node_modules"
  say "dependencies unchanged: node_modules reused"
else
  say "dependencies changed: npm ci (the live app keeps running)"
  (cd "$NEW" && npm ci --no-audit --no-fund) || die "npm ci"
fi

if [ "$DRY_RUN" = "--dry-run" ]; then
  (cd "$NEW" && node dist/migrate.js --status) || die "migration status"
  say "dry run finished: nothing on the live app was changed ($NEW can be removed)"
  exit 0
fi

# 3. Database backup, then migrations (still before the swap: migrations only add to the schema).
DATABASE_URL="$(grep -E '^DATABASE_URL=' "$APP_DIR/.env" | tail -n1 | cut -d= -f2-)"
mkdir -p "$APP_DIR/backups"
pg_dump --format=custom --no-owner --file="$APP_DIR/backups/db-before-deploy-$STAMP.dump" "$DATABASE_URL" || die "database backup"
chmod 600 "$APP_DIR/backups/db-before-deploy-$STAMP.dump"
say "database backed up: backups/db-before-deploy-$STAMP.dump"
(cd "$NEW" && node dist/migrate.js) || die "migrations (the live app was not touched)"

# 4. Swap.
PREV="$APP_DIR.prev-$STAMP"
sudo -n systemctl stop "$SERVICE"
mv "$APP_DIR" "$PREV"
mv "$NEW" "$APP_DIR"
for p in "${MOVE[@]}"; do [ -e "$PREV/$p" ] && rm -rf "$APP_DIR/$p" && mv "$PREV/$p" "$APP_DIR/$p"; done
sudo -n systemctl start "$SERVICE"
say "swapped and started; checking health"

healthy() {
  for _ in $(seq 1 45); do
    [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$HEALTH_URL")" = 200 ] && return 0
    sleep 2
  done
  return 1
}

if ! healthy; then
  say "health check failed: putting the previous version back"
  sudo -n systemctl stop "$SERVICE" || true
  for p in "${MOVE[@]}"; do [ -e "$APP_DIR/$p" ] && rm -rf "$PREV/$p" && mv "$APP_DIR/$p" "$PREV/$p"; done
  mv "$APP_DIR" "$APP_DIR.failed-$STAMP"
  mv "$PREV" "$APP_DIR"
  sudo -n systemctl start "$SERVICE"
  healthy && say "previous version is running again" || say "previous version did not come back either: check now"
  die "release $STAMP rolled back (kept in $APP_DIR.failed-$STAMP)"
fi
say "healthy"

# 5. Keep the newest KEEP_RELEASES previous folders (and the newest failed one). The globs may match
#    nothing; nullglob keeps that from being an error under `set -e -o pipefail`.
prune() { # prune <keep> <glob…>
  local keep="$1"; shift
  local found=("$@")
  [ ${#found[@]} -gt "$keep" ] || return 0
  printf '%s\n' "${found[@]}" | sort | head -n -"$keep" | xargs -r rm -rf
}
shopt -s nullglob
prune "$KEEP_RELEASES" "$APP_DIR".prev-*
prune 1 "$APP_DIR".failed-*
shopt -u nullglob
say "done: release $STAMP is live"
