# PLT-13 · Observability: error tracking, metrics, alerting

Built into the app, with no extra service or package. Server side: `server/observability/`.
Admin screen: **Admin → Monitoring** (Overview · Errors · Alerts). Server-level checks such as
"is the app up", disk space and backups are done by `ops/healthcheck.sh` (INSTALLATION.md §10).

## What is collected

### Errors (`monitoring_error_events`, kept 30 days)

| Source | How |
|---|---|
| Server: every 5xx answer | `errorCaptureMiddleware` records it when the response finishes, also when a route catches its own error and replies `res.status(500).json(...)`. The real message and stack come from the error handler (`res.locals.monitoringError`) when the error passed through it. |
| Server: crashes | `uncaughtException` / `unhandledRejection` are recorded (at most 2 s wait) before the process restarts. |
| Server: background work | `captureError(err, { job: "..." })` from any job. |
| Browser | Uncaught errors, unhandled promise rejections and React render errors (`AppErrorBoundary`, which also shows a "Reload page" screen instead of a blank page), sent to `POST /api/monitoring/client-errors` (30 a minute per IP, at most 10 a page load). |

Each event has the release (`VERSION` + `BUILD_NUMBER`), the signed-in user, the request's correlation
id (the `X-Correlation-ID` response header, also printed in the server log), the route or page and the
user agent. Events are grouped by a fingerprint: source + message with ids, numbers and quoted values
removed + the first stack frame without line numbers. At most 20 events per group per minute are stored.

### Metrics (`monitoring_metric_samples`, one value a minute, kept 14 days)

| Metric | Meaning |
|---|---|
| `calls.finished_15m`, `calls.failed_15m`, `calls.failure_rate_15m` | Calls of the last 15 min on all three engines. Failed = status `failed`/`error`; busy, no-answer and cancelled are normal outcomes. |
| `messages.outbound_15m`, `messages.failed_15m`, `messages.failure_rate_15m` | Outbound messages (all channels) with a final delivery status; failed = `failed`/`undelivered`/`error`. |
| `webhooks.total_15m`, `webhooks.failed_15m`, `webhooks.failure_rate_15m` | Outgoing webhook deliveries to customers' systems. |
| `queue.automations_overdue` | Automation runs more than 5 min past their due time. |
| `queue.campaign_jobs_pending`, `queue.campaign_jobs_oldest_s` | Campaign calls waiting, and the age of the oldest. |
| `queue.notifications_overdue` | Notifications more than 5 min past their send time. |
| `errors.server_5m`, `errors.client_5m` | Errors recorded in the last 5 min. |
| `provider.<name>.requests_1m`, `.failures_1m`, `.p95_ms` | Calls to OpenAI, ElevenLabs, Twilio, Plivo, Meta and Resend in the last minute: count, failures (network error, 5xx, 429) and the 95th percentile time to response. Measured by one wrapper around `fetch` (`provider-latency.ts`), installed under the AI usage meter. |

Logs: the server writes JSON lines (`server/utils/logger.ts`) with the correlation id to
`logs/app.log` / `logs/app-error.log`, rotated daily and kept 14 days (`ops/logrotate-atlas-ai`).
The error table above is the searchable store for failures.

### Alerts (`monitoring_alerts`, resolved ones kept 180 days)

Rules are evaluated every minute (`MONITORING_JOB_MS`). A rule fires after **2 failing checks in a row**,
so an alert goes out within about 3 minutes, and resolves on the first healthy check. Each change is
sent **once**: an email to every active platform admin and to Admin → Branding → Admin Email, and an
in-app notification. Thresholds and on/off are set in Admin → Monitoring → Alerts.

| Rule | Default |
|---|---|
| Call failure rate | ≥ 30 % of finished calls failed in 15 min, with at least 10 finished calls |
| Work queue stuck | ≥ 50 overdue automation runs or notifications, or a campaign call pending for ≥ 600 s |
| Server error spike | ≥ 20 server errors in 5 min |
| Message delivery failures | ≥ 25 % of outbound messages failed in 15 min, with at least 20 messages |
| AI / telephony provider slow or failing | p95 ≥ 20 000 ms for any provider, or ≥ 20 % failed with at least 10 calls in a minute |
| Outgoing webhook failures | ≥ 10 failed deliveries in 15 min and ≥ 50 % of them |

