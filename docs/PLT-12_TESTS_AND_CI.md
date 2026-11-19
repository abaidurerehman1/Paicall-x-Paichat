# PLT-12 · Automated tests and CI

## What runs, and when

`.github/workflows/ci.yml`:

| Job | When | What it proves |
|---|---|---|
| Schema & migrations | every push to `main` and every pull request | `schema.ts` and `migrations/` agree; every migration applies to an empty database; a second run changes nothing |
| Type check & unit tests (coverage) | every push / PR | `tsc` passes; all Vitest unit tests pass; coverage stays above the thresholds (below) |
| Production build | every push / PR | `npm run build` produces the server, the migrator and the client |
| End-to-end (critical) | every push / PR | the six critical journeys against a real PostgreSQL with fake providers (below) |
| End-to-end (full) | nightly 01:30 UTC, and on demand (Actions → CI → Run workflow) | every suite in `tests/e2e`, including the browser ones |
| Deploy to production | every push to `main`, **only after all of the above passed** | the tested build is installed on the live server: database backup → migrations → swap → health check, automatic rollback on failure |

Failing logs and screenshots of end-to-end runs are attached to the run as artifacts; the coverage
report is attached to every run.

### Critical journeys (every push / PR)

| Suite | Journey |
|---|---|
| `journey-e2e` | Sign up with an email code → Free plan → create a phone agent → create a campaign → upload contacts → launch check → results of the calls and export |
| `security-e2e` | Account separation in every area: another account can neither read, change nor delete; tokens; admin endpoints |
| `inbound-e2e` | Incoming leads: intake from each source, then routing |
| `appointments-e2e` | Booking rules, free times, the guest's link (see, move, cancel) |
| `messaging-e2e` | Consent, suppressions, unsubscribe links, SMS STOP / START |
| `finance-e2e` | The finance ledger chain, approvals, AI-read invoices, checks, reports, the owner statement |

Measured locally (19 Nov 2026): 228 checks, about 1½ minutes of test time and 6½ minutes in total
including a fresh server start for each suite — under the 10-minute target. Run them with `bash tests/e2e/run.sh journey-e2e security-e2e inbound-e2e appointments-e2e messaging-e2e finance-e2e`.

Nothing in any suite reaches a real provider: the test server gets fake OpenAI / Meta / Hostaway /
Twilio / Plivo addresses, every OpenAI client honours `OPENAI_API_URL` (`server/utils/openai-client.ts`),
and email is switched off.

## Coverage

`npx vitest run --coverage` (also in CI) writes `coverage/` (HTML report: `coverage/index.html`).
Thresholds are in `vitest.config.ts`; the run fails below them:

| Scope | Lines / statements / functions / branches |
|---|---|
| Whole server + shared code (floor) | 9 / 9 / 12 / 10 % — the level of Nov 2026; raise it as tests are added, never lower it |
| `server/observability/**` (PLT-13) | 85 / 85 / 85 / 65 % (now 94 % of lines) |

Why the floor is low: most of the server (routes, providers, `server/services`) is exercised by the
end-to-end suites, which unit-test coverage does not measure. `server/services` has about 1 % unit
coverage today. Reaching 60 % there is a separate piece of work (unit tests with faked Twilio,
ElevenLabs and email clients, file by file); new modules get their own threshold entry when they land.

## Making CI block merges (one-time, in GitHub)

The workflow reports pass / fail on every pull request; to make a failure **block** the merge:

1. GitHub → the repository → **Settings → Branches → Add branch ruleset** (or *Branch protection rule*) for `main`.
2. Turn on **Require a pull request before merging**.
3. Turn on **Require status checks to pass**, and add: `Schema & migrations`, `Type check & unit tests (coverage)`,
   `Production build`, `End-to-end (critical)`.
4. Turn on **Block force pushes**. Save.

From then on, work goes through a branch and a pull request; a red check blocks the merge button.

## Automatic deploys (continuous deployment)

