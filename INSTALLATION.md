# Installing and operating Atlas AI

For administrators who install, upgrade and run Atlas AI 5.x on a Linux server. Local development
is in the [README](README.md). Every environment variable is documented in [`.env.example`](.env.example).

> **Never run `drizzle-kit push` or `npm run db:push`.** It is disabled because it drops columns on
> an existing database. Use the migrations described below.

1. [Requirements](#1-requirements)
2. [Prepare the server](#2-prepare-the-server)
3. [Database](#3-database)
4. [Get and build the app](#4-get-and-build-the-app)
5. [Configure](#5-configure)
6. [Migrate and create the first admin](#6-migrate-and-create-the-first-admin)
7. [Run the app](#7-run-the-app)
8. [Web server and HTTPS](#8-web-server-and-https)
9. [Connect providers](#9-connect-providers)
10. [Backups, restore and monitoring](#10-backups-restore-and-monitoring)
11. [Upgrading](#11-upgrading)
12. [Troubleshooting](#12-troubleshooting)

---

## 1. Requirements

| | Minimum | Recommended |
|---|---|---|
| CPU / RAM | 1 vCPU / 2 GB (build elsewhere) | 2 vCPU / 4 GB |
| Disk | 20 GB | 40 GB+ (recordings, uploads, backups) |
| OS | Ubuntu 22.04 / 24.04 | Ubuntu 24.04 |
| Node.js | 20 | 20 or 22 LTS |
| PostgreSQL | 16 with the `pgvector` extension | same |
| Public HTTPS address | required for phone, messaging and payment webhooks | |

The production build (`npm run build`) needs about 3 GB of RAM. On a small server, build on another
machine with the same Node version and copy `dist/` (section 11 shows how).

## 2. Prepare the server

```bash
sudo apt-get update
sudo apt-get install -y curl ca-certificates git build-essential nginx
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs
sudo apt-get install -y postgresql-16 postgresql-16-pgvector
```

`scripts/ec2-bootstrap.sh` does the same on a fresh Ubuntu machine and creates the database.

## 3. Database

```bash
sudo -u postgres psql <<'SQL'
CREATE USER atlas_ai WITH PASSWORD 'a-long-random-password';
CREATE DATABASE atlas_ai OWNER atlas_ai;
\c atlas_ai
CREATE EXTENSION IF NOT EXISTS vector;
GRANT ALL ON SCHEMA public TO atlas_ai;
SQL
```

Keep PostgreSQL listening on `localhost` only (the default).

## 4. Get and build the app

```bash
sudo mkdir -p /opt/atlas-ai && sudo chown "$USER" /opt/atlas-ai
git clone <repository-url> /opt/atlas-ai
cd /opt/atlas-ai
npm ci
npm run build          # writes dist/ (client, server and dist/migrate.js)
```

## 5. Configure

```bash
cp .env.example .env
chmod 600 .env
nano .env
```

Set at least the **"1. Required to start"** section:

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `PORT` | the port the app listens on, e.g. `5000` |
| `DATABASE_URL` | `postgresql://atlas_ai:<password>@localhost:5432/atlas_ai` |
| `JWT_SECRET`, `SESSION_SECRET` | two different values from `openssl rand -hex 32` |
| `APP_URL`, `APP_DOMAIN`, `BASE_URL` | your public HTTPS address, e.g. `https://app.example.com` |
| `TRUST_PROXY` | `1` when nginx or another proxy sits in front of the app |

Then the providers you use (OpenAI, ElevenLabs, Twilio, Resend…). Keep a copy of `JWT_SECRET`
(or `INTEGRATIONS_ENCRYPTION_KEY`): stored provider tokens are encrypted with it, and changing it
means every integration has to be connected again.

## 6. Migrate and create the first admin

```bash
npm run db:migrate:dist      # creates every table; safe to run again
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='a-strong-password' npx tsx scripts/ensure-admin-user.ts
```

`npm run db:migrate:status` lists applied and pending migrations.

## 7. Run the app

### systemd (recommended)

`/etc/systemd/system/atlas-ai.service`:

```ini
[Unit]
Description=Atlas AI
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
Type=simple
User=atlas
WorkingDirectory=/opt/atlas-ai
Environment=NODE_ENV=production
ExecStart=/usr/bin/node dist/index.js
Restart=always
RestartSec=5
MemoryHigh=1200M
MemoryMax=1536M
StandardOutput=append:/opt/atlas-ai/logs/app.log
StandardError=append:/opt/atlas-ai/logs/app-error.log

[Install]
WantedBy=multi-user.target
```

```bash
mkdir -p /opt/atlas-ai/logs
sudo systemctl daemon-reload
sudo systemctl enable --now atlas-ai
curl -s http://127.0.0.1:5000/api/health      # {"status":"ok",...}
```

### PM2 (alternative)

```bash
sudo npm install -g pm2
pm2 start ecosystem.config.cjs --env production    # process name: atlas-ai (PM2_APP_NAME)
pm2 save && pm2 startup
```

## 8. Web server and HTTPS

`/etc/nginx/sites-available/atlas-ai`:

```nginx
server {
    listen 80;
    server_name app.example.com;
    client_max_body_size 25m;

    location / {
        proxy_pass http://127.0.0.1:5000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;          # call audio and live updates use WebSockets
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/atlas-ai /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d app.example.com --redirect
```

**Behind another proxy that terminates HTTPS** (a hosting front proxy or load balancer): keep
nginx on port 80, set `proxy_set_header X-Forwarded-Proto https;` and `TRUST_PROXY=1`, so the app
builds `https://` links and sets secure cookies.

## 9. Connect providers

Webhook and callback addresses to enter in each provider's dashboard (replace the domain):

| Provider | Address |
|---|---|
| Google, Microsoft, Meta, Xero, QuickBooks, HubSpot (OAuth redirect URI) | `https://app.example.com/api/integrations/oauth/callback` |
| Meta: WhatsApp, Page (leads, Messenger), Instagram webhooks | `https://app.example.com/api/webhooks/messaging/meta` + `META_WEBHOOK_VERIFY_TOKEN` |
| ElevenLabs post-call webhook | `https://app.example.com/api/webhooks/elevenlabs` |
| Resend (campaign email) | `https://app.example.com/api/webhooks/bulk-email/resend` |
| Stripe / Razorpay / PayPal / Paystack / Mercado Pago | `https://app.example.com/api/<stripe\|razorpay\|paypal\|paystack\|mercadopago>/webhook` |

Twilio and Plivo numbers, ElevenLabs agents and Hostaway connections are pointed at the app
automatically when they are connected or bought in the app. After changing the public address,
restart the app: on start-up it re-points the ElevenLabs agents' tools to the new address.

The feature documents in `docs/` list the provider settings each module needs.

## 10. Backups, restore and monitoring

The `ops/` folder holds the server scripts. Copy it outside the app folder, so upgrades never
replace your copy, and adjust the settings at the top of each script.

| Script | Schedule | What it does |
|---|---|---|
| `ops/backup.sh` | nightly | Database (`pg_dump`), uploaded files and `.env` into a dated folder; keeps 14 days; checks the dump is readable |
| `ops/restore-test.sh` | weekly | Restores the latest backup into a temporary database, compares tables and row counts with the live one, removes it |
| `ops/healthcheck.sh` | every 5 minutes | App, public website, disk space and last backup; emails the admin once on failure and once on recovery |
| `ops/logrotate-atlas-ai` | daily | Rotates `logs/*.log`, keeps 14 days |

```bash
mkdir -p ~/ops && cp /opt/atlas-ai/ops/*.sh ~/ops/ && chmod 700 ~/ops/*.sh
sudo install -m 644 /opt/atlas-ai/ops/logrotate-atlas-ai /etc/logrotate.d/atlas-ai
crontab -e
#   */5 * * * *  ~/ops/healthcheck.sh >/dev/null 2>&1
#   30 22 * * *  ~/ops/backup.sh >/dev/null 2>&1
#   15 23 * * 0  ~/ops/restore-test.sh >/dev/null 2>&1
~/ops/backup.sh && ~/ops/restore-test.sh      # prove both work now
~/ops/healthcheck.sh --test-mail              # prove alerts reach you
```

Backups on the same server are lost with the server: copy `backups/daily/` to another place as
well (another server, S3, Backblaze B2).

**Restore** a backup:

```bash
sudo systemctl stop atlas-ai
pg_restore --clean --if-exists --no-owner -d "$DATABASE_URL" backups/daily/<stamp>/db.dump
tar -xzf backups/daily/<stamp>/files.tgz -C /opt/atlas-ai
sudo systemctl start atlas-ai
```

In the app, **Admin → Monitoring** shows recent server and browser errors and the alert rules for
calls and queues (see `docs/PLT-13_OBSERVABILITY.md`).

## 11. Upgrading

**Automatic (recommended):** with the deploy secrets set in GitHub, every push to `main` that passes CI
is installed by `ops/deploy-release.sh` — backup, migrations, swap, health check and automatic rollback
(docs/PLT-12_TESTS_AND_CI.md, "Automatic deploys"). The manual steps below do the same by hand.

1. **Back up** (`~/ops/backup.sh`) and copy the current `dist/` to `backups/dist-before-<date>`.
2. **Get the new version** (`git pull`) and run `npm ci` if `package.json` changed.
3. **Build** (`npm run build`), or build on another machine and copy `dist/` over.
4. **Migrate**: `npm run db:migrate:dist`. It stops at the first error and the running version keeps serving.
5. **Restart**: `sudo systemctl restart atlas-ai`, then check `curl -s http://127.0.0.1:5000/api/health`.

When copying `dist/` from another machine, keep the server's `dist/public/uploads/` (files uploaded
there): extract the new build next to the old one and copy `dist/public/uploads/` across before
switching.

`scripts/deploy-ec2.sh` automates steps 2–5 over SSH (settings: section 14 of `.env.example`).

**Rollback:** stop the app, put the previous `dist/` back, restore the database backup taken in
step 1 if a migration changed data, start the app.

**Upgrading an install from before the chat-platform merge** (versions before 5.0, created with
`db:push`): the migration runner recognises the existing tables, records the baseline without
executing it, and applies only the newer migrations. Run `npm run db:migrate:status` first to see
what will run.

## 12. Troubleshooting

| Symptom | Check |
|---|---|
| App does not start | `tail -50 logs/app-error.log`; `DATABASE_URL` and `JWT_SECRET` are required in production |
| Login loops or "not authenticated" over http | Without HTTPS set `COOKIE_SECURE=false` temporarily; with a proxy set `TRUST_PROXY=1` |
| Links and webhooks use `http://` or the wrong host | `APP_URL`, `APP_DOMAIN`, `BASE_URL` and the proxy's `X-Forwarded-Proto` header |
| Calls connect and hang up silently | Webhook signature failures in the log: `APP_DOMAIN` must equal the address Twilio calls |
| Emails not sent | Admin → Settings → SMTP → Test; with Resend check the domain is verified |
| `npm run build` killed | Not enough memory: build on another machine (section 11) |
| A migration fails | The app keeps running the old version; read the error, fix, run `npm run db:migrate:dist` again |
| Integrations show "error" after a server move | `JWT_SECRET` / `INTEGRATIONS_ENCRYPTION_KEY` changed: restore it, or reconnect them |

Health endpoint: `GET /api/health`. Logs: `logs/app.log` and `logs/app-error.log` (systemd) or
`pm2 logs atlas-ai`.
