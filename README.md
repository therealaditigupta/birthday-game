# assassin_game_sf

A phone-first web app for a live game of Assassin around Mission Bay, San Francisco.

## How it plays

The rules are in `docs/superpowers/specs/2026-12-08-game-rules-design.md` and the screens in `docs/design/`. In short: a host sets a start time (or taps Start now), players join from inside the game area with a selfie, and a capture counts once the victim confirms on their own phone and both phones are within 50 m. The catcher takes every polaroid the victim held. The last player standing wins.

## Run it

```sh
ADMIN_CODE=letmein python3 server.py
```

Open http://localhost:8000. To become a host, tap the polaroid icon at the top right and enter the `ADMIN_CODE`. Browsers only share location on `localhost` or an `https` page, so testing on a phone needs the app hosted over https (or a tunnel such as `tailscale serve` or `ngrok`).

Testing away from Mission Bay: open http://localhost:8000/?test. Test mode shows your pin wherever you are and lets the map pan and zoom out past the game area. The "not in the game's mapped area" banner still shows, so you can see what real players would see.

## Files

Everything in `public/` is served to browsers. Nothing outside it is, so new images, sounds or scripts go in `public/`.

- `public/index.html`: markup for every screen and sheet
- `public/styles.css`: design tokens and layout, light and dark
- `public/app.js`: picks the screen and wires up the header, tabs and sheets
- `public/store.js`, `api.js`: polls `/api/state` every 3 s and sends requests with the player's token
- `public/core.js`, `ui.js`: shared helpers (tabs, location watching, DOM helpers)
- `public/countdown.js`, `join.js`, `map.js`, `capture.js`, `players.js`, `spotted.js`, `feed.js`, `admin.js`: one file per screen
- `public/zone.js`: the game outline, the 200 m buffer, and the inside/outside check
- `game.py`: every game rule, on a SQLite file (`game.db`, in `$DATA_DIR` if set; not committed)
- `server.py`: serves `public/`, photos, and the JSON API; reads `PORT`, `DATA_DIR` and `ADMIN_CODE`
- `test_game.py`, `test_server.py`: run with `python3 -m unittest`
- `deploy/`: server setup for AWS Lightsail (see below)

## Deploy (AWS Lightsail)

1. In the Lightsail console, create an Ubuntu 24.04 instance ($5 plan). Attach a static IP, and under Networking open port 443 (HTTPS) next to 22 and 80.
2. Pick a domain. With no domain of your own, use the static IP with dashes plus `.sslip.io`, e.g. `3-14-15-92.sslip.io` for `3.14.15.92`.
3. SSH in (the "Connect" button in Lightsail) and run:
   ```sh
   git clone https://github.com/therealaditigupta/birthday-game.git
   cd birthday-game
   ./deploy/setup.sh 3-14-15-92.sslip.io
   ```
   It asks for the host magic code once and keeps it in `/etc/birthday-game.env` on the server only.
4. Open `https://<your domain>`.

To ship a change from your Mac: `./deploy/deploy.sh` (tests, pushes, updates the server, checks the site). Or push to GitHub and run `~/birthday-game/deploy/update.sh` on the server. The game lives in `/var/lib/birthday-game/game.db`, which updates leave alone. To change the magic code, edit `/etc/birthday-game.env` and run `sudo systemctl restart birthday-game`. Turn on automatic snapshots in Lightsail to back them up.

Logs: `journalctl -u birthday-game -f`.

## Adjusting the game area

The outline in `public/zone.js` was traced from a screenshot, so it can be off by a few meters. Walk the edges, then edit `GAME_AREA`. `INNER_ZONE` holds the smaller Mission Rock outline for a later phase and is not drawn yet. `BUFFER_M` sets the buffer.

## Map data

Tiles come from the OpenStreetMap tile server (free for light use; CARTO now needs an API key). The map library, Leaflet 1.9.4, loads from cdnjs. Both need attribution, which the map shows in its corner.