## API

| Method | Path | Who |
|---|---|---|
| POST | `/api/monitoring/client-errors` | public, rate limited |
| GET | `/api/admin/monitoring/overview` · `/errors?source=&days=` · `/errors/:fingerprint` · `/alerts` | admin (Settings → system settings: read) |
| PUT | `/api/admin/monitoring/alerts/rules` | admin (Settings → system settings: update) |

---

## Runbook

For every alert: open **Admin → Monitoring → Errors** first. An error group that started at the same
time usually names the cause. Use the correlation id of an event to find the full request in
`logs/app.log` (`grep <id> logs/app.log`).

### Call failure rate

1. Overview → Providers: are Twilio / Plivo / ElevenLabs / OpenAI slow or failing? Check their status pages.
2. Errors: group errors from `/api/webhooks/twilio`, `/api/plivo`, `/api/twilio-openai`. "Invalid Twilio
   webhook signature" means `APP_DOMAIN` does not match the address Twilio calls (INSTALLATION.md §12).
3. Provider account: suspended, no balance, or the caller ID flagged as spam (the workspace's Phone
   numbers page and the campaign's Caller IDs show number health).
4. Credits: users without credits get refused calls; check Admin → Billing.
5. Pause the affected campaigns while you fix it (Campaigns → Pause).

### Work queue stuck

1. Is the app up and not restarting? `systemctl status atlas-ai`, `tail logs/app-error.log`.
2. Overdue automations: a step that keeps failing (Errors, route or job name), or the database is slow
   (`SELECT * FROM pg_stat_activity WHERE state <> 'idle'`).
3. Old pending campaign calls: calling hours or the daily cap may hold them on purpose (Campaign →
   details); otherwise check the provider as for call failures.
4. Overdue notifications: email or WhatsApp sending failing — Admin → Settings → SMTP → Test.
5. A restart (`sudo systemctl restart atlas-ai`) resumes the job loops; jobs are safe to resume.

### Server error spike

1. Errors → Server: the group with the highest count in the last minutes, its release and route.
2. Right after a deploy: compare the release; roll back if needed (INSTALLATION.md §11).
3. Database errors (connection, "relation does not exist"): check PostgreSQL is up and
   `npm run db:migrate:status` shows no pending migration.
4. One user only (`users` = 1): contact that user; often bad data in one record.

### Message delivery failures

1. Errors and the conversation's delivery status: which channel (WhatsApp, SMS, email)?
2. WhatsApp: Meta Business Manager → account quality, template status, payment method; error 131031 =
   account restricted (business verification).
3. SMS: Twilio console → Monitor → Messaging logs (carrier rejections, unregistered sender).
4. Email: Resend dashboard → domain still verified; bounces and complaints auto-pause campaigns.

### AI / telephony provider slow or failing

1. Overview → Providers shows which one. Check its status page (status.openai.com, status.elevenlabs.io,
   status.twilio.com).
2. 429 (rate limit) or failures on OpenAI: account quota and billing; consider a different model per
   feature (`*_MODEL` variables in `.env.example`).
3. Slow only: calls feel laggy to callers. Nothing to restart; it resolves when the provider recovers.

### Outgoing webhook failures

These are customers' own endpoints. Find the failing ones with
`SELECT webhook_id, status_code, error, created_at FROM webhook_logs WHERE NOT success ORDER BY created_at DESC LIMIT 50`;
the customer sees the same logs on their Webhooks page (`/app/flows/webhooks`). Usually their server
is down or the URL changed; each delivery is retried up to its maximum attempts. Contact the customer
if it persists.

## Tests

`server/tests/plt13-observability.test.ts`: grouping, flood cap, 5xx capture with user and correlation
id, provider timing through `fetch`, every alert rule, and the fire → no repeat → resolve lifecycle.
