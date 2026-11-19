# End-to-end and browser tests

These tests run the real app against a real PostgreSQL database, with fake AI, telephony and email
services. CI runs the critical journeys on every push and pull request, and every suite nightly
(`.github/workflows/ci.yml`, docs/PLT-12_TESTS_AND_CI.md). The unit tests (`server/tests`,
`npx vitest run`) are separate.

## Running them

From the project root, in **Git Bash** (Windows) or any shell (Linux / macOS):

```bash
bash tests/e2e/run.sh merge-e2e                         # one suite
bash tests/e2e/run.sh journey-e2e security-e2e          # several
bash tests/e2e/run.sh all                               # every suite, API and browser
EXTRA_ENV="SOME_SETTING=x" bash tests/e2e/run.sh chan-e2e   # extra settings for the test server
```

For each suite, `run.sh` does this:
1. stops whatever runs on port 5000;
2. starts a **test server** with fake service addresses, fast job timers, email switched off and
   development-only shortcuts (`DEV_OTP_LOG_ONLY`, `DEV_FALLBACK_PLAN=pro`, `SANDBOX_REGRESSION_DELAY_MS=1500`);
3. runs the suite and prints `passed / failed` and how long it took.

At the end it starts your normal development server again (not in CI: `E2E_CI=1`). Never run two at
once, because each one stops the server on port 5000.

**Needs:**
- The database. Locally: the Docker container `merged-db` (database `agentlabs`), or set
  `E2E_DB_CONTAINER` / `E2E_DB_NAME`. Anywhere: `E2E_DATABASE_URL=postgresql://…` uses `psql` directly (CI).
  The database must be migrated (`npm run db:migrate`).
- For browser suites (`ui-*`, part of `team-sections-e2e`): `playwright-core` in `tests/e2e/.tools`
  and Chromium (`cd tests/e2e/.tools && npm install playwright-core@1.56.1 && npx playwright-core install chromium`).
  `run.sh` finds Chromium in Playwright's usual cache folders; `E2E_CHROME` overrides it.

## What each suite covers

