#!/usr/bin/env bash
# One-time setup on Ubuntu EC2: Node 20, PostgreSQL, PM2.
# Run from your machine:
#   ssh -i /path/to/key.pem ubuntu@YOUR_IP 'bash -s' < scripts/ec2-bootstrap.sh
#
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

sudo apt-get update -qq
sudo apt-get install -y -qq curl ca-certificates git build-essential

if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y -qq nodejs
fi
echo "Node $(node -v) / npm $(npm -v)"

if ! command -v psql >/dev/null 2>&1; then
  sudo apt-get install -y -qq postgresql postgresql-contrib
fi
sudo systemctl enable --now postgresql

# Database user/name/password: ATLAS_AI_DB_* (the older AGENTLABS_DB_* names still work).
# Without a password a random one is generated and printed once: put it in the app's .env.
DB_USER="${ATLAS_AI_DB_USER:-${AGENTLABS_DB_USER:-atlas_ai}}"
DB_NAME="${ATLAS_AI_DB_NAME:-${AGENTLABS_DB_NAME:-atlas_ai}}"
DB_PASS="${ATLAS_AI_DB_PASSWORD:-${AGENTLABS_DB_PASSWORD:-}}"
if [[ -z "$DB_PASS" ]]; then
  DB_PASS="$(openssl rand -hex 24)"
  echo "Generated database password for ${DB_USER}: ${DB_PASS}"
  echo "Put it in DATABASE_URL / PGPASSWORD in the app's .env now; it is not stored anywhere else."
fi

# DB_USER/DB_NAME are spliced directly into DDL below (CREATE USER/DATABASE identifiers can't
# be parameterized via psql -v the way literals can), so validate them strictly as safe Postgres
# identifiers first -- this runs as the postgres superuser, so an unvalidated value containing
# SQL metacharacters (e.g. from a misconfigured/malicious env var) could otherwise inject
# arbitrary SQL.
for _var_name in DB_USER DB_NAME; do
  _val="${!_var_name}"
  if [[ ! "$_val" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]]; then
    echo "Invalid $_var_name: '$_val' -- must be a safe identifier (letters, digits, underscore, not starting with a digit)" >&2
    exit 1
  fi
done

sudo -u postgres psql -tc "SELECT 1 FROM pg_roles WHERE rolname='${DB_USER}'" | grep -q 1 \
  || sudo -u postgres psql -v pass="$DB_PASS" -c "CREATE USER ${DB_USER} WITH PASSWORD :'pass';"

sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'" | grep -q 1 \
  || sudo -u postgres psql -c "CREATE DATABASE ${DB_NAME} OWNER ${DB_USER};"

sudo -u postgres psql -d "${DB_NAME}" -c "GRANT ALL ON SCHEMA public TO ${DB_USER}; ALTER SCHEMA public OWNER TO ${DB_USER};" 2>/dev/null || true

sudo npm install -g pm2
pm2 -v

echo "Bootstrap complete. Ensure DATABASE_URL in .env uses host 127.0.0.1 and matches this user/database."
