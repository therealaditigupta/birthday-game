# Game rules: Mission Bay Polaroid Assassin

Status: final for v1, 2026-12-08. This is the source of truth for the game's rules and for the implementation plan. The screens are in `docs/design/Polaroid Assassin.dc.html` (open it in a browser). Where the design and this doc disagree, this doc wins.

## The game in one paragraph

Players join on their phones inside the game area around Mission Bay. Each player wears a physical polaroid of themselves so others can spot them; it stays theirs. You capture someone by tapping them on the shoulder and submitting it in the app. They confirm on their phone, and they are out. You take their points plus one for them. The last player standing wins.

## Words used in this doc

- **Player**: someone who joined with a selfie, a name, and a location.
- **Active**: a player still in the game. **Eliminated** (or **out**): a player who is not.
- **Catcher**: the player making a capture. **Victim**: the player being captured.
- **Captured by** (attacker): who eliminated a player. Fixed once set.
- **Polaroid with** (holder): who holds that player's polaroid in the game's tally. Tracked only in the app; physical polaroids never change hands. An active player holds their own.
- **Host**: an admin who has not joined as a player.

## 1. Before the game

- Everyone who opens the site sees "The game starts at <time>" with a live countdown, a one-line rules teaser, a How to play link, and "Keep this page open; it'll let you join the moment it starts."
- At 0:00 the countdown swaps for the join checklist without a reload.
- An admin sets the start time, can tap **Start now**, and can **Reset** the game.

## 2. Joining

- Joining opens when the game starts and stays open until the game ends. There is no "close joining" control.
- To join you need: a selfie, a name (1-40 characters), and a location inside the game area. Inside means within the outline or the 200 m GPS margin around it (`BUFFER_M` in `zone.js`). Outside, the Join button stays off and the reason shows just above it, with the distance to the edge.
- On join the server returns a public **player id** and a secret **token**. The phone keeps both in browser storage. The token is the player's identity: every action that matters (location updates, captures, confirms, denials, admin actions) must carry it. The server never sends anyone's token to anyone else.
- Identity is one browser on one phone. Switching browsers, the iPhone home-screen version, a private tab, or clearing site data loses it. A browser with no identity while the game runs sees "This phone isn't in the game", names today's hosts, and offers **Watch the game**. Recovery: see Admin, "Recovery link".
- After the game ends, joining is closed and the join screen shows "The game is over" with the winner.

## 3. While playing

- Players are asked to keep the game page open, in one browser. The page holds a screen Wake Lock while open.
- The page sends the player's location while it is open. Phones cannot send location in the background, so a quiet phone is normal.
- **Header**: your selfie, your name, and your status: "In the game · 3 points" or "Out · Jason has your polaroid". Also the How to play "?", the feed bell, and the admin mark.
- **Tabs**: Map, Players, Spotted.
- **Map** (while you are active, or a host):
  - Shows every active player as a selfie pin with a name tag. Your own pin is larger, ringed, and tagged "You". Hosts have no pin.
  - A player not heard from in 2 minutes shows dashed and grey at their last known spot, labeled "last seen N min ago".
  - Pins are not tappable. There is no per-player capture button.
  - An area-status chip: "You're in the game area" or "Outside the game area".
  - **Leaving the area** shows the existing "You are not in the game's mapped area" banner. It is informational only; nothing happens automatically, and capture stays available.
  - Eliminated players are not on the map.
- **Map when you are out, or the game is over**: the map is replaced by "You're out" (who captured you and when) or "The game is over" (who won), plus **Meet at the brewery** with an **Open in Google Maps** link. Players and Spotted stay open.
- A full-width **Capture someone** button docks above the tab bar on every tab while you are active.
- **Lost connection**: after 3 seconds offline, a "Reconnecting…" chip; pins freeze. **Location blocked**: a banner with how to turn it back on.

## 4. Capturing

1. The catcher tags the victim on the shoulder and taps **Capture someone**.
2. **Step 1, who did you catch**: a list of active players, nearest first, with distance and "seen N min ago", plus search. Blocked players stay listed with the reason: "Someone is already capturing Maya", "You can't capture a host". Players already out are left off.
3. **Step 2, the photo**: "Get their 'you got me' face". The phone's camera opens. The moment the photo is taken, the capture submits. There is no review or send step.
4. The capture is now **pending**. The catcher sees a live checklist, in a fixed order, that ticks off as each item is met:
   - Waiting for connection (only while offline; the capture queues and continues on reconnect)
   - Found your location
   - Found Tyler's location
   - You're close to Tyler (otherwise "You're too far from Tyler (85 m). Get closer.", updating live)
   - Tyler confirmed (otherwise "Waiting for Tyler to confirm…")
   It says: "This finishes on its own the moment everything below is ticked. No need to retry." There is a **Cancel** button.
5. The victim's phone shows a full-screen takeover, whatever tab is open: "Jason says he captured you", the photo, **Yes, he got me** and **No, he didn't**. It cannot be dismissed except by answering.
6. The capture succeeds when all of these hold at the same moment:
   - both players are active,
   - both have a location from the last 2 minutes,
   - they are within **50 m** of each other (generous on purpose; phone GPS is often 5-20 m off),
   - the victim tapped Yes.
   Both phones keep polling, so it succeeds on both sides the moment the last item is met.
7. **On success** both phones land on Players, already updated (no animation):
   - Catcher: "You got Tyler. +4 points."
   - Victim: "You're out. Jason caught you."
   - The photo goes to SPOTTED: CAPTURED and the feed gets one line.
