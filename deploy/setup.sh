#!/usr/bin/env bash
# One-time setup on a fresh Ubuntu Lightsail instance.
# Usage (from ~/birthday-game):  ./deploy/setup.sh 3-14-15-92.sslip.io
set -euo pipefail

DOMAIN="${1:?Usage: ./deploy/setup.sh <domain>   e.g. 3-14-15-92.sslip.io}"
cd "$(dirname "$0")/.."

sudo apt-get update
sudo apt-get install -y caddy python3

# The host magic code stays on the server, never in git.
if [ ! -f /etc/birthday-game.env ]; then
  read -rsp "Host magic code: " CODE; echo
  printf 'ADMIN_CODE=%s\n' "$CODE" | sudo tee /etc/birthday-game.env >/dev/null
  sudo chmod 600 /etc/birthday-game.env
fi

sudo cp deploy/birthday-game.service /etc/systemd/system/
sed "s/SITE_DOMAIN/$DOMAIN/" deploy/Caddyfile | sudo tee /etc/caddy/Caddyfile >/dev/null

sudo systemctl daemon-reload
sudo systemctl enable --now birthday-game
sudo systemctl restart caddy

echo "Done. Open https://$DOMAIN (the certificate can take a minute the first time)."
