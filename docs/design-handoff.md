# Claude Design handoff: Polaroid Assassin

Paste everything below the line into Claude Design. For best results also attach:
phone screenshots of the live join screen and map screen, and
`docs/superpowers/specs/2026-12-08-game-rules-design.md` (the full rules).

---

## What I need

Design the complete phone experience for **Polaroid Assassin**, a live, one-afternoon party game played around Mission Bay, San Francisco. Two screens already exist and are built (join and map). Extend them into the full game: keep their visual language, and redesign them only where the new game needs it.

Deliver high-fidelity phone mockups (390 x 844, iPhone-sized) for every screen and state listed below, in **light and dark**, plus a short component sheet (buttons, player tile, banners, sheets, tab bar, badges) with the tokens they use. Show the capture flow and the elimination animation as a storyboard of frames.

## The game, briefly

- Players join on their phones inside the game area. Everyone carries a physical polaroid of themselves.
- You capture someone by tapping them on the shoulder. In the app you submit the capture with a photo of their "you got me" face. They confirm on their phone, and the phones must be close together.
- The victim hands over their polaroid **plus every polaroid they have collected**, and is out. **Points = polaroids you hold.** Example: Tyler holds 3; Jason catches Tyler; Jason gains 4.
- Each player has an **attacker** (who caught them, fixed) and a **holder** (who has their polaroid now, changes as polaroids move).
- The last player standing holds everyone's polaroid and wins (crown).
- Admins (hosts) unlock tools with a secret code. They can start the game, eliminate or un-eliminate anyone, settle disputes, and send recovery links.

## Who uses it, and where

- Adults at a birthday party, running around outdoors on their own phones, in daylight glare, one hand, often mid-sprint. Many will be first-time users who got a link in a group chat.
- The page must stay open the whole game (it keeps the screen awake), so it is looked at in quick glances.
- The tone is playful and a bit dramatic (spy game, "SPOTTED", polaroids), but never confusing. Clarity beats decoration: nobody should panic about whether they are in or out, or whether a capture went through.

## Technical constraints for the design

- Mobile web page, not a native app. Plain HTML, CSS and JavaScript, no framework. Content column max 480 px, centered, side gutter at least 20 px, respects iPhone safe areas.
- Light and dark themes, following the phone's setting.
- The map is Leaflet with OpenStreetMap tiles (tiles are inverted in dark mode). Map pins are HTML elements, so they can be any shape.
- Photos are JPEGs, max 640 px on the long side.
- No push notifications. Everything happens inside the open page.
- Respect reduced-motion: every animation needs a still fallback.

## Existing visual language (keep it)

The palette is pulled from the waterfront: fog, bay water, pier concrete, and the orange-red line drawn around the game area.

| Token | Light | Dark | Used for |
|---|---|---|---|
| `--fog` | #F1F3EF | #0B1419 | Page background |
| `--card` | #FFFFFF | #13212A | Cards, selfie well |
| `--concrete` | #D7DBD4 | #24343D | Dividers, map frame, input underline |
| `--ink` | #12222B | #E8EEEC | Text, outline buttons |
| `--muted` | #5B6B71 | #93A3A8 | Secondary text, hints |
| `--bay` | #0F4C5C | #6FB7C7 | "You're in the game area" status, location accuracy ring |
| `--line` | #FF4B2B | #FF6A4D | The accent: primary buttons, done steps, banners, game-area outline, avatar rings, errors |
| `--on-line` | #FFFFFF | #160A06 | Text on `--line` |
| `--locked` | #A9B2B0 | #4B5A60 | Locked steps, placeholders |

- Type: **Bricolage Grotesque** (Google Fonts, weights 400/600/800, optical sizes 12-96). Body 16 px, line-height 1.45.
- Display title: 800 weight, `clamp(56px, 17vw, 84px)`, line-height .88, letter-spacing -2.5px.
- Buttons: radius 14 px. Primary is full width, `--line` fill, 19 px / 600, padding 18 px. Secondary is transparent with a 1.5 px `--ink` border. Disabled is 35% opacity. Pressed scales to .98.
- Banners: `--line` fill, radius 14 px, bold 17 px title over a 14.5 px detail line.
- The map sits in a frame with radius 18 px and a 1 px `--concrete` border.
- The player's own map pin is their selfie in a 44 px circle: 3 px `--card` border, 2 px `--line` outer ring, soft drop shadow.

