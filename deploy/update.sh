#!/usr/bin/env bash
# Pull the latest code from GitHub and restart the game. Player data is kept.
# Usage (on the server, from ~/birthday-game):  ./deploy/update.sh
set -euo pipefail
cd "$(dirname "$0")/.."

git pull --ff-only
sudo cp deploy/birthday-game.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl restart birthday-game
sudo systemctl --no-pager --lines=5 status birthday-game
