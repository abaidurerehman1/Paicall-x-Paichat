#!/usr/bin/env bash
# Every 5 minutes from cron. Checks the app, the public website, free disk space and the nightly
# backup. Emails ALERT_TO once when a check starts failing (after 2 failed runs in a row, so a
# restart does not alert) and once when it recovers, through the Resend API with the app's own
# RESEND_API_KEY and SMTP_FROM_EMAIL. `--test-mail` sends one message to prove delivery.
# Cron: */5 * * * *  ~/ops/healthcheck.sh >/dev/null 2>&1
# In-app alerts on calls, queues and errors are separate: Admin → Monitoring (docs/PLT-13_OBSERVABILITY.md).
set -uo pipefail

APP_DIR="${APP_DIR:-/opt/atlas-ai}"
SERVICE="${SERVICE:-atlas-ai}"                       # systemd unit, shown in alerts
LOCAL_HEALTH_URL="${LOCAL_HEALTH_URL:-http://127.0.0.1:5000/api/health}"
STATE_DIR="${STATE_DIR:-$HOME/ops/state}"
LOG="${LOG:-$APP_DIR/logs/healthcheck.log}"
FAILS_BEFORE_ALERT="${FAILS_BEFORE_ALERT:-2}"
MIN_FREE_PCT="${MIN_FREE_PCT:-10}"
BACKUP_MAX_AGE_HOURS="${BACKUP_MAX_AGE_HOURS:-26}"

mkdir -p "$STATE_DIR" "$(dirname "$LOG")"
log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >> "$LOG"; }
env_value() { grep -E "^$1=" "$APP_DIR/.env" | tail -n1 | cut -d= -f2-; }

PUBLIC_URL="${PUBLIC_URL:-$(env_value APP_URL)}"
ALERT_TO="${ALERT_TO:-$(env_value ADMIN_EMAIL)}"

send_mail() { # subject, text
  local key from body
  key="$(env_value RESEND_API_KEY)"; from="$(env_value SMTP_FROM_EMAIL)"
  [ -n "$key" ] && [ -n "$from" ] && [ -n "$ALERT_TO" ] \
    || { log "cannot email: RESEND_API_KEY, SMTP_FROM_EMAIL or ALERT_TO missing"; return 1; }
  body="$(SUBJECT="$1" TEXT="$2" FROM="$from" TO="$ALERT_TO" node -e \
    'process.stdout.write(JSON.stringify({from:`Monitor <${process.env.FROM}>`,to:[process.env.TO],subject:process.env.SUBJECT,text:process.env.TEXT}))')"
  curl -s -o /dev/null -w '%{http_code}' --max-time 20 -X POST https://api.resend.com/emails \
    -H "Authorization: Bearer $key" -H 'Content-Type: application/json' -d "$body" | grep -q '^20' \
    || { log "email to $ALERT_TO failed"; return 1; }
}

if [ "${1:-}" = "--test-mail" ]; then
  send_mail "Monitor installed" "Monitoring is active: the app, the website, free disk space and the nightly backup are checked every 5 minutes. You get one email when a check fails and one when it recovers." \
    && echo "test mail sent to $ALERT_TO"
  exit
fi

# check <id> <name> <ok:0|1> <detail>: counts failures per check and alerts on state changes.
check() {
  local id="$1" name="$2" ok="$3" detail="$4" f="$STATE_DIR/$1" fails=0 alerted=0
  [ -f "$f" ] && read -r fails alerted < "$f"
  if [ "$ok" = 1 ]; then
    if [ "$alerted" = 1 ]; then
      send_mail "RESOLVED: $name" "Recovered at $(date -u '+%F %T UTC'). $detail" && log "resolved $name"
    fi
    echo "0 0" > "$f"; return
  fi
  fails=$((fails + 1))
  log "fail $name ($fails): $detail"
  if [ "$fails" -ge "$FAILS_BEFORE_ALERT" ] && [ "$alerted" = 0 ]; then
    send_mail "ALERT: $name" "Failing for about $((fails * 5)) minutes ($(date -u '+%F %T UTC')). $detail
Host $(hostname), app $APP_DIR, logs in $APP_DIR/logs." && alerted=1
  fi
  echo "$fails $alerted" > "$f"
}

code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$LOCAL_HEALTH_URL")"
check app "app not responding" "$([ "$code" = 200 ] && echo 1 || echo 0)" "$LOCAL_HEALTH_URL answered $code; service: $(systemctl is-active "$SERVICE" 2>/dev/null)."

if [ -n "$PUBLIC_URL" ]; then
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$PUBLIC_URL/api/health")"
  check website "website unreachable" "$([ "$code" = 200 ] && echo 1 || echo 0)" "$PUBLIC_URL/api/health answered $code (proxy, DNS or certificate)."
fi

free_pct="$(df --output=pcent / | tail -1 | tr -dc '0-9')"; free_pct=$((100 - free_pct))
check disk "disk almost full" "$([ "$free_pct" -ge "$MIN_FREE_PCT" ] && echo 1 || echo 0)" "Free disk space on / is ${free_pct}%."

# The newest "OK" line in backup.log and its rotated copies (logrotate empties backup.log every night,
# before that night's backup). Restore-test lines ("RESTORE-TEST OK") are not backups.
last_ok="$(zcat -f "$APP_DIR"/logs/backup.log* 2>/dev/null | grep -E '^[^ ]+ OK ' | sort | tail -n1 | cut -d' ' -f1)"
age_h=999; [ -n "$last_ok" ] && age_h=$(( ($(date -u +%s) - $(date -u -d "$last_ok" +%s)) / 3600 ))
check backup "nightly backup missing" "$([ "$age_h" -le "$BACKUP_MAX_AGE_HOURS" ] && echo 1 || echo 0)" "Last successful backup: ${last_ok:-never} (${age_h}h ago). See logs/backup.log."
