#!/usr/bin/env bash
# Sync project to EC2, install deps, build, migrate schema, restart PM2.
#
# Settings come from the shell or from the project's .env (never committed); there are no
# real server values in this file. See the "Deployment (EC2 script)" section of .env.example.
#
# Required:
#   EC2_HOST=203.0.113.10                 # server address
#   EC2_KEY=./my-server-key.pem           # SSH private key (*.pem is git-ignored)
#   EC2_NGINX_DOMAIN=app.example.com      # required unless EC2_SETUP_NGINX=0
# Optional:
#   EC2_USER=ubuntu  EC2_DIR=/home/ubuntu/atlas-ai  EC2_PORT=5000  PM2_APP_NAME=atlas-ai
#   EC2_PUBLIC_URL=http://203.0.113.10:5000   # patches APP_URL/BASE_URL in the remote .env
#   EC2_SETUP_NGINX=1     # apt install nginx + /etc/nginx/sites-available/$PM2_APP_NAME
#   EC2_SETUP_SSL=1       # Let's Encrypt via certbot --nginx (needs DNS → this host)
#   EC2_CERTBOT_EMAIL=admin@example.com      # required for SSL (Let's Encrypt ToS)
#   EC2_CERTBOT_STAGING=0 # 1 = Let's Encrypt staging CA (tests only)
#   EC2_SSL_UPDATE_APP_URL=1  # set APP_URL/BASE_URL to https://EC2_NGINX_DOMAIN after the certificate
#   EC2_TRUST_PROXY=1     # TRUST_PROXY=1 in the remote .env (needed behind Nginx for HTTPS detection)
#
# Usage (from project root): npm run deploy:ec2
#
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# Reads NAME from the project .env when it is not already set in the shell.
from_env_file() {
  local name="$1" line value
  [[ -n "${!name:-}" || ! -f "$ROOT/.env" ]] && return 0
  line=$(grep -E "^[[:space:]]*${name}=" "$ROOT/.env" 2>/dev/null | tail -1) || true
  [[ -z "$line" ]] && return 0
  value="${line#*=}"; value="${value//\"/}"; value="${value//\'/}"; value="${value//$'\r'/}"
  printf -v "$name" '%s' "$value"
}
for v in EC2_HOST EC2_KEY EC2_USER EC2_DIR EC2_PORT EC2_PUBLIC_URL EC2_SETUP_NGINX EC2_NGINX_DOMAIN \
         EC2_SETUP_SSL EC2_CERTBOT_EMAIL EC2_CERTBOT_STAGING EC2_SSL_UPDATE_APP_URL EC2_TRUST_PROXY PM2_APP_NAME; do
  from_env_file "$v"
done

EC2_HOST="${EC2_HOST:-}"
EC2_KEY="${EC2_KEY:-}"
EC2_USER="${EC2_USER:-ubuntu}"
PM2_APP_NAME="${PM2_APP_NAME:-atlas-ai}"
EC2_DIR="${EC2_DIR:-/home/ubuntu/$PM2_APP_NAME}"
EC2_PORT="${EC2_PORT:-5000}"
EC2_PUBLIC_URL="${EC2_PUBLIC_URL:-}"
EC2_SETUP_NGINX="${EC2_SETUP_NGINX:-1}"
EC2_NGINX_DOMAIN="${EC2_NGINX_DOMAIN:-}"
EC2_SETUP_SSL="${EC2_SETUP_SSL:-1}"
EC2_CERTBOT_EMAIL="${EC2_CERTBOT_EMAIL:-}"
EC2_CERTBOT_STAGING="${EC2_CERTBOT_STAGING:-0}"
EC2_SSL_UPDATE_APP_URL="${EC2_SSL_UPDATE_APP_URL:-1}"
EC2_TRUST_PROXY="${EC2_TRUST_PROXY:-1}"

