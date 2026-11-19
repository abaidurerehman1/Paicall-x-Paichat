#!/usr/bin/env bash
# Nightly backup: database (pg_dump custom format), uploaded files and .env, one dated folder per
# run under $BACKUP_ROOT. Checks the dump is readable, keeps the last $KEEP_DAYS days, logs to $LOG.
# Cron: 30 22 * * *  ~/ops/backup.sh >/dev/null 2>&1        (see INSTALLATION.md, section 10)
set -euo pipefail
umask 077

APP_DIR="${APP_DIR:-/opt/atlas-ai}"
BACKUP_ROOT="${BACKUP_ROOT:-$APP_DIR/backups/daily}"
KEEP_DAYS="${KEEP_DAYS:-14}"
LOG="${LOG:-$APP_DIR/logs/backup.log}"
FILE_DIRS=(uploads data client/public/uploads dist/public/uploads)

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >> "$LOG"; }
fail() { log "FAILED: $*"; exit 1; }

# Read only what is needed from .env (never source the whole file).
env_value() { grep -E "^$1=" "$APP_DIR/.env" | tail -n1 | cut -d= -f2-; }
DATABASE_URL="$(env_value DATABASE_URL)"
[ -n "$DATABASE_URL" ] || fail "DATABASE_URL missing in $APP_DIR/.env"

STAMP="$(date -u +%Y%m%d-%H%M)"
DEST="$BACKUP_ROOT/$STAMP"
mkdir -p "$DEST" "$(dirname "$LOG")"

# 1. Database
pg_dump --format=custom --no-owner --file="$DEST/db.dump" "$DATABASE_URL" \
  || { rm -rf "$DEST"; fail "pg_dump"; }
pg_restore --list "$DEST/db.dump" > /dev/null \
  || { rm -rf "$DEST"; fail "dump is not readable"; }

# 2. Uploaded files (only folders that exist)
existing=()
for d in "${FILE_DIRS[@]}"; do [ -d "$APP_DIR/$d" ] && existing+=("$d"); done
if [ ${#existing[@]} -gt 0 ]; then
  tar -czf "$DEST/files.tgz" -C "$APP_DIR" "${existing[@]}" || { rm -rf "$DEST"; fail "tar of uploaded files"; }
fi

# 3. Settings
cp "$APP_DIR/.env" "$DEST/env"

# 4. Keep the last $KEEP_DAYS days
find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -mtime +"$KEEP_DAYS" -exec rm -rf {} +

log "OK $STAMP db=$(du -h "$DEST/db.dump" | cut -f1) files=$(du -h "$DEST/files.tgz" 2>/dev/null | cut -f1 || echo -) total_kept=$(ls "$BACKUP_ROOT" | wc -l)"