Every push to `main` whose checks **all** pass is installed on the live server. A push with a failing
check is never deployed. There is no staging server (decided Nov 2026); the safety comes from the
checks, the database backup and the automatic rollback.

How a deploy runs (`deploy-production` job + `ops/deploy-release.sh`, which ships inside each release):

1. The `build` job packages exactly what was tested: the committed files + `dist/` + built plugins.
2. The release is unpacked on the server next to the live app (`~/releases/…`); the live app keeps serving.
3. Server-only files are carried over: `.appointment-webhook-secret`, `data/`, `uploads/`,
   `public/`, `exports/`, `kyc/`, `client/public/uploads/`, `dist/public/uploads/`. The `.env` is
   written from the `production` secrets (below).
4. `node_modules` is reused (hard links) when `package-lock.json` is unchanged; otherwise `npm ci`
   runs in the new folder (about 4 minutes, still no downtime).
5. The database is backed up (`backups/db-before-deploy-<time>.dump`), then migrations run. A failing
   migration stops the deploy; the live app was not touched.
6. Stop → swap folders → start (a few seconds of downtime); `logs/` and `backups/` move along.
7. Health check (`/api/health`, up to 90 s). If it fails, the previous folder is put back and started,
   and the job turns red. The previous 2 versions stay as `<app>.prev-<time>` for a manual rollback.

Manual rollback to the previous version: `sudo systemctl stop paicall-merged && mv ~/paicall-merged
~/paicall-merged.bad && mv ~/paicall-merged.prev-<time> ~/paicall-merged && mv ~/paicall-merged.bad/{logs,backups}
~/paicall-merged/ && sudo systemctl start paicall-merged` (restore the matching `db-before-deploy-*.dump`
too if a migration changed data). To test the script without changing anything:
`bash <release>/ops/deploy-release.sh <release> --dry-run`.

### One-time setup (GitHub → repository → Settings)

Until these exist the job is skipped (shown green with a notice), so pushing is safe before setup.

1. **An SSH key for deploys.** A dedicated key pair; its public half goes into `~/.ssh/authorized_keys`
   of the server user (as the other sites on that server do with their `github-actions-deploy` keys).
2. **Environments → New environment `production`**, then add these **secrets** to it:

| Secret | Value |
|---|---|
| `DEPLOY_SSH_KEY` | the private key file of the deploy key (whole content) |
| `DEPLOY_KNOWN_HOSTS` | output of `ssh-keyscan -p <port> <server>` (pins the server's identity) |
| `DEPLOY_HOST` | the server address |
| `DEPLOY_PORT` | the SSH port |
| `DEPLOY_USER` | the SSH user |

   **The app's settings live here too: GitHub is the source of truth for the server's `.env`.** Every
   other secret of the `production` environment (same names as in `.env`: `DATABASE_URL`,
   `JWT_SECRET`, `OPENAI_API_KEY`, `STRIPE_SECRET_KEY`, …) is written into the server's `.env` on
   every deploy. Rules (`ops/deploy-release.sh`, step 1b):
   - GitHub's value wins; a key that exists only in the server's `.env` is kept and named in the log.
   - The previous `.env` is saved as `backups/env-before-deploy-<time>`.
   - The deploy stops without touching anything if `DATABASE_URL`, `JWT_SECRET` or `SESSION_SECRET` is missing.

   **To change a key:** `gh secret set NAME --env production` (or Settings → Environments → production),
   then GitHub → Actions → CI → **Run workflow** with **deploy** ticked (or push to `main`). Editing
   the server's `.env` by hand is undone by the next deploy for keys that exist in GitHub.
3. Optional **variable** `PUBLIC_URL` (e.g. `https://app.example.com`) for an extra public health check.
4. Optional: in the `production` environment, **Required reviewers** makes every deploy wait for a click.

**Switch automatic deploys off**: repository variable `PRODUCTION_DEPLOY` = `disabled`
(Settings → Secrets and variables → Actions → Variables). Delete it to switch them on again.