## Screens that exist today

### 1. Join (built)
Top to bottom:
- Title **"Assassin"** (display style) and "Mission Bay, San Francisco" in muted 17 px.
- A numbered checklist of 3 steps separated by `--concrete` hairlines. Each step has a 40 px circle marker with its number. States:
  - **locked**: grey marker and text;
  - **active**: `--ink` outlined marker;
  - **done**: `--line`-filled marker with a check.
  A step unlocks only when the one above is done.
  1. **Add a selfie**: hint "Other players use it to spot you, so take it today." A 132 px circle button with a dashed border reads "Take a selfie". Once taken, it shows the photo with a 3 px `--line` ring, and tapping retakes it.
  2. **Add your name**: a borderless 22 px text field with only a bottom border, placeholder "What your friends call you", max 40 characters.
  3. **Share your location**: hint "Your browser will ask first. The game uses it to show you on the map." Secondary button "Share my location". While waiting: "Waiting for your browser…". On success the hint reads "Location shared, accurate to about 20 m." and the button changes to "Update my location". On error the hint turns `--line` with a specific message (location blocked, not found, timed out).
- Primary button **"Join the game"**, disabled until all 3 steps are done. While saving: "Joining…". Errors appear below it in `--line`.

### 2. Map (built)
- Header row: the player's selfie (52 px circle, 3 px `--line` ring), their name (22 px / 600), and a status line underneath:
  - "Finding you…" (muted);
  - "You're in the game area" (`--bay`);
  - "You're at the edge of the game area" (`--bay`);
  - "Outside the game area" (muted).
- An out-of-area banner (`--line`): **"You are not in the game's mapped area"** / "You're about 350 m from the edge. Head to Mission Bay to play."
- A full-height map filling the rest of the screen:
  - The game area is outlined in `--line` (3 px stroke, 6% fill), with a soft 200 m band around it for GPS drift.
  - Everything outside the area is washed out with `--fog` at 55%.
  - The map is locked to the area, with zoom buttons bottom right.
  - The player shows as their selfie pin, with a `--bay` accuracy circle.
- Today only your own pin shows. There is no navigation yet.

## Screens and states to design

### Navigation and chrome (new)
- A way to move between **Map**, **Players** and **Spotted**. A bottom tab bar is the likely fit, but propose what works best one-handed.
- In the header: a **bell** with an unread dot (opens the feed), and the **admin entry icon**. The admin icon must look ordinary and forgettable (a gear, an info "i", or a small logo mark) so players don't think to tap it.
- A persistent mini status: your points, and whether you're in or out.

### A. Before the game: countdown
- Shown to everyone before the start: "The game starts at 11:00 AM" with a big live countdown, a one-line rules teaser, and "Keep this page open; it'll let you join the moment it starts."
- Joining is not possible yet. Consider showing the join checklist locked below it, or a "Get ready" preview.

### B. Join (revise the existing screen)
- Same checklist. New states:
  - "The game hasn't started yet" (joining locked);
  - "You're outside the game area, so you can't join from here" (Join disabled, with the distance);
  - "The game is over" (joining closed, link to see the winner).
- Add a short "How to play" (the 5 rules in one glance), reachable from here and later from the header.
- Add a reminder to keep the page open and to use one browser.

### C. Map (extend the existing screen)
- Every **active** player as a selfie pin. Your own pin is visually distinct from the others.
- A **quiet** player (not heard from in over 2 minutes) shows faded at their last spot, labeled "last seen 4 min ago".
- Tapping a pin opens a small card: name, points, "last seen", and a **Capture** button.
- The out-of-area banner stays (informational only; nobody is eliminated automatically).
- A **Capture** action is always reachable (pin card, or a primary button above the tab bar).
- **Eliminated view**: you can still watch, but capture is gone and the status says you're out ("Jason has your polaroid").
- **Spectator view**: a host or eliminated player sees the map with no "me" pin.

### D. Capture flow (new, the heart of the game). Storyboard it.
1. **Pick the victim**: a list or grid of active players' faces (nearest first, with distance), plus search.
2. **Snap the photo**: camera prompt "Get their 'you got me' face". Retake option.
3. **Submit → waiting**. The screen stays in a clear loading state and lists exactly what's still missing. Items tick off live as they're met:
   - "We can't find your location"
   - "We can't find Tyler's location"
   - "You're too far from Tyler (85 m). Get closer."
   - "Waiting for Tyler to confirm…"
   There's a **Cancel** button. Nothing needs retrying: it completes on its own the moment everything is met.
