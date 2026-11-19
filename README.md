# Atlas AI

AI employees for small and mid-size businesses: voice agents that answer and place phone calls,
chat and messaging (website widget, WhatsApp, Messenger, Instagram, SMS, email), lead intake and
qualification, campaigns, appointments, prospecting, team tasks, holiday-home operations and
finance — in one multi-tenant web app.

**Version:** 5.3.5 (see [`VERSION`](VERSION)) · **Install and operate:** [INSTALLATION.md](INSTALLATION.md)

> **Never run `drizzle-kit push` / `npm run db:push`.** It is disabled on purpose: on an existing
> database it drops columns. The schema changes only through reviewed SQL migrations
> ([migrations/README.md](migrations/README.md)).

---

## What it does

| Area | Highlights | Details |
|---|---|---|
| Voice agents | Inbound and outbound calls on ElevenLabs + Twilio, Twilio + OpenAI Realtime or Plivo + OpenAI Realtime; barge-in, warm transfer, voicemail, live listening, pronunciation dictionary | `docs/CAL-*`, `docs/AGT-*` |
| Calling campaigns | Import and validate numbers, calling windows, consent and DNC, retries, pacing, live monitor | `docs/CAL-01-02_*`, `docs/CAL-03_*` |
| Chat and messaging | Website widget, WhatsApp Cloud API, Messenger, Instagram, SMS, email; one inbox with AI suggestions and handover | `docs/CHT-*`, `docs/PLT-06_*` |
| Leads | Web forms, ad leads (Meta, LinkedIn), qualification, routing, alerts, follow-ups | `docs/INB-*` |
| Campaigns | Email / SMS / WhatsApp campaigns with AI copy, approval, consent, tracking, reports | `docs/CMP-*` |
| Prospecting | Approved sources (Google Places, Companies House, Hunter), research with source records, review and outreach | `docs/PRO-*` |
| Appointments | Availability, Google / Microsoft calendar sync, reminders, guest manage links | `docs/INB-06-08-09-10_*` |
| Team operations | Tasks, field staff app, dispatch, reminders and escalation, performance reports | `docs/OPS-*` |
| Holiday homes | Properties and reservations (Hostaway or iCal), guest messaging, cleaning, maintenance, suppliers, quotes | `docs/HHO-*` |
| Finance | Expenses, quotes, invoices, payments, approvals, reports, Xero / QuickBooks / Google Sheets sync | `docs/FIN-*` |
| Platform | Workspaces and team roles, approvals, automations, integrations, AI assistant, MCP server, white-label branding, 11 languages | `docs/PLT-*`, `docs/MCP_SERVER.md` |

Payments: Stripe, Razorpay, PayPal, Paystack, Mercado Pago.

---

## Tech stack

- **Server:** Node.js 20+, Express, TypeScript, Drizzle ORM, PostgreSQL 16 with `pgvector`
- **Client:** React 18, Vite, Tailwind CSS, shadcn/ui, TanStack Query, i18next
- **Background work:** built-in Postgres job loops; optional BullMQ on Redis
- **Tests:** Vitest unit tests (`server/tests`), API and browser end-to-end suites (`tests/e2e`)

```
client/        React app (pages, components, i18n locales, public widget scripts)
server/        Express API, background jobs, providers, engines
shared/        Database schema (shared/schema.ts) and code shared by server and client
plugins/       Optional modules (team management, messaging, REST API)
migrations/    Reviewed SQL migrations (the only way the schema changes)
scripts/       Build, migration, deployment and maintenance scripts
ops/           Server scripts: backups, restore test, health check, log rotation
docs/          Feature documentation, one file per card group
tests/e2e/     End-to-end suites (API + browser) with fake providers
```

---

## Quick start (local development)

Requirements: Node.js 20+, PostgreSQL 16 with `pgvector` (the Docker image below includes it).

```bash
git clone <repository-url> atlas-ai && cd atlas-ai
npm ci

# Database (any PostgreSQL 16 with pgvector works)
docker run -d --name atlas-ai-db -p 5433:5432 \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=atlas_ai pgvector/pgvector:pg16

cp .env.example .env
# Set at least: NODE_ENV=development, DATABASE_URL=postgresql://postgres:postgres@localhost:5433/atlas_ai,
# JWT_SECRET, SESSION_SECRET, APP_URL=http://localhost:5000, OPENAI_API_KEY

npm run db:migrate          # creates every table
npm run dev                 # http://localhost:5000
```

On Windows, `npm run dev` fails in `cmd`/PowerShell because of the `NODE_ENV=` prefix; run it from
Git Bash instead: `NODE_ENV=development npx tsx server/index.ts`.

Create the first platform admin:

```bash
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='a-strong-password' npx tsx scripts/ensure-admin-user.ts
```

Every setting is documented in [`.env.example`](.env.example). Provider keys (Twilio, ElevenLabs,
Stripe, Meta, Google…) can also be entered in the app under **Admin → Settings / Payments /
Integrations**.

---

## Common commands

| Command | Purpose |
|---|---|
| `npm run dev` | Development server with hot reload |
| `npm run check` | TypeScript type check |
| `npx vitest run` | Unit tests |
| `bash tests/e2e/run.sh <suite…> \| all` | End-to-end suites against a local test server ([tests/e2e/README.md](tests/e2e/README.md)) |
| `npm run build` | Production build into `dist/` |
| `npm start` | Run the production build |
| `npm run db:generate -- --name=x` | Create a migration after editing `shared/schema.ts` |
| `npm run db:migrate` / `db:migrate:dist` | Apply migrations (development / production build) |
| `npm run db:migrate:status` | Show applied and pending migrations |
| `npm run db:check` | Check `schema.ts` and migrations are in sync |

On Windows, run Vitest from a path with an upper-case drive letter (PowerShell, `C:\…`); from Git
Bash (`/c/...`) every test file fails to load.

---

## Production

See [INSTALLATION.md](INSTALLATION.md): server requirements, building, migrations, running under
systemd or PM2, nginx and HTTPS, backups and restore, monitoring, upgrades and troubleshooting.

The deploy order is always **build → migrate → restart**.

## Contributing

- Change the schema only through a migration ([migrations/README.md](migrations/README.md)).
- Every push to `main` and every pull request runs CI: migration checks, type check, unit tests,
  the build and the API end-to-end suites ([.github/workflows/ci.yml](.github/workflows/ci.yml)).
- Add a variable to `.env.example` whenever the code reads a new one; a unit test enforces it.
- Never commit `.env`, keys (`*.pem`), uploaded files or `data/`.

## License

MIT
