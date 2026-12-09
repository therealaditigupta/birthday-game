# Game rules: Mission Bay Polaroid Assassin

Status: draft for review, 2026-12-08. This is the source of truth for the game's rules, for the Claude Design handoff, and for the implementation plan.

## The game in one paragraph

Players join on their phones inside the game area around Mission Bay. Each player carries a physical polaroid of themselves. You capture someone by tapping them on the shoulder: they hand you their polaroid, plus every polaroid they have collected, and they are out. Your score is the number of polaroids you hold. The last player standing holds everyone's polaroid and wins.

## Words used in this doc

- **Player**: someone who joined with a selfie, a name, and a location.
- **Active**: a player still in the game. **Eliminated**: a player who is out.
- **Catcher**: the player making a capture. **Victim**: the player being captured.
- **Attacker** of a player: who eliminated them (the catcher who captured them). Never changes after the elimination.
- **Holder** of a player: who has their polaroid right now. Changes when the holder is captured.
- **Host**: an admin who has not joined as a player.

## 1. Before the game

- Everyone who opens the site sees "The game starts at <time>" with a countdown.
- An admin sets the start time, can tap **Start now**, and can **Reset** the game (clears all players, captures, photos and feed; admins stay admins).

## 2. Joining

- Joining opens when the game starts and stays open until the game ends.
- To join you need: a selfie, a name (1-40 characters), and a location inside the game area. Inside means within the outline or the 200 m GPS margin around it (`BUFFER_M` in `zone.js`). Outside, the Join button stays off and says why.
- On join the server returns a public **player id** and a secret **token**. The phone keeps both in browser storage. The token is the player's identity: every action that matters (location updates, captures, confirms, denials, admin actions) must carry it. The server never sends anyone's token to anyone else.
- Identity is one browser on one phone. Switching browsers, the iPhone home-screen version, a private tab, or clearing site data loses it. Recovery: see Admin, "Recovery link".

## 3. While playing

- Players are asked to keep the game page open. The page holds a screen Wake Lock while open so the phone does not sleep.
- The page sends the player's location while it is open. Phones cannot send location in the background, so a quiet phone is normal.
- **Map**: shows active players at their latest location. A player not heard from in 2 minutes shows faded, labeled "last seen N min ago", at their last known spot. Eliminated players and hosts are not on the map.
- **Leaving the area** shows the existing "You are not in the game's mapped area" banner. Nothing else happens automatically. An admin may eliminate a player who has left (see Admin).

## 4. Capturing

1. The catcher taps the victim on the shoulder, taps **Capture**, picks the victim from the list of active players, and takes a photo of the victim's "you got me" face.
2. The catcher taps **Submit**. The capture is now **pending**. The catcher's screen shows a waiting state listing what is still missing, and updates as each is met:
   - "We can't find your location"
   - "We can't find Tyler's location"
   - "You're too far from Tyler (85 m)"
   - "Waiting for Tyler to confirm..."
3. The victim's phone shows "Jason says he captured you. Confirm?" with **Yes** and **No**.
4. The capture succeeds when all of these hold at the same moment:
   - both players are active,
   - both have a location from the last 2 minutes,
   - they are within **50 m** of each other (generous on purpose; phone GPS is often 5-20 m off),
   - the victim tapped Yes.
   Both phones keep polling, so the moment the last condition is met, it succeeds on both sides without anyone retrying.
5. On success, both phones go to **All Players** and play an animation that X's out the victim. The photo goes to the **SPOTTED: CAPTURED** gallery. The feed gets one line.
6. A pending capture never expires. It ends when it succeeds, the victim says No, or the catcher cancels it.
7. **If the victim taps No**: the catcher sees "Tyler says no" and may retry once (a new pending capture). If the victim says No again, the capture is cancelled for good and the catcher gets a **Notify admins** button, which opens a dispute (see Admin).
8. **Clashes**:
   - A victim can have only one capture waiting on them. A second catcher trying to capture them sees "Someone is already capturing Tyler".
   - If the catcher is eliminated while their capture is pending, it is cancelled.
   - A player cannot capture themselves, an eliminated player, or a host.

