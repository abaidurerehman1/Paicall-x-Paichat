#!/bin/bash
# Runs end-to-end / browser suites one by one, each against a freshly started TEST server (fake service addresses,
# fast job timers), then starts the normal development server again.
#
#   bash tests/e2e/run.sh merge-e2e ui-calls          (from workspace/paicall, in Git Bash)
#   EXTRA_ENV="DEV_FALLBACK_PLAN=pro" bash tests/e2e/run.sh chan-e2e
#   bash tests/e2e/run.sh all                          (every suite in tests/e2e and tests/e2e/browser)
#
# Suites named ui-* live in browser/. Never run two of these at once: each stops the server on port 5000.
#
# Works on Windows (Git Bash) and Linux. E2E_CI=1 (CI): do not start the normal development server at
# the end, and print a failing suite's whole output. Database access: see tests/e2e/lib.mjs.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPDIR="$(cd "$HERE/../.." && pwd)"
LOG="$HERE/server.log"

# Browser suites: use E2E_CHROME, else the newest Chromium in Playwright's usual cache folders.
if [ -z "${E2E_CHROME:-}" ]; then
  for d in "${LOCALAPPDATA:-/nonexistent}/ms-playwright" "$HOME/AppData/Local/ms-playwright" "$HOME/.cache/ms-playwright"; do
    c=$(ls -d "$d"/chromium-*/chrome-*/chrome.exe "$d"/chromium-*/chrome-*/chrome 2>/dev/null | sort -V | tail -1)
    [ -n "$c" ] && { export E2E_CHROME="$c"; break; }
  done
fi

stop_server() {
  if command -v powershell.exe >/dev/null 2>&1; then
    powershell.exe -NoProfile -Command "Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id \$_.OwningProcess -Force }" >/dev/null 2>&1
  elif command -v fuser >/dev/null 2>&1; then
    fuser -k 5000/tcp >/dev/null 2>&1
  else
    kill $(lsof -t -iTCP:5000 -sTCP:LISTEN 2>/dev/null) >/dev/null 2>&1
  fi
  sleep 2
}
wait_up() {
  for i in $(seq 1 90); do curl -s -o /dev/null -w "%{http_code}" localhost:5000/api/health 2>/dev/null | grep -q 200 && return 0; sleep 2; done
  echo "server did not start (see $LOG)"; return 1
}
start_test_server() {
  stop_server
  (cd "$APPDIR" && env NODE_ENV=development MAINTENANCE_JOB_MS=2000 FINANCE_JOB_MS=4000 DASHBOARD_JOB_MS=2000 \
    HOSTAWAY_API_BASE_URL=http://localhost:7814 OPENAI_API_URL=http://localhost:7814 META_GRAPH_BASE_URL=http://localhost:7811 \
    META_APP_ID=test-meta-app META_APP_SECRET=test-meta-app-secret META_ES_CONFIG_ID=test-config META_WEBHOOK_VERIFY_TOKEN=test-verify \
    RESEND_API_KEY= BULK_EMAIL_API_KEY= SMTP_HOST= SMTP_USER= SMTP_PASS= DEV_OTP_LOG_ONLY=true \
    DEV_FALLBACK_PLAN=pro SANDBOX_REGRESSION_DELAY_MS=1500 MONITORING_JOB_MS=600000 \
    PMS_AI_DEBOUNCE_MS=300 WHATSAPP_AI_DEBOUNCE_MS=300 TURNSTILE_VERIFY_URL=http://localhost:7814/turnstile INBOUND_JOB_MS=500 ROUTING_JOB_MS=1500 \
    BROWSER_EXECUTABLE_PATH="${E2E_CHROME:-}" BROWSER_TEST_PROVIDER_URL=http://localhost:7815 BROWSER_LOGIN_MODE=live AIRBNB_BASE_URL=http://localhost:7831 AIRBNB_WATCH_RECONCILE_SECONDS=1 AIRBNB_WATCH_REFRESH_SECONDS=15 \
    APIFY_API_BASE=http://localhost:7819 APIFY_API_TOKEN=e2e-apify-token PROXY_IP_CHECK_URL=http://ip-check.e2e.test/ \
    META_INSTAGRAM_CONFIG_ID=test-ig-config \
    ${EXTRA_ENV} nohup npx tsx server/index.ts > "$LOG" 2>&1 &) >/dev/null 2>&1 </dev/null
  sleep 5
  wait_up
}

suites=("$@")
if [ "${suites[0]}" = "all" ]; then
  suites=()
  for f in "$HERE"/*-e2e.mjs "$HERE"/browser/ui-*.mjs; do [ -f "$f" ] && suites+=("$(basename "$f" .mjs)"); done
fi
[ ${#suites[@]} -eq 0 ] && { echo "usage: bash tests/e2e/run.sh <suite> [suite…] | all"; exit 2; }

mkdir -p "$HERE/shots"
failed=0
for t in "${suites[@]}"; do
  start_test_server || { [ -n "${E2E_CI:-}" ] && tail -50 "$LOG"; exit 1; }
  dir="$HERE"; case $t in ui-*) dir="$HERE/browser";; esac
  began=$SECONDS
  out=$(cd "$dir" && node "$t.mjs" 2>&1)
  summary=$(echo "$out" | grep -E 'passed, .* failed' | tail -1)
  echo "== $t: ${summary:-no result} ($((SECONDS - began)) s)"
  if echo "$summary" | grep -q " 0 failed"; then :; else
    failed=1
    # CI: the whole output, and the end of the server log (the artifact only keeps the last suite's log).
    if [ -n "${E2E_CI:-}" ]; then echo "$out"; echo "-- server log (last 60 lines) --"; tail -60 "$LOG"; else echo "$out" | grep -E "^FAIL" | head -20; fi
  fi
done

if [ -z "${E2E_CI:-}" ]; then
  # Back to the normal development server (real .env).
  stop_server
  (cd "$APPDIR" && NODE_ENV=development nohup npx tsx server/index.ts > "$HERE/normal-server.log" 2>&1 &) >/dev/null 2>&1 </dev/null
  wait_up && echo "normal server back up"
else
  stop_server
fi
exit $failed