| Suite | Kind | What it checks |
|---|---|---|
| `journey-e2e` | API + database | A new customer's first journey: sign-up with an email code (wrong code refused), Free plan, a phone agent, a campaign (refused without an agent), contacts uploaded, the launch check, the calls' results and export |
| `merge-e2e` | API + database | Duplicate leads found and merged, refusals, history moved, the "All Leads" count |
| `chan-e2e` | API + database | One lead per person across chat and calls; WhatsApp, SMS and Instagram labels; the channel filter |
| `emp-ch-e2e` | API + database | AI employee phone call settings and chat look; Agents page edits kept; knowledge ticks on the create page |
| `inbound-e2e` | API + database | Incoming leads: intake, sources, routing |
| `calling-e2e` | API + database | Calling rules, DNC, hours, caps, callbacks |
| `messaging-e2e` | API + database | Suppressions, consent, unsubscribe links, SMS STOP / START |
| `security-e2e` | API + database | Account separation in every area, tokens, admin endpoints |
| `finance-e2e` | API + database | Ledger chain, approvals, AI-read invoices, checks, reports, owner statement |
| `agents-e2e` | API + database | Agent rules, versions and rollback, permissions matrix, sandbox and scenario runs, performance |
| `assistant-e2e` | API + database | AI assistant: reads from real data, Confirm / Cancel, approval rules, blocked ids, plans, streaming, team member roles and approvals |
| `inbox-e2e` | API + database | Inbox list, filters, unread, replies (web chat; SMS / email blocked before sending), notes, panel, snooze, close, AI suggestion, canned replies, handover, team members |
| `appointments-e2e` | API + database | Booking rules (hours, closed days, overlap, buffer, daily max, bad input), list, free times, edits (never the account or id), webhook edits, the guest's link (see, move, cancel), separation |
| `dashboard-e2e` | API + database | Layout (industry default, own order, reset), widgets' data, briefing and its text, briefing schedule and notification settings checks, Needs attention with the right buttons, a team member's view, separation |
| `hho-e2e` | API + database | Properties, owners, reservations (overlaps flagged), test smart lock and door codes, supplies (restock task, expense), concierge in approval mode, operations calendar, iCal links, owner portal link, separation |
| `maintenance-e2e` | API + database | Suppliers (matching, archive, import preview), tickets, quote rounds refused without a reachable supplier, booking under spend rules (auto / approve / reject, ledger), rating, fixed, separation |
| `staff-e2e` | API + database | Field staff, leave, availability, suggestions, tasks (links, reasons, checklist), dispatch recorded as not sent, the staff app link (accept, clock in/out once, checklist, damage report, done, decline → next person), separation |
| `prospecting-e2e` | API + database | Own-list import (duplicates merged, opted-out kept out), review filters, bulk status, edit, merge, delete, export, brief → search (fake AI), public opt-out (removed afterwards), admin pages refused, separation. Never runs a search against a data source |
| `team-sections-e2e` | API + browser | Team roles: Finance, Holiday homes (properties / maintenance), Prospecting — refused, granted, search, attention, assistant tools, the member's menu |
| `ui-calls` | Browser | Calls tabs and live count, Ctrl+K, Needs attention in the header, the redirects for Conversations, Chat Overview and Chat Settings |
| `ui-confirm` | Browser | "Are you sure?" uses the app's own dialog (Automations, Pipelines) |
| `ui-merge` | Browser | All Leads count, the Duplicates dialog, the Chat Leads redirect, the Channel filter |
| `ui-p3` | Browser (desktop + phone) | Properties (edit Wi-Fi), reservations (double-booking banner), operations week, maintenance (emergency banner, ticket note), supplier, staff, task (checklist, not-sent notice, comment), prospecting tabs; staff app and guest appointment link on a phone (accept, clock in, free times, fits the screen) |
| `ui-empch` | Browser | AI employee form (prompt templates, Phone and Website chat cards), Agents wizard, chatbot builder, knowledge ticks |

## How they are built

- `lib.mjs`: the shared helpers.
  - `makeUser` creates a test user with a workspace; deleting the user removes everything it owns.
  - `sql` / `one` query the database (`psql` through `E2E_DATABASE_URL`, or inside the Docker container).
  - `call` / `form` make API requests; `login`, `until` (wait for a condition).
  - `runHelper` runs a TypeScript helper with fake AI and blocked email.
  - `browserSession` opens a logged-in browser that collects page errors and any native popup.
- `helpers/*.mts`: call the server's own code for things that normally come from outside:
  - `call-lead`: a finished call through the CRM lead processor;
  - `capture-lead`: the AI's "Capture leads" tool on a channel.
- Suites that need AI start their own **fake OpenAI** on port 7814, which the test server points to
  (`OPENAI_API_URL`; every OpenAI client in the app goes through `server/utils/openai-client.ts`, so
  this covers the SDK too). Nothing reaches a real service.
- **The test server uses the real `.env`** (locally; CI has none). Suites never put real addresses on test data and never call "send" endpoints
  (briefing, test alerts, concierge send, quote rounds to reachable suppliers). A few app flows still try to email the
  test user's own `e2e-…@local.test` address (approval requests, finance digests). `run.sh` starts the test server with
  `RESEND_API_KEY`, `BULK_EMAIL_API_KEY` and `SMTP_HOST/USER/PASS` empty (the real `.env` has Resend keys), so those flows
  stop at "Email not enabled". Keep it that way.
- Every suite creates its own users (`e2e-…@local.test`) and deletes them at the end.
- `.tools/`: the browser-automation package (`playwright-core`). It is installed here only and is not a dependency of the app. To reinstall it: `cd tests/e2e/.tools && npm install playwright-core@1.56.1`.
- `shots/`: screenshots the browser suites take. `server.log`: the last test server's log.
- `.tools/`, `shots/` and `*.log` are git-ignored (`tests/e2e/.gitignore`).
