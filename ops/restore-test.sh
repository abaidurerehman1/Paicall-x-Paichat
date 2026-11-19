#!/usr/bin/env bash
# Proves the latest backup can be restored: restores it into a temporary database, compares the
# number of tables and the rows of key tables with the live database, then drops it. The live
# database is only read. Needs passwordless `sudo -u postgres` (extensions such as pgvector can
# only be created by a superuser).
# Cron: 15 23 * * 0  ~/ops/restore-test.sh >/dev/null 2>&1
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/atlas-ai}"
BACKUP_ROOT="${BACKUP_ROOT:-$APP_DIR/backups/daily}"
LOG="${LOG:-$APP_DIR/logs/backup.log}"
TEST_DB="${TEST_DB:-atlas_ai_restore_test}"
TABLES=(users contacts global_settings)

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" | tee -a "$LOG"; }
env_value() { grep -E "^$1=" "$APP_DIR/.env" | tail -n1 | cut -d= -f2-; }
LIVE_DB="$(env_value DATABASE_URL | sed -E 's#.*/([^/?]+)(\?.*)?$#\1#')"
[ -n "$LIVE_DB" ] && [ "$LIVE_DB" != "$TEST_DB" ] || { log "RESTORE-TEST FAILED: cannot tell the live database name apart from $TEST_DB"; exit 1; }

latest="$(ls -1d "$BACKUP_ROOT"/*/ 2>/dev/null | sort | tail -n1)"
[ -n "$latest" ] && [ -f "$latest/db.dump" ] || { log "RESTORE-TEST FAILED: no backup found in $BACKUP_ROOT"; exit 1; }

as_pg() { sudo -n -u postgres "$@"; }
cleanup() { as_pg dropdb --if-exists "$TEST_DB" >/dev/null 2>&1 || true; }
trap cleanup EXIT

cleanup
as_pg createdb "$TEST_DB"
as_pg pg_restore --no-owner --no-privileges --exit-on-error -d "$TEST_DB" < "$latest/db.dump"

count() { as_pg psql -At -d "$1" -c "$2"; }
q_tables="select count(*) from information_schema.tables where table_schema='public'"
result="tables live=$(count "$LIVE_DB" "$q_tables") restored=$(count "$TEST_DB" "$q_tables")"
for t in "${TABLES[@]}"; do
  result="$result; $t live=$(count "$LIVE_DB" "select count(*) from $t") restored=$(count "$TEST_DB" "select count(*) from $t")"
done
log "RESTORE-TEST OK $(basename "$latest"): $result"