## 5. Scoring and polaroids

- **Points = the number of polaroids a player holds.** Each player starts holding their own, so a new player has 1 point. (Display may show captures instead; see Open questions.)
- When Jason captures Tyler, Jason becomes the holder of Tyler's polaroid and of every polaroid Tyler held. Example: Tyler holds himself + 3. Jason captures Tyler. Jason gains 4.
- Tyler's **attacker** is Jason. The 3 players Tyler had captured keep Tyler as their attacker, but their **holder** becomes Jason.
- Eliminated players can still view the map, All Players, the gallery and the feed. They cannot capture.

## 6. Admin

### Becoming an admin
- A plain-looking icon in the header opens a box: **WHAT IS THE MAGIC CODE?**
- The phone sends the code with its token. If the code matches the one set on the server (an environment variable, never in the repo), the server marks that identity as admin. The code is not stored on the phone.
- If the phone has not joined, it becomes a **host**: an admin identity that is not a player. A host can join as a player later and keeps admin.
- Admin actions are checked on the server by token, so hidden admin buttons do nothing for non-admins.

### Who is an admin, visibly
- On All Players, admins who play show an **ADMIN** label under their photo.
- Hosts are listed in a small line at the top of All Players: "Hosts: Aditi".
- An admin can tap another admin and choose **Remove admin**.

### Admin actions on a player (tap their photo on All Players)
- **Eliminate**: optional reason, optional attacker, optional holder, optional notes. Nothing is required.
  - With a holder: works like a capture. The holder gets the player's polaroid and everything the player held.
  - Without a holder: the player's polaroid and everything they held become unowned.
- **Un-eliminate**: full undo of that elimination. The player is active again, and gets back the polaroids they held at the moment they were eliminated. Whoever holds those polaroids now loses them. Optional notes.
- **Recovery link**: a one-time link (and QR code) that gives the player's identity to whatever phone opens it. The old token stops working.
- **Remove admin** (on an admin).

### Game controls
- Set start time, Start now, Reset.

### Disputes
- Admins see a dispute list: catcher, victim, time, the photo, and how far apart they were.
- Actions: **Confirm capture** (applies it as if the victim said Yes) or **Dismiss**.

## 7. Game end

- The game ends when exactly one active player remains and at least one capture or elimination has happened.
- Joining closes. The winner gets a crown on All Players.
- Every unowned polaroid goes to the winner, so the winner is shown as the holder under every other player.
- An admin can still un-eliminate after the game ends; that reopens the game.

## 8. Feed (bell icon)

- In-app only: no push notifications, no pop-ups. A dot on the bell shows unread items.
- One line per event, kept short:
  - "The game has started."
  - "Jason tagged Tyler. Jason now has 5 points."
  - "Admin eliminated Sam."
  - "Admin un-eliminated Tyler."
  - "Jason asked the hosts to review his capture of Tyler."
  - "Game over! Jason wins."
- Everyone sees the same feed, hosts included. There is no host-only feed: a dispute request shows up for everyone, and hosts act on it from the admin dispute list.

## 9. Pages

- **Countdown**: before the start.
- **Join**: selfie, name, location (exists today).
- **Map**: active players, faded when quiet, the out-of-area banner.
- **All Players**: each player's photo, name, points, attacker, current holder, X if eliminated (or "Out of bounds" / the admin's reason), ADMIN label, crown for the winner. Active players first, by points; then eliminated players, most recent first. Hosts line at the top.
- **SPOTTED: CAPTURED**: gallery of capture photos, newest first, each with "Jason got Tyler" and the time.
- **Feed**: the bell.
- **Admin**: player actions, disputes, game controls, reached only after entering the magic code.

## Open questions

- Points display: holding yourself makes a fresh player show 1 point. If "0 until you capture someone" reads better, display points minus one. Decide in design.

## Not in this version

- Automatic out-of-bounds elimination (dropped: fear of panic and unfair evictions at the edges).
- Push notifications and home-screen install.
- Background location (not possible for a web page).
