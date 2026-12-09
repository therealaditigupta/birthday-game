#!/usr/bin/env bash
# Run on your Mac: test, push, then update the Lightsail server.
# Needs deploy/.host (not committed) holding the server's domain,
# e.g. 3-14-15-92.sslip.io, and the key ~/.ssh/birthday_game_lightsail.
set -euo pipefail
cd "$(dirname "$0")/.."

HOST="$(cat deploy/.host 2>/dev/null || true)"
[ -n "$HOST" ] || { echo "Put the server's domain in deploy/.host first."; exit 1; }
KEY=~/.ssh/birthday_game_lightsail

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "Uncommitted changes. Commit them before deploying."; exit 1
fi

python3 -m unittest -q >/dev/null 2>&1 || { echo "Tests failed. Not deploying."; python3 -m unittest -q; exit 1; }

git push origin main
ssh -i "$KEY" -o StrictHostKeyChecking=accept-new "ubuntu@$HOST" '~/birthday-game/deploy/update.sh'

# The server restarts in a moment; then check the live site answers.
for _ in 1 2 3 4 5 6 7 8 9 10; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "https://$HOST/") || true
  [ "$code" = 200 ] && { echo "Live: https://$HOST ($(git rev-parse --short HEAD))"; exit 0; }
  sleep 1
done
echo "Deployed, but https://$HOST answered $code. Check: ssh in and run journalctl -u birthday-game -n 30"; exit 1
