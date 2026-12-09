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

- `index.html`: markup for the join and map screens
- `styles.css`: theme and layout, light and dark
- `app.js`: checklist logic, location requests, map
- `zone.js`: the game outline, the 200 m buffer, and the inside/outside check
- `server.py`: serves the app and saves each registered player to `players.json` (not committed). Test: `python3 test_server.py`

## Adjusting the game area

The outline in `zone.js` was traced from a screenshot, so it can be off by a few meters. Walk the edges, then edit `GAME_AREA`. `INNER_ZONE` holds the smaller Mission Rock outline for a later phase and is not drawn yet. `BUFFER_M` sets the buffer.

## Map data

Tiles come from the OpenStreetMap tile server (free for light use; CARTO now needs an API key). The map library, Leaflet 1.9.4, loads from cdnjs. Both need attribution, which the map shows in its corner.