4. **Victim's phone**: an unmissable takeover. "Jason says he captured you." Shows the photo just taken, with **Yes, he got me** and **No, he didn't**.
5. **Success, both phones**: both jump to Players, and an animation X's out the victim's tile. The catcher's points tick up, and polaroids visibly fly into the catcher's tile. The victim sees "You're out. Hand Jason your polaroids (4)."
6. **Victim said No**: the catcher sees "Tyler says no" with **Try once more**. After a second No: "Capture cancelled" with a **Notify admins** button, which then confirms "Admins notified".
7. **Blocked attempts**: "Someone is already capturing Tyler", "You can't capture a host", "Tyler is already out".

### E. All Players (new)
- A grid of player tiles. Each tile shows:
  - photo, name, **points**;
  - **Caught by**: attacker;
  - **Polaroid with**: holder.
- **Active players** first, by points. Then **eliminated** players, most recent first:
  - the photo is X'd out in `--line`;
  - the tile reads "Caught by Jason" or "Out of bounds", or the admin's reason.
- **ADMIN** label on admins who play. A small "Hosts: Aditi, Sam" line at the top for admins who don't play.
- A count such as "7 of 12 still in".
- **Winner state**: the game is over; the winner's tile gets a crown and stands out; every other tile reads "Polaroid with: Jason".
- Your own tile is highlighted.

### F. SPOTTED: CAPTURED gallery (new)
- A fun, tabloid- or polaroid-wall-style gallery of capture photos, newest first. Each card reads "Jason got Tyler · 2:14 PM".
- Empty state before the first capture.

### G. Feed (bell, new)
- A short list, newest first, one line each:
  - "The game has started."
  - "Jason tagged Tyler. Jason now has 5 points."
  - "Admin eliminated Sam."
  - "Admin un-eliminated Tyler."
  - "Jason asked the hosts to review his capture of Tyler."
  - "Game over! Jason wins."
- An unread dot on the bell. Keep it minimal, never a pop-up.
- Everyone sees the same feed, hosts and players alike. Dispute requests appear there for all; there is no separate host feed.

### H. Admin (new)
- **Magic code prompt**: tapping the hidden icon opens a dramatic little sheet reading **"WHAT IS THE MAGIC CODE?"** with one field. Wrong code: a playful shake and a "Nope." message. Right code: "You're an admin".
- **Admin mode indicator**: subtle but always visible while active.
- **Game controls**: set the start time, **Start now**, **Reset game** (with a confirmation step designed into the page; no browser dialogs).
- **Tap a player in admin mode** to open an action sheet:
  - **Eliminate**: optional reason, optional attacker (player picker), optional holder (player picker), optional notes. Nothing is required.
  - **Un-eliminate**: shows what will be undone ("Tyler gets back 3 polaroids from Jason"), with optional notes.
  - **Recovery link**: shows a QR code and a copyable link, single-use.
  - **Remove admin**: only on another admin.
- **Disputes**: a badge on the admin icon, and a list where each dispute shows catcher, victim, time, photo and distance apart, with **Confirm capture** and **Dismiss**.

### I. Edge and system states
- **Lost connection**: "Reconnecting…", shown gently.
- **Location blocked** mid-game: how to turn it back on.
- **Recovery link opened**: "Welcome back, Tyler".
- **Identity lost**: "This phone isn't in the game. Ask a host for a recovery link."
- Empty map (no other players yet). A game with 2 players. A game with 40 players: tile density and pin overlap.

## Copy and tone

- Short, direct and warm. Write in sentence case, except for the deliberate shouts: **SPOTTED: CAPTURED** and **WHAT IS THE MAGIC CODE?**
- Always say what happened and what to do next. Never leave someone unsure whether a capture counted.

## Output

1. Mockups for every screen and state above, light and dark.
2. Capture-flow and elimination-animation storyboards, with timing notes.
3. A component sheet with the tokens used. Flag any new tokens. Reuse the existing ones where possible.
4. A short list of the design decisions and open questions you'd want me to confirm. One known open question: should a fresh player show **1 point** (they hold their own polaroid) or **0** until their first capture?