8. A pending capture never expires. It ends when it succeeds, the victim says No, or the catcher cancels.
9. **If the victim taps No**: the catcher sees "Tyler says no. If you did tag Tyler, sort it out face to face, then ask once more", with **Try once more** (a new pending capture, using the same photo) and **Cancel capture**. After a second No: "Capture cancelled. Tyler said no twice. Nobody scored. If you think it counted, find a host." There is no dispute queue; a host fixes it with Eliminate if needed.
10. **Clashes**:
    - A victim can have only one capture waiting on them.
    - If the catcher is eliminated while their capture is pending, it is cancelled.
    - Nobody can capture themselves, an eliminated player, or a host.

## 5. Scoring

- A new player has **0 points**.
- Capturing someone gives you **their points + 1**. Example: Tyler has 3 points. Jason captures Tyler. Jason gains 4.
- In polaroid terms: points = polaroids you hold in the tally, not counting your own. When Jason captures Tyler, Jason becomes "Polaroid with" for Tyler and for everyone whose polaroid Tyler held.
- Tyler's "Captured by" is Jason. The 3 players Tyler had captured keep "Captured by: Tyler", but their "Polaroid with" becomes Jason.
- Eliminated players can still view Players, Spotted and the feed. They cannot capture.

## 6. Admin

### Becoming an admin
- The admin entry is a small tilted polaroid mark at the end of the header, in muted grey, so it reads as a logo.
- Tapping it opens a dark sheet: **WHAT IS THE MAGIC CODE?** Codes are words. A wrong code shakes the sheet and shows "Nope."
- The phone sends the code with its token. If the code matches the one set on the server (an environment variable, never in the repo), the server marks that identity as admin. The code is not stored on the phone.
- If the phone has not joined, it becomes a **host**: an admin identity that is not a player. A host can join as a player later and keeps admin.
- Admin actions are checked on the server by token, so hidden admin buttons do nothing for non-admins.
- While admin, a quiet ADMIN MODE strip sits above the header. **Leave admin mode** hides the tools on this phone (admin status stays on the server until removed).

### Who is an admin, visibly
- On Players, admins who play show an **ADMIN** tag on their tile.
- Hosts are named in the top line of Players: "Hosts: Aditi, Sam".

### Admin tools (the mark, once unlocked)
- **Start time**, **Start now**.
- **Admins** list.
- **Reset game**: expands an inline confirm ("Every player, capture and photo is deleted…") with **Keep the game** and **Yes, reset**. "Yes, reset" is live for 10 seconds, then the panel folds back. Reset keeps admins.

### Tap a player (on Players, in admin mode)
- **Eliminate** (active player): optional reason, optional "Captured by" (player picker), optional "Polaroids go to" (player picker, default "Nobody, they leave the game"), optional notes (admins only). Nothing is required.
  - With a "Polaroids go to" player: works like a capture. That player gains the eliminated player's points + 1.
  - Without: the eliminated player's polaroid and the ones they held are unowned.
- **Un-eliminate** (eliminated player): full undo of that elimination. The sheet shows exactly what will move, computed from the record: "Tyler gets back 3 polaroids from Jason", "Jason goes from 8 to 4 points", "Tyler is back in the game". Optional notes.
- **Recovery link**: a one-time link and QR code. It never expires on time; it works once. Opening it makes that phone the player ("Welcome back, Tyler"), and the old phone stops working as them. **Make a new link** replaces an unused one.
- **Remove admin** (only on another admin): they keep playing as a normal player.

## 7. Game end

- The game ends when exactly one active player remains and at least one capture or elimination has happened.
- The winner's tile is the big one at the top of Players, with a crown: "Jason wins. Last one standing." Every other tile shows "Polaroid with: Jason". Unowned polaroids go to the winner at this point.
- The Capture button disappears. The Map tab shows "The game is over" and the brewery meet-up.
- An admin can still un-eliminate after the game ends; that reopens the game.

## 8. Feed (bell)

- A tall sheet over whatever tab is open, newest first, one line each. Unread items keep a dot until the sheet closes. Nothing pops up on its own.
- Events:
  - "The game has started."
  - "Jason tagged Tyler. Jason now has 5 points."
  - "Admin eliminated Sam."
  - "Admin un-eliminated Tyler."
  - "Game over! Jason wins."
- Everyone sees the same feed, hosts included.
- The Spotted tab gets a dot when a new capture photo lands while you are elsewhere.

## 9. Pages

- **Countdown**, and the **How to play** sheet (from countdown, join, and the header "?").
- **Join**: selfie, name, location; blocking reason above the Join button.
- **Map**: as in section 3.
- **Players**: "N of M still in", hosts line, then active players by points, then out players most recent first. Each tile: photo, name, points (active only), ADMIN tag, "Captured by:", "Polaroid with:". Out tiles are X'd out in `--line`; an admin elimination with a reason shows the reason. Your own tile is tinted and ringed. Above 24 players the grid drops to 4 columns with name and points; details move to a tap-through card. Tapping a tile shows that player on the map.
- **SPOTTED: CAPTURED**: the newest capture photo on the front page, the rest pinned two across with a slight tilt; each "Jason got Tyler · 2:14 PM". Empty state: "No captures yet".
- **Feed**: section 8.
- **Admin**: section 6.

## Meet-up

- The "Meet at the brewery" screen links to https://maps.app.goo.gl/sUvEwTWFG8UjXGbt9.

## Not in this version

- Automatic out-of-bounds elimination.
- Disputes, a dispute queue, and "Notify admins".
- Push notifications, home-screen install, background location.
- A per-player capture button, map pin popups, and the elimination animation.
- A "close joining" control.
