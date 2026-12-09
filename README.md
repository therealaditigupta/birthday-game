# assassin_game_sf

A phone-first web app for a live game of Assassin around Mission Bay, San Francisco.

## What works today

1. A player adds a selfie, then their name, then shares their location. Each step unlocks the next, and "Join the game" stays off until all three are done.
2. After joining, the map shows the game area (China Basin Park to 16th St, between 3rd St and the water) and puts the player's selfie at their position.
3. A player more than 200 m outside the outline sees "You are not in the game's mapped area". Inside that 200 m band they still count, to absorb GPS drift.

## Run it

```sh
python3 server.py
```

Open http://localhost:8000. Browsers only share location on `localhost` or an `https` page, so testing on a phone needs the app hosted over https (or a tunnel such as `tailscale serve` or `ngrok`).

Testing away from Mission Bay: open http://localhost:8000/?test. Test mode shows your pin wherever you are and lets the map pan and zoom out past the game area. The "not in the game's mapped area" banner still shows, so you can see what real players would see.

## Files

Everything in `public/` is served to browsers. Nothing outside it is, so new images, sounds or scripts go in `public/`.

- `public/index.html`: markup for the join and map screens
- `public/styles.css`: theme and layout, light and dark
- `public/app.js`: checklist logic, location requests, map
- `public/zone.js`: the game outline, the 200 m buffer, and the inside/outside check
- `server.py`: serves `public/` and saves each registered player to `players.json` (not committed; in `$DATA_DIR` if set). Test: `python3 test_server.py`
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
4. Open `https://<your domain>`.

To ship a change: push to GitHub, then on the server run `~/birthday-game/deploy/update.sh`. Players live in `/var/lib/birthday-game/players.json`, which updates leave alone. Turn on automatic snapshots in Lightsail to back them up.

Logs: `journalctl -u birthday-game -f`.

## Adjusting the game area

The outline in `public/zone.js` was traced from a screenshot, so it can be off by a few meters. Walk the edges, then edit `GAME_AREA`. `INNER_ZONE` holds the smaller Mission Rock outline for a later phase and is not drawn yet. `BUFFER_M` sets the buffer.

## Map data

Tiles come from the OpenStreetMap tile server (free for light use; CARTO now needs an API key). The map library, Leaflet 1.9.4, loads from cdnjs. Both need attribution, which the map shows in its corner.