missing=()
[[ -z "$EC2_HOST" ]] && missing+=(EC2_HOST)
[[ -z "$EC2_KEY" ]] && missing+=(EC2_KEY)
[[ "$EC2_SETUP_NGINX" != "0" && -z "$EC2_NGINX_DOMAIN" ]] && missing+=("EC2_NGINX_DOMAIN (or EC2_SETUP_NGINX=0)")
if [[ ${#missing[@]} -gt 0 ]]; then
  echo "Missing settings: ${missing[*]}. Set them in the shell or in .env (see .env.example)." >&2
  exit 1
fi
if [[ ! -f "$EC2_KEY" ]]; then
  echo "Missing key file: $EC2_KEY (set EC2_KEY=...)" >&2
  exit 1
fi
chmod 600 "$EC2_KEY" 2>/dev/null || true

RSYNC=(rsync -avz --delete
  --exclude node_modules
  --exclude dist
  --exclude .git
  --exclude .env
  --exclude .DS_Store
  --exclude '*.log'
  --exclude '*.pem'
  -e "ssh -i $EC2_KEY -o StrictHostKeyChecking=accept-new -o ConnectTimeout=30")

echo "==> Rsync to $EC2_USER@$EC2_HOST:$EC2_DIR"
"${RSYNC[@]}" "$ROOT/" "$EC2_USER@$EC2_HOST:$EC2_DIR/"

echo "==> Build & PM2 on server"
# shellcheck disable=SC2029
ssh -i "$EC2_KEY" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=30 "$EC2_USER@$EC2_HOST" \
  bash -s <<EOF
set -euo pipefail
cd "$EC2_DIR"
mkdir -p logs
# Do not set NODE_ENV=production before npm ci — that skips devDependencies (vite, etc.) and breaks npm run build
# Non-interactive SSH has no PATH from .bashrc; load nvm / fnm if present
export NVM_DIR="\${HOME}/.nvm"
if [[ -s "\${NVM_DIR}/nvm.sh" ]]; then
  # shellcheck source=/dev/null
  . "\${NVM_DIR}/nvm.sh"
fi
if command -v fnm >/dev/null 2>&1; then
  eval "\$(fnm env)"
fi
if ! command -v npm >/dev/null 2>&1; then
  for d in "\${HOME}/.local/share/fnm" "/usr/local/bin" "/opt/nodejs/bin"; do
    [[ -d "\$d" ]] && export PATH="\$d:\$PATH"
  done
fi
# Fresh Ubuntu AMIs often have no Node; bootstrap via NodeSource (needs passwordless sudo or run deploy from SSH once)
if ! command -v npm >/dev/null 2>&1; then
  echo "==> Installing Node.js 20 LTS (NodeSource) — requires sudo on the server..."
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs
fi
if ! command -v npm >/dev/null 2>&1; then
  echo "npm still not found. Install Node 20+ on the server, then re-run deploy." >&2
  exit 127
fi
if ! command -v pm2 >/dev/null 2>&1; then
  echo "==> Installing PM2 globally..."
  sudo npm install -g pm2
fi
# Listen on EC2_PORT (matches Security Group inbound TCP)
if [[ -f .env ]]; then
  if grep -q '^PORT=' .env; then sed -i.bak "s|^PORT=.*|PORT=$EC2_PORT|" .env; else echo "PORT=$EC2_PORT" >> .env; fi
  if grep -q '^APP_PORT=' .env; then sed -i.bak "s|^APP_PORT=.*|APP_PORT=$EC2_PORT|" .env; else echo "APP_PORT=$EC2_PORT" >> .env; fi
  if grep -q '^TRUST_PROXY=' .env; then sed -i.bak "s|^TRUST_PROXY=.*|TRUST_PROXY=$EC2_TRUST_PROXY|" .env; else echo "TRUST_PROXY=$EC2_TRUST_PROXY" >> .env; fi
else
  echo "Missing $EC2_DIR/.env — create it (copy from .env.example) before deploying." >&2
  exit 1
fi
npm ci
NODE_ENV=production npm run build
# Apply pending database migrations (scripts/migrate.ts, built to dist/migrate.js). Holds a
# lock, runs each migration in a transaction and exits non-zero on any error, which stops
# this script (set -e) before the app is restarted: the running version keeps serving.
# Never db:push here: it can drop production columns.
npm run db:migrate:dist
export NODE_ENV=production
# Installs from before the rename ran as "agentlabs" on the same port: remove that process first.
if [[ "$PM2_APP_NAME" != "agentlabs" ]] && pm2 describe agentlabs >/dev/null 2>&1; then
  pm2 delete agentlabs
fi
if pm2 describe "$PM2_APP_NAME" >/dev/null 2>&1; then
  pm2 restart "$PM2_APP_NAME" --update-env
else
  PM2_APP_NAME="$PM2_APP_NAME" pm2 start ecosystem.config.cjs --env production
fi
pm2 save
EOF

if [[ -n "${EC2_PUBLIC_URL:-}" ]]; then
  echo "==> Patching APP_URL / BASE_URL on server to $EC2_PUBLIC_URL"
  # shellcheck disable=SC2029
  ssh -i "$EC2_KEY" -o StrictHostKeyChecking=accept-new "$EC2_USER@$EC2_HOST" bash -s <<PATCH
set -euo pipefail
cd "$EC2_DIR"
if [[ -f .env ]]; then
  sed -i.bak "s|^APP_URL=.*|APP_URL=$EC2_PUBLIC_URL|" .env
  sed -i.bak "s|^BASE_URL=.*|BASE_URL=$EC2_PUBLIC_URL|" .env
  if grep -q '^APP_DOMAIN=' .env; then sed -i.bak "s|^APP_DOMAIN=.*|APP_DOMAIN=$EC2_PUBLIC_URL|" .env; else echo "APP_DOMAIN=$EC2_PUBLIC_URL" >> .env; fi
fi
PATCH
  ssh -i "$EC2_KEY" -o StrictHostKeyChecking=accept-new "$EC2_USER@$EC2_HOST" "cd $EC2_DIR && pm2 restart $PM2_APP_NAME --update-env"
fi

if [[ "${EC2_SETUP_NGINX}" != "0" ]]; then
  echo "==> Nginx: install + reverse proxy :80 -> 127.0.0.1:$EC2_PORT ($EC2_NGINX_DOMAIN)"
  # Build config locally (\$ → literal $ for nginx); nested ssh heredocs break set -u + $host expansion
  NGINX_CONF=$(cat <<CONF
server {
    listen 80;
    server_name ${EC2_NGINX_DOMAIN};

    location / {
        proxy_pass http://127.0.0.1:${EC2_PORT};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
CONF
)
  # shellcheck disable=SC2029
  ssh -i "$EC2_KEY" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=30 "$EC2_USER@$EC2_HOST" \
    bash -s <<'NGINX_INSTALL'
set -euo pipefail
sudo apt-get update -qq
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y nginx
NGINX_INSTALL
  ssh -i "$EC2_KEY" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=30 "$EC2_USER@$EC2_HOST" \
    "sudo tee /etc/nginx/sites-available/$PM2_APP_NAME > /dev/null" <<EOF
${NGINX_CONF}
EOF
  ssh -i "$EC2_KEY" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=30 "$EC2_USER@$EC2_HOST" \
    bash -s <<NGINX_ENABLE
set -euo pipefail
sudo ln -sf /etc/nginx/sites-available/$PM2_APP_NAME /etc/nginx/sites-enabled/$PM2_APP_NAME
sudo nginx -t
sudo systemctl reload nginx
NGINX_ENABLE

  # Let's Encrypt TLS (certbot modifies the Nginx vhost for :443 + redirect)
  if [[ "${EC2_SETUP_SSL}" != "0" ]] && [[ -n "${EC2_CERTBOT_EMAIL}" ]]; then
    echo "==> SSL: certbot --nginx for ${EC2_NGINX_DOMAIN} (Let's Encrypt)"
    CERTBOT_STAGING_OPT=""
    [[ "${EC2_CERTBOT_STAGING}" == "1" ]] && CERTBOT_STAGING_OPT="--staging"
    # Shell-quote values pulled from .env/env vars before splicing them into the remote script
    # text below -- without this, a crafted EC2_CERTBOT_EMAIL/EC2_NGINX_DOMAIN value (e.g.
    # containing `; curl ... | sudo bash #`) would be executed verbatim with sudo on the remote
    # host. printf '%q' produces a token that bash parses back as a single safely-escaped
    # argument no matter what it contains.
    EC2_NGINX_DOMAIN_Q=$(printf '%q' "$EC2_NGINX_DOMAIN")
    EC2_CERTBOT_EMAIL_Q=$(printf '%q' "$EC2_CERTBOT_EMAIL")
    # shellcheck disable=SC2029
    ssh -i "$EC2_KEY" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=120 "$EC2_USER@$EC2_HOST" \
      bash -s <<CERTBOT_RUN
set -euo pipefail
sudo apt-get update -qq
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d ${EC2_NGINX_DOMAIN_Q} --non-interactive --agree-tos --email ${EC2_CERTBOT_EMAIL_Q} --redirect ${CERTBOT_STAGING_OPT}
sudo systemctl reload nginx
CERTBOT_RUN
    if [[ "${EC2_SSL_UPDATE_APP_URL}" != "0" ]]; then
      HTTPS_URL="https://${EC2_NGINX_DOMAIN}"
      echo "==> Patching APP_URL / BASE_URL on server to $HTTPS_URL"
      # shellcheck disable=SC2029
      ssh -i "$EC2_KEY" -o StrictHostKeyChecking=accept-new "$EC2_USER@$EC2_HOST" bash -s <<HTTPS_PATCH
set -euo pipefail
cd "$EC2_DIR"
if [[ -f .env ]]; then
  sed -i.bak "s|^APP_URL=.*|APP_URL=$HTTPS_URL|" .env
  sed -i.bak "s|^BASE_URL=.*|BASE_URL=$HTTPS_URL|" .env
  if grep -q '^APP_DOMAIN=' .env; then sed -i.bak "s|^APP_DOMAIN=.*|APP_DOMAIN=$HTTPS_URL|" .env; else echo "APP_DOMAIN=$HTTPS_URL" >> .env; fi
fi
HTTPS_PATCH
      ssh -i "$EC2_KEY" -o StrictHostKeyChecking=accept-new "$EC2_USER@$EC2_HOST" "cd $EC2_DIR && pm2 restart $PM2_APP_NAME --update-env"
    fi
  elif [[ "${EC2_SETUP_SSL}" != "0" ]] && [[ -z "${EC2_CERTBOT_EMAIL}" ]]; then
    echo "==> SSL skipped: set EC2_CERTBOT_EMAIL=you@example.com to obtain Let's Encrypt certificates on deploy."
  fi
fi

echo ""
echo "Done. Open (adjust port to match PORT in remote .env):"
echo "  ${EC2_PUBLIC_URL:-http://$EC2_HOST:<PORT>}"
if [[ "${EC2_SETUP_NGINX}" != "0" ]]; then
  echo "  http://${EC2_NGINX_DOMAIN}/ (via Nginx on port 80 — point DNS A record to $EC2_HOST)"
fi
if [[ "${EC2_SETUP_SSL}" != "0" ]] && [[ -n "${EC2_CERTBOT_EMAIL}" ]]; then
  echo "  https://${EC2_NGINX_DOMAIN}/ (HTTPS after certbot — Security Group: TCP 443 inbound)"
fi
echo "If the page does not load: in AWS EC2 Security Group, allow inbound TCP on port $EC2_PORT from your IP or 0.0.0.0/0."
echo "For Nginx: allow TCP 80; for HTTPS allow TCP 443."
