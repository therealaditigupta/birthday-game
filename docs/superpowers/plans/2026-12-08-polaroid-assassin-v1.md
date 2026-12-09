# Polaroid Assassin v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the existing join-and-map page into the full v1 game: countdown, join, live map of everyone, captures with victim confirmation, scoring that moves polaroids, Players, Spotted, Feed, and hidden admin tools.

**Architecture:** The server stays a single stdlib-only Python process behind Caddy. All game rules live in a new `game.py` engine over SQLite. Each function takes a connection and `now`, so tests control time. `server.py` becomes thin HTTP routing. Phones poll `GET /api/state` every few seconds and get the whole game in one small JSON object. Photos are served as cacheable `/img/<id>.jpg` URLs, never inline. The frontend stays vanilla ES modules with no build step, split into one module per screen.

**Tech Stack:** Python 3.12 stdlib (`http.server`, `sqlite3`, `unittest`). Vanilla JS ES modules. Leaflet 1.9.4 and qrcodejs 1.0.0 from cdnjs. OpenStreetMap tiles. Caddy and systemd on AWS Lightsail.

**Spec:** `docs/superpowers/specs/2026-12-08-game-rules-design.md` (rules; wins on any conflict). Screens: `docs/design/Polaroid Assassin.dc.html` (open it in a browser; frame ids like "D3" below refer to it).

## Global Constraints

- No new Python dependencies. The server must run on a bare Ubuntu `python3`.
- No frontend build step. Plain `<script type="module">`; libraries only from `https://cdnjs.cloudflare.com` with exact versions.
- Points: a new player has **0 points**. A capture gives the catcher **the victim's points + 1**. Points = number of *other* players whose `holder_id` is you.
- "Next to each other": within **50 m**, both locations newer than **120 s**.
- A pending capture never expires. One pending capture per victim. One retry after a No.
- Tokens are secret: never returned for anyone but the caller, stored only as SHA-256 hashes.
- The admin code comes from the `ADMIN_CODE` environment variable, compared case-insensitively. It is never in the repo or on the phone.
- Copy: sentence case, except the deliberate shouts **SPOTTED: CAPTURED** and **WHAT IS THE MAGIC CODE?**
- Brewery link: `https://maps.app.goo.gl/sUvEwTWFG8UjXGbt9`
- Light and dark themes via `prefers-color-scheme`. Every animation has a reduced-motion fallback.
- Phone-first: 480 px max column, safe-area insets, 44 px minimum tap targets.
- Work on branch `v1-game`. Do not deploy until Task 12: the old frontend breaks after Task 1.

## File map

| File | Responsibility |
|---|---|
| `game.py` (new) | Schema and every rule: identity, join, clock, locations, captures, scoring, end, admin, recovery, `state()` snapshot |
| `server.py` (rewrite) | HTTP: routes, auth header, JSON in and out, `/img/`, `/r/<code>`, static `public/` |
| `test_game.py` (new) | Engine unit tests |
| `test_server.py` (rewrite) | HTTP tests: routing, auth, privacy of files and tokens |
| `public/index.html` (rewrite) | Every screen, sheet and overlay, as hidden sections |
| `public/styles.css` (extend) | Tokens (adds `--scrim`, `--line-wash`, `--shadow`, `--tile-filter`) and all components |
| `public/api.js` (new) | Identity storage and fetch wrapper |
| `public/store.js` (new) | Polling loop, online flag, subscribe/notify |
| `public/ui.js` (new) | Small DOM helpers: `h()`, sheets, formatting |
| `public/app.js` (rewrite) | Boot, screen routing, header, tabs, dock, wake lock, location posting |
| `public/join.js` (new; logic moved from `app.js`) | Join checklist |
| `public/countdown.js` (new) | Countdown and How to play |
| `public/map.js` (new) | Leaflet map, pins, out/over screen |
| `public/capture.js` (new) | Capture flow and victim takeover |
| `public/players.js` (new) | Players grid |
| `public/spotted.js` (new) | Gallery |
| `public/feed.js` (new) | Bell sheet |
| `public/admin.js` (new) | Magic code, tools, player sheet, recovery page |
| `public/zone.js` | Unchanged |
| `deploy/*` | Adds `EnvironmentFile`; tests run via unittest |

---

### Task 1: Engine foundation: SQLite, identity tokens, join, images, state

**Files:**
- Create: `game.py`, `test_game.py`
- Rewrite: `server.py`, `test_server.py`

**Interfaces:**
- Produces:
  - `game.connect(path) -> sqlite3.Connection`, with `row_factory=sqlite3.Row`.
  - `game.GameError(message, status=400)`.
  - Helpers: `game.hash_token(t)`, `game.person_for(conn, token) -> Row|None`, `game.save_image(conn, data_url) -> id`, `game.phase(conn, now) -> 'waiting'|'running'|'over'`, `game.points(conn) -> {id: int}`.
  - `game.join(conn, now, token, name, selfie) -> (person_id, token)`.
  - `game.settle(conn, now)` (Task 1: start announcement only).
  - `game.state(conn, now, me) -> dict`.
  - `server.open_db(path)`, `server.Handler`, `server.ROUTES`.

- [ ] **Step 1: Branch**

```bash
git checkout -b v1-game
```

- [ ] **Step 2: Write the failing engine tests**

`test_game.py`:
```python
"""Run: python3 -m unittest -q"""
import unittest

import game

SELFIE = 'data:image/jpeg;base64,AAAA'
T0 = 1_000_000.0


def fresh():
    conn = game.connect(':memory:')
    conn.execute('UPDATE game SET start_at=?', (T0,))
    return conn


def add_player(conn, name, now=T0):
    pid, token = game.join(conn, now, None, name, SELFIE)
    return game.person_for(conn, token), token


class JoinTest(unittest.TestCase):
    def test_join_returns_id_and_secret_token(self):
        conn = fresh()
        pid, token = game.join(conn, T0, None, ' Aditi ', SELFIE)
        me = game.person_for(conn, token)
        self.assertEqual(me['id'], pid)
        self.assertEqual(me['name'], 'Aditi')
        self.assertNotIn(token, str(dict(me)))  # only the hash is stored

    def test_join_blocked_before_start_and_after_end(self):
        conn = fresh()
        with self.assertRaisesRegex(game.GameError, "hasn't started"):
            game.join(conn, T0 - 1, None, 'A', SELFIE)
        conn.execute('UPDATE game SET ended_at=?', (T0,))
        with self.assertRaisesRegex(game.GameError, 'over'):
            game.join(conn, T0 + 1, None, 'A', SELFIE)

    def test_join_validates(self):
        conn = fresh()
        with self.assertRaises(game.GameError):
            game.join(conn, T0, None, '', SELFIE)
        with self.assertRaises(game.GameError):
            game.join(conn, T0, None, 'A', 'javascript:1')

    def test_rejoin_with_token_updates_same_player(self):
        conn = fresh()
        pid, token = game.join(conn, T0, None, 'Adi', SELFIE)
        pid2, token2 = game.join(conn, T0, token, 'Aditi', SELFIE)
        self.assertEqual((pid, token), (pid2, token2))
        self.assertEqual(game.person_for(conn, token)['name'], 'Aditi')

    def test_new_player_has_zero_points(self):
        conn = fresh()
        me, _ = add_player(conn, 'A')
        self.assertEqual(game.points(conn).get(me['id'], 0), 0)


class StateTest(unittest.TestCase):
    def test_state_hides_tokens_and_inlines_no_photos(self):
        conn = fresh()
        me, token = add_player(conn, 'A')
        s = game.state(conn, T0, me)
        self.assertNotIn(token, str(s))
        self.assertTrue(s['players'][0]['selfie'].startswith('/img/'))
        self.assertEqual(s['me']['id'], me['id'])
        self.assertEqual(s['game']['phase'], 'running')

    def test_settle_announces_start_once(self):
        conn = fresh()
        game.settle(conn, T0)
        game.settle(conn, T0 + 5)
        texts = [f['text'] for f in game.state(conn, T0 + 5, None)['feed']]
        self.assertEqual(texts, ['The game has started.'])


if __name__ == '__main__':
    unittest.main()
```

- [ ] **Step 3: Run the tests and watch them fail**

Run: `python3 -m unittest test_game -q`
Expected: `ModuleNotFoundError: No module named 'game'`

- [ ] **Step 4: Write `game.py`**

The full schema goes in now, so later tasks only add functions.

```python
"""Polaroid Assassin rules engine.

Every function takes a sqlite3 connection and `now` (epoch seconds) so tests
control time. Callers commit. Rules: docs/superpowers/specs/2026-12-08-game-rules-design.md
"""
import base64
import binascii
import hashlib
import json
import math
import secrets
import sqlite3
import uuid

CLOSE_M = 50      # catcher and victim must be this close
FRESH_S = 120     # a location older than this doesn't count
FEED_LIMIT = 60
TEXT_MAX = 200

SCHEMA = """
CREATE TABLE IF NOT EXISTS game (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  start_at REAL, announced INTEGER NOT NULL DEFAULT 0,
  ended_at REAL, winner_id TEXT);
INSERT OR IGNORE INTO game (id) VALUES (1);
CREATE TABLE IF NOT EXISTS people (
  id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0, is_player INTEGER NOT NULL DEFAULT 0,
  selfie_id TEXT, joined_at REAL, status TEXT NOT NULL DEFAULT 'active',
  holder_id TEXT, captured_by TEXT, eliminated_at REAL,
  elim_reason TEXT, elim_notes TEXT,
  lat REAL, lng REAL, accuracy REAL, loc_at REAL);
CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, data BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS captures (
  id TEXT PRIMARY KEY, catcher_id TEXT NOT NULL, victim_id TEXT NOT NULL,
  photo_id TEXT NOT NULL, attempt INTEGER NOT NULL,
  status TEXT NOT NULL,              -- pending | done | denied | cancelled
  confirmed INTEGER NOT NULL DEFAULT 0, gain INTEGER,
  created_at REAL NOT NULL, resolved_at REAL);
CREATE TABLE IF NOT EXISTS eliminations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, victim_id TEXT NOT NULL,
  moved TEXT NOT NULL,               -- JSON list of ids whose holder moved
  at REAL NOT NULL, undone INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS feed (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at REAL NOT NULL, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS recovery (
  code TEXT PRIMARY KEY, person_id TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0);
"""


class GameError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def connect(path):
    conn = sqlite3.connect(path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.executescript(SCHEMA)
    conn.commit()
    return conn


def new_id():
    return uuid.uuid4().hex


def hash_token(token):
    return hashlib.sha256(token.encode()).hexdigest()


def person_for(conn, token):
    if not token:
        return None
    return conn.execute('SELECT * FROM people WHERE token_hash=?', (hash_token(token),)).fetchone()


def _person(conn, pid):
    return conn.execute('SELECT * FROM people WHERE id=?', (pid,)).fetchone()


def _game(conn):
    return conn.execute('SELECT * FROM game').fetchone()


def _feed(conn, now, text):
    conn.execute('INSERT INTO feed (at, text) VALUES (?, ?)', (now, text))


def _name(value):
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= 40:
        raise GameError('Name must be 1 to 40 characters.')
    return value.strip()


def _optional_text(value):
    if value in (None, ''):
        return None
    if not isinstance(value, str) or len(value) > TEXT_MAX:
        raise GameError(f'Keep it under {TEXT_MAX} characters.')
    return value.strip() or None


def plural(n, word='point'):
    return f'{n} {word}' + ('' if n == 1 else 's')


def save_image(conn, data_url):
    prefix = 'data:image/jpeg;base64,'
    if not isinstance(data_url, str) or not data_url.startswith(prefix):
        raise GameError('Photo must be a JPEG.')
    try:
        data = base64.b64decode(data_url[len(prefix):], validate=True)
    except (binascii.Error, ValueError):
        raise GameError('Photo must be a JPEG.')
    if not data:
        raise GameError('Photo must be a JPEG.')
    image_id = new_id()
    conn.execute('INSERT INTO images (id, data) VALUES (?, ?)', (image_id, data))
    return image_id


def phase(conn, now):
    g = _game(conn)
    if g['ended_at'] is not None:
        return 'over'
    if g['start_at'] is not None and now >= g['start_at']:
        return 'running'
    return 'waiting'


def require_player(me):
    if not me:
        raise GameError("This phone isn't in the game.", 401)
    if not me['is_player']:
        raise GameError('Join the game first.', 403)


def join(conn, now, token, name, selfie):
    p = phase(conn, now)
    if p == 'over':
        raise GameError('The game is over.', 409)
    if p == 'waiting':
        raise GameError("The game hasn't started yet.", 409)
    name = _name(name)
    me = person_for(conn, token)
    selfie_id = save_image(conn, selfie)
    if me and me['is_player']:
        conn.execute('UPDATE people SET name=?, selfie_id=? WHERE id=?', (name, selfie_id, me['id']))
        return me['id'], token
    if me:  # a host joining as a player keeps their identity and admin
        conn.execute(
            "UPDATE people SET name=?, selfie_id=?, is_player=1, joined_at=?, status='active', holder_id=id WHERE id=?",
            (name, selfie_id, now, me['id']))
        return me['id'], token
    pid, token = new_id(), secrets.token_urlsafe(24)
    conn.execute(
        'INSERT INTO people (id, token_hash, name, is_player, selfie_id, joined_at, holder_id) VALUES (?,?,?,1,?,?,?)',
        (pid, hash_token(token), name, selfie_id, now, pid))
    return pid, token


def points(conn):
    rows = conn.execute(
        'SELECT holder_id, COUNT(*) AS n FROM people '
        'WHERE is_player=1 AND holder_id IS NOT NULL AND holder_id != id GROUP BY holder_id')
    return {r['holder_id']: r['n'] for r in rows}


def settle(conn, now):
    """Run time-based rules. Called on every state poll."""
    g = _game(conn)
    if g['start_at'] is not None and now >= g['start_at'] and not g['announced'] and g['ended_at'] is None:
        conn.execute('UPDATE game SET announced=1')
        _feed(conn, now, 'The game has started.')


def state(conn, now, me):
    g = _game(conn)
    pts = points(conn)
    rows = conn.execute('SELECT * FROM people ORDER BY joined_at, rowid').fetchall()
    by_id = {r['id']: r for r in rows}
    name_of = lambda pid: by_id[pid]['name'] if pid in by_id else None  # noqa: E731
    busy = {r['victim_id'] for r in conn.execute("SELECT victim_id FROM captures WHERE status='pending'")}
    is_admin = bool(me and me['is_admin'])

    players = []
    for p in rows:
        if not p['is_player']:
            continue
        d = {
            'id': p['id'], 'name': p['name'], 'selfie': f"/img/{p['selfie_id']}.jpg",
            'isAdmin': bool(p['is_admin']), 'status': p['status'], 'points': pts.get(p['id'], 0),
            'capturedById': p['captured_by'], 'capturedBy': name_of(p['captured_by']),
            'holderId': p['holder_id'], 'holder': name_of(p['holder_id']),
            'reason': p['elim_reason'], 'eliminatedAt': p['eliminated_at'], 'busy': p['id'] in busy,
        }
        if p['status'] == 'active':
            d.update(lat=p['lat'], lng=p['lng'], accuracy=p['accuracy'], locAt=p['loc_at'])
        if is_admin:
            d['notes'] = p['elim_notes']
            if p['status'] == 'out':
                d['undo'] = _undo_preview(conn, p['id'], by_id)
        players.append(d)

    out = {
        'now': now,
        'game': {'phase': phase(conn, now), 'startAt': g['start_at'], 'endedAt': g['ended_at'], 'winnerId': g['winner_id']},
        'me': None,
        'players': players,
        'hosts': [r['name'] for r in rows if r['is_admin'] and not r['is_player']],
        'feed': [dict(r) for r in conn.execute('SELECT id, at, text FROM feed ORDER BY id DESC LIMIT ?', (FEED_LIMIT,))],
        'gallery': [
            {'id': r['id'], 'photo': f"/img/{r['photo_id']}.jpg", 'catcher': name_of(r['catcher_id']),
             'victim': name_of(r['victim_id']), 'at': r['resolved_at']}
            for r in conn.execute("SELECT * FROM captures WHERE status='done' ORDER BY resolved_at DESC")],
        'myCapture': None,
        'incoming': None,
    }
    if me:
        out['me'] = {'id': me['id'], 'name': me['name'], 'isAdmin': bool(me['is_admin']), 'isPlayer': bool(me['is_player'])}
        out['myCapture'] = _my_capture(conn, now, me, name_of)
        inc = conn.execute(
            "SELECT * FROM captures WHERE victim_id=? AND status='pending' AND confirmed=0 ORDER BY created_at DESC LIMIT 1",
            (me['id'],)).fetchone()
        if inc:
            out['incoming'] = {'id': inc['id'], 'catcher': name_of(inc['catcher_id']), 'photo': f"/img/{inc['photo_id']}.jpg"}
    return out


# Filled in by later tasks; defined now so state() works from Task 1.
def _my_capture(conn, now, me, name_of):
    return None


def _undo_preview(conn, pid, by_id):
    return []
```

- [ ] **Step 5: Run the engine tests**

Run: `python3 -m unittest test_game -q`
Expected: `OK`

- [ ] **Step 6: Rewrite `test_server.py` for the new API**

```python
"""Run: python3 -m unittest -q"""
import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

import server

SELFIE = 'data:image/jpeg;base64,AAAA'


class ServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        server.open_db(Path(cls.tmp.name) / 'game.db')
        server.conn.execute('UPDATE game SET start_at=0')
        server.conn.commit()
        server.ADMIN_CODE = 'pineapple'
        cls.httpd = ThreadingHTTPServer(('127.0.0.1', 0), server.Handler)
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()
        cls.base = f'http://127.0.0.1:{cls.httpd.server_port}'

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.tmp.cleanup()

    def call(self, method, path, body=None, token=None):
        headers = {'Content-Type': 'application/json'}
        if token:
            headers['Authorization'] = f'Bearer {token}'
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def status(self, path):
        try:
            with urllib.request.urlopen(self.base + path) as r:
                return r.status
        except urllib.error.HTTPError as e:
            return e.code

    def test_join_then_state_knows_me(self):
        code, j = self.call('POST', '/api/join', {'name': 'Aditi', 'selfie': SELFIE})
        self.assertEqual(code, 200)
        code, s = self.call('GET', '/api/state', token=j['token'])
        self.assertEqual(s['me']['id'], j['id'])
        self.assertNotIn(j['token'], json.dumps(s))
        self.assertEqual(self.status(s['players'][0]['selfie']), 200)

    def test_bad_input(self):
        self.assertEqual(self.call('POST', '/api/join', {'name': '', 'selfie': SELFIE})[0], 400)
        self.assertEqual(self.call('POST', '/api/join', ['not', 'a', 'dict'])[0], 400)
        self.assertEqual(self.call('POST', '/api/nope', {})[0], 404)

    def test_private_files_stay_private(self):
        self.assertEqual(self.status('/'), 200)
        self.assertEqual(self.status('/app.js'), 200)
        self.assertEqual(self.status('/r/abc123'), 200)  # recovery links serve the app
        for private in ['/game.db', '/server.py', '/game.py', '/.git/config', '/../server.py']:
            self.assertEqual(self.status(private), 404, private)


if __name__ == '__main__':
    unittest.main()
```

- [ ] **Step 7: Rewrite `server.py`**

```python
#!/usr/bin/env python3
"""Serves public/ and the game API. All rules live in game.py.

Run: python3 server.py [port]   (default: $PORT, else 8000)
Env: DATA_DIR (where game.db lives), ADMIN_CODE (the magic code; admin is off if unset).
"""
import json
import os
import re
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import game

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / 'public'
DATA_DIR = Path(os.environ.get('DATA_DIR') or ROOT)
ADMIN_CODE = os.environ.get('ADMIN_CODE', '')
MAX_BODY = 1_500_000  # a selfie or capture photo is ~50-150 KB
lock = threading.Lock()  # one request touches the database at a time
conn = None


def open_db(path=None):
    global conn
    conn = game.connect(str(path or DATA_DIR / 'game.db'))
    return conn


def api_state(me, body, m, now, token):
    game.settle(conn, now)
    return game.state(conn, now, me)


def api_join(me, body, m, now, token):
    pid, token = game.join(conn, now, token, body.get('name'), body.get('selfie'))
    return {'id': pid, 'token': token}


ROUTES = [
    ('GET', r'/api/state', api_state),
    ('POST', r'/api/join', api_join),
]


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PUBLIC), **kwargs)

    def send_json(self, code, data):
        raw = json.dumps(data).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(raw)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        path = self.path.split('?')[0]
        if path.startswith('/api/'):
            return self.api('GET', path)
        m = re.fullmatch(r'/img/([0-9a-f]{32})\.jpg', path)
        if m:
            return self.image(m.group(1))
        if re.fullmatch(r'/r/[A-Za-z0-9_-]+', path):
            self.path = '/index.html'  # recovery links open the app
        return super().do_GET()

    def do_POST(self):
        path = self.path.split('?')[0]
        if not path.startswith('/api/'):
            return self.send_json(404, {'error': 'Not found.'})
        return self.api('POST', path)

    def image(self, image_id):
        with lock:
            row = conn.execute('SELECT data FROM images WHERE id=?', (image_id,)).fetchone()
        if not row:
            return self.send_json(404, {'error': 'Not found.'})
        self.send_response(200)
        self.send_header('Content-Type', 'image/jpeg')
        self.send_header('Content-Length', str(len(row['data'])))
        self.send_header('Cache-Control', 'public, max-age=31536000, immutable')
        self.end_headers()
        self.wfile.write(row['data'])

    def api(self, method, path):
        for route_method, pattern, fn in ROUTES:
            m = re.fullmatch(pattern, path)
            if m and route_method == method:
                break
        else:
            return self.send_json(404, {'error': 'Not found.'})
        body = {}
        if method == 'POST':
            size = int(self.headers.get('Content-Length') or 0)
            if size > MAX_BODY:
                return self.send_json(413, {'error': 'That photo is too large.'})
            try:
                body = json.loads(self.rfile.read(size) or b'{}')
            except json.JSONDecodeError:
                return self.send_json(400, {'error': 'Bad request.'})
            if not isinstance(body, dict):
                return self.send_json(400, {'error': 'Bad request.'})
        auth = self.headers.get('Authorization', '')
        token = auth[7:] if auth.startswith('Bearer ') else None
        with lock:
            try:
                me = game.person_for(conn, token)
                result = fn(me, body, m, time.time(), token)
                conn.commit()
            except game.GameError as e:
                conn.rollback()
                return self.send_json(e.status, {'error': str(e)})
            except Exception:
                conn.rollback()
                raise
        self.send_json(200, result)


if __name__ == '__main__':
    port = int(sys.argv[1] if len(sys.argv) > 1 else os.environ.get('PORT', 8000))
    open_db()
    print(f'Serving on http://localhost:{port}', flush=True)
    # Stays on 127.0.0.1 even when hosted: Caddy forwards public traffic here.
    ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()
```

- [ ] **Step 8: Run all tests**

Run: `python3 -m unittest -q`
Expected: `OK`. `test_private_files_stay_private` passes because `game.db` sits in the temp dir and `public/` holds no secrets.

- [ ] **Step 9: Commit**

```bash
git add game.py test_game.py server.py test_server.py
git commit -m "Move the game to a SQLite rules engine with secret player tokens"
```

---

### Task 2: Game clock and admin unlock, start, reset

**Files:** Modify `game.py`, `server.py`, `test_game.py`, `test_server.py`

**Interfaces:**
- Consumes: Task 1 helpers.
- Produces:
  - `game.require_admin(me)`.
  - `game.unlock(conn, token, code, expected, name=None) -> (id, token)`.
  - `game.set_start(conn, now, me, start_at=None, start_now=False)`.
  - `game.reset(conn, me)`.
  - Routes: `POST /api/admin/unlock {code, name?}` → `{id, token}`; `POST /api/admin/start {startAt?: epoch seconds, now?: true}`; `POST /api/admin/reset`.

- [ ] **Step 1: Write the failing tests** (append to `test_game.py`, above the `__main__` guard)

```python
class AdminClockTest(unittest.TestCase):
    def test_wrong_code_and_disabled_admin(self):
        conn = fresh()
        with self.assertRaisesRegex(game.GameError, 'Nope'):
            game.unlock(conn, None, 'banana', 'Pineapple', 'Aditi')
        with self.assertRaisesRegex(game.GameError, 'turned off'):
            game.unlock(conn, None, 'x', '', 'Aditi')

    def test_host_unlock_needs_name_and_is_not_a_player(self):
        conn = fresh()
        with self.assertRaisesRegex(game.GameError, 'name'):
            game.unlock(conn, None, 'pineapple', 'Pineapple')
        hid, token = game.unlock(conn, None, ' PINEAPPLE ', 'Pineapple', 'Aditi')
        s = game.state(conn, T0, game.person_for(conn, token))
        self.assertEqual(s['hosts'], ['Aditi'])
        self.assertEqual(s['players'], [])
        self.assertTrue(s['me']['isAdmin'])

    def test_player_unlock_keeps_token(self):
        conn = fresh()
        me, token = add_player(conn, 'Priya')
        self.assertEqual(game.unlock(conn, token, 'pineapple', 'pineapple'), (me['id'], token))
        self.assertTrue(game.person_for(conn, token)['is_admin'])

    def test_host_can_join_later_and_stays_admin(self):
        conn = fresh()
        hid, token = game.unlock(conn, None, 'p', 'p', 'Aditi')
        pid, token2 = game.join(conn, T0, token, 'Aditi', SELFIE)
        self.assertEqual((hid, token), (pid, token2))
        s = game.state(conn, T0, game.person_for(conn, token))
        self.assertEqual(s['hosts'], [])
        self.assertTrue(s['players'][0]['isAdmin'])

    def test_start_now_and_schedule(self):
        conn = game.connect(':memory:')
        _, token = game.unlock(conn, None, 'p', 'p', 'Aditi')
        admin = game.person_for(conn, token)
        self.assertEqual(game.phase(conn, T0), 'waiting')
        game.set_start(conn, T0, admin, start_at=T0 + 3600)
        self.assertEqual(game.phase(conn, T0), 'waiting')
        game.set_start(conn, T0, admin, start_now=True)
        self.assertEqual(game.phase(conn, T0), 'running')
        me, _ = add_player(conn, 'A')
        with self.assertRaisesRegex(game.GameError, 'Admins only'):
            game.set_start(conn, T0, me, start_now=True)

    def test_reset_keeps_admins_as_hosts(self):
        conn = fresh()
        _, ptoken = add_player(conn, 'Priya')
        game.unlock(conn, ptoken, 'p', 'p')
        add_player(conn, 'Tyler')
        game.reset(conn, game.person_for(conn, ptoken))
        s = game.state(conn, T0, game.person_for(conn, ptoken))
        self.assertEqual(s['players'], [])
        self.assertEqual(s['hosts'], ['Priya'])
        self.assertEqual(s['game']['phase'], 'waiting')
        self.assertEqual(s['feed'], [])
```

- [ ] **Step 2: Run them and watch them fail**

Run: `python3 -m unittest test_game -q`
Expected: `AttributeError: module 'game' has no attribute 'unlock'`

- [ ] **Step 3: Implement** (append to `game.py`)

```python
def require_admin(me):
    if not me or not me['is_admin']:
        raise GameError('Admins only.', 403)


def unlock(conn, token, code, expected, name=None):
    if not expected:
        raise GameError('Admin is turned off on this server.', 403)
    given = code.strip().lower().encode() if isinstance(code, str) else b''
    if not secrets.compare_digest(given, expected.strip().lower().encode()):
        raise GameError('Nope.', 403)
    me = person_for(conn, token)
    if me:
        conn.execute('UPDATE people SET is_admin=1 WHERE id=?', (me['id'],))
        return me['id'], token
    if not isinstance(name, str) or not name.strip():
        raise GameError('Add your name to become a host.')
    pid, token = new_id(), secrets.token_urlsafe(24)
    conn.execute('INSERT INTO people (id, token_hash, name, is_admin) VALUES (?,?,?,1)',
                 (pid, hash_token(token), _name(name)))
    return pid, token


def set_start(conn, now, me, start_at=None, start_now=False):
    require_admin(me)
    if phase(conn, now) == 'over':
        raise GameError('The game is over. Reset it to play again.', 409)
    if start_now:
        start_at = now
    if not isinstance(start_at, (int, float)) or isinstance(start_at, bool):
        raise GameError('Pick a start time.')
    announced = _game(conn)['announced'] if start_at <= now else 0
    conn.execute('UPDATE game SET start_at=?, announced=?', (float(start_at), announced))


def reset(conn, me):
    require_admin(me)
    for table in ('captures', 'eliminations', 'feed', 'recovery', 'images'):
        conn.execute(f'DELETE FROM {table}')
    conn.execute('DELETE FROM people WHERE is_admin=0')
    conn.execute(
        "UPDATE people SET is_player=0, selfie_id=NULL, joined_at=NULL, status='active', holder_id=NULL, "
        'captured_by=NULL, eliminated_at=NULL, elim_reason=NULL, elim_notes=NULL, '
        'lat=NULL, lng=NULL, accuracy=NULL, loc_at=NULL')
    conn.execute('UPDATE game SET start_at=NULL, announced=0, ended_at=NULL, winner_id=NULL')
```

Add these routes to `server.py` (functions above `ROUTES`, entries inside it):

```python
def api_unlock(me, body, m, now, token):
    pid, token = game.unlock(conn, token, body.get('code'), ADMIN_CODE, body.get('name'))
    return {'id': pid, 'token': token}


def api_start(me, body, m, now, token):
    game.set_start(conn, now, me, start_at=body.get('startAt'), start_now=bool(body.get('now')))
    return {'ok': True}


def api_reset(me, body, m, now, token):
    game.reset(conn, me)
    return {'ok': True}

# in ROUTES:
    ('POST', r'/api/admin/unlock', api_unlock),
    ('POST', r'/api/admin/start', api_start),
    ('POST', r'/api/admin/reset', api_reset),
```

Add to `test_server.py`:

```python
    def test_admin_needs_the_code(self):
        self.assertEqual(self.call('POST', '/api/admin/unlock', {'code': 'nope', 'name': 'A'})[0], 403)
        self.assertEqual(self.call('POST', '/api/admin/start', {'now': True})[0], 403)
        code, j = self.call('POST', '/api/admin/unlock', {'code': 'Pineapple', 'name': 'Host'})
        self.assertEqual(code, 200)
        self.assertEqual(self.call('POST', '/api/admin/start', {'now': True}, token=j['token'])[0], 200)
```

- [ ] **Step 4: Run all tests**

Run: `python3 -m unittest -q`
Expected: `OK`

- [ ] **Step 5: Commit**

```bash
git add game.py server.py test_game.py test_server.py
git commit -m "Add the magic code, hosts, start time, and reset"
```

---

### Task 3: Locations, captures, scoring, game end

**Files:** Modify `game.py`, `server.py`, `test_game.py`

**Interfaces:**
- Produces:
  - `game.set_location(conn, now, me, lat, lng, accuracy)`.
  - `game.start_capture(conn, now, me, victim_id, photo) -> capture_id`.
  - `game.answer(conn, now, me, cid, yes)`, `game.retry(conn, now, me, cid) -> new_id`, `game.cancel_capture(conn, now, me, cid)`.
  - `game.checklist(conn, now, cap) -> {myLocation, theirLocation, distanceM, close, confirmed, ready}`.
  - `game._eliminate(conn, now, victim_id, attacker_id, holder_id, reason, notes)` and `game._check_end(conn, now)`, both used by Task 4.
  - `settle()` now applies ready captures and ends the game.
  - `state()['myCapture']` = `{id, victimId, victim, attempt, status, gain, photo, checklist|null}`.
  - Routes: `POST /api/location {lat,lng,accuracy}`; `POST /api/captures {victimId, photo}` → `{id}`; `POST /api/captures/<id>/answer {yes}`; `.../retry` → `{id}`; `.../cancel`.

- [ ] **Step 1: Write the failing tests**

```python
HERE = (37.7726, -122.3890)
NEAR = (37.7727, -122.3890)   # ~11 m away
FAR = (37.7740, -122.3890)    # ~155 m away


def at(conn, me, pos, now=T0):
    game.set_location(conn, now, me, pos[0], pos[1], 10.0)


def me_(conn, token):
    return game.person_for(conn, token)


def capture(conn, catcher_tok, victim_tok, now=T0, pos=(HERE, NEAR), yes=True):
    at(conn, me_(conn, catcher_tok), pos[0], now)
    at(conn, me_(conn, victim_tok), pos[1], now)
    cid = game.start_capture(conn, now, me_(conn, catcher_tok), me_(conn, victim_tok)['id'], SELFIE)
    if yes is not None:
        game.answer(conn, now, me_(conn, victim_tok), cid, yes)
    game.settle(conn, now)
    return cid


class CaptureTest(unittest.TestCase):
    def setUp(self):
        self.conn = fresh()
        self.toks = {n: add_player(self.conn, n)[1] for n in ('Jason', 'Tyler', 'Ruth', 'Zoe', 'Dev', 'Kai')}

    def pts(self, name):
        return game.points(self.conn).get(me_(self.conn, self.toks[name])['id'], 0)

    def status(self, cid):
        return self.conn.execute('SELECT status FROM captures WHERE id=?', (cid,)).fetchone()['status']

    def test_capture_needs_confirmation_and_closeness(self):
        t = self.toks
        cid = capture(self.conn, t['Jason'], t['Tyler'], yes=None)
        self.assertEqual(self.status(cid), 'pending')
        game.answer(self.conn, T0, me_(self.conn, t['Tyler']), cid, True)
        at(self.conn, me_(self.conn, t['Tyler']), FAR)
        game.settle(self.conn, T0)
        self.assertEqual(self.status(cid), 'pending')  # too far
        at(self.conn, me_(self.conn, t['Tyler']), NEAR)
        game.settle(self.conn, T0)
        self.assertEqual(self.status(cid), 'done')
        self.assertEqual(self.pts('Jason'), 1)

    def test_stale_location_blocks(self):
        t = self.toks
        cid = capture(self.conn, t['Jason'], t['Tyler'], now=T0)
        self.assertEqual(self.status(cid), 'done')
        at(self.conn, me_(self.conn, t['Ruth']), HERE, now=T0)
        at(self.conn, me_(self.conn, t['Jason']), HERE, now=T0 + 200)
        cid = game.start_capture(self.conn, T0 + 200, me_(self.conn, t['Jason']), me_(self.conn, t['Ruth'])['id'], SELFIE)
        game.answer(self.conn, T0 + 200, me_(self.conn, t['Ruth']), cid, True)
        game.settle(self.conn, T0 + 200)
        self.assertEqual(self.status(cid), 'pending')
        self.assertFalse(game.checklist(self.conn, T0 + 200, self.conn.execute(
            'SELECT * FROM captures WHERE id=?', (cid,)).fetchone())['theirLocation'])

    def test_chain_scoring_tyler_3_then_jason_gains_4(self):
        t = self.toks
        for v in ('Ruth', 'Zoe', 'Dev'):
            capture(self.conn, t['Tyler'], t[v])
        self.assertEqual(self.pts('Tyler'), 3)
        capture(self.conn, t['Jason'], t['Tyler'])
        self.assertEqual(self.pts('Jason'), 4)
        self.assertEqual(self.pts('Tyler'), 0)
        s = game.state(self.conn, T0, None)
        ruth = next(p for p in s['players'] if p['name'] == 'Ruth')
        self.assertEqual((ruth['capturedBy'], ruth['holder']), ('Tyler', 'Jason'))
        self.assertIn('Jason tagged Tyler. Jason now has 4 points.', [f['text'] for f in s['feed']])

    def test_no_then_retry_once_then_final(self):
        t = self.toks
        cid = capture(self.conn, t['Jason'], t['Tyler'], yes=False)
        self.assertEqual(self.status(cid), 'denied')
        cid2 = game.retry(self.conn, T0, me_(self.conn, t['Jason']), cid)
        game.answer(self.conn, T0, me_(self.conn, t['Tyler']), cid2, False)
        with self.assertRaisesRegex(game.GameError, 'once more'):
            game.retry(self.conn, T0, me_(self.conn, t['Jason']), cid2)

    def test_one_pending_capture_per_victim(self):
        t = self.toks
        capture(self.conn, t['Jason'], t['Tyler'], yes=None)
        with self.assertRaisesRegex(game.GameError, 'already capturing Tyler'):
            game.start_capture(self.conn, T0, me_(self.conn, t['Kai']), me_(self.conn, t['Tyler'])['id'], SELFIE)

    def test_cannot_capture_self_out_players_or_hosts(self):
        t = self.toks
        jason = me_(self.conn, t['Jason'])
        with self.assertRaisesRegex(game.GameError, 'yourself'):
            game.start_capture(self.conn, T0, jason, jason['id'], SELFIE)
        capture(self.conn, t['Jason'], t['Tyler'])
        with self.assertRaisesRegex(game.GameError, 'already out'):
            game.start_capture(self.conn, T0, me_(self.conn, t['Kai']), me_(self.conn, t['Tyler'])['id'], SELFIE)
        with self.assertRaisesRegex(game.GameError, "You're out"):
            game.start_capture(self.conn, T0, me_(self.conn, t['Tyler']), jason['id'], SELFIE)
        hid, _ = game.unlock(self.conn, None, 'p', 'p', 'Host')
        with self.assertRaisesRegex(game.GameError, 'host'):
            game.start_capture(self.conn, T0, jason, hid, SELFIE)

    def test_catcher_out_cancels_their_pending_capture(self):
        t = self.toks
        cid = capture(self.conn, t['Tyler'], t['Ruth'], yes=None)
        capture(self.conn, t['Jason'], t['Tyler'])
        self.assertEqual(self.status(cid), 'cancelled')

    def test_last_one_standing_wins(self):
        t = self.toks
        for v in ('Tyler', 'Ruth', 'Zoe', 'Dev', 'Kai'):
            capture(self.conn, t['Jason'], t[v])
        s = game.state(self.conn, T0, None)
        self.assertEqual(s['game']['phase'], 'over')
        self.assertEqual(s['game']['winnerId'], me_(self.conn, t['Jason'])['id'])
        self.assertEqual(self.pts('Jason'), 5)
        self.assertEqual(s['feed'][0]['text'], 'Game over! Jason wins.')

    def test_my_capture_in_state(self):
        t = self.toks
        cid = capture(self.conn, t['Jason'], t['Tyler'], pos=(HERE, FAR), yes=None)
        s = game.state(self.conn, T0, me_(self.conn, t['Jason']))
        self.assertEqual(s['myCapture']['id'], cid)
        self.assertEqual(s['myCapture']['checklist']['close'], False)
        self.assertGreater(s['myCapture']['checklist']['distanceM'], 100)
        victim = game.state(self.conn, T0, me_(self.conn, t['Tyler']))
        self.assertEqual(victim['incoming']['catcher'], 'Jason')
```

- [ ] **Step 2: Run them and watch them fail**

Run: `python3 -m unittest test_game -q`
Expected: `AttributeError: module 'game' has no attribute 'set_location'`

- [ ] **Step 3: Implement.** Append to `game.py`, replace the `_my_capture` stub, and extend `settle`.

```python
def _number(v):
    if not isinstance(v, (int, float)) or isinstance(v, bool) or math.isnan(v):
        raise GameError('Bad location.')
    return float(v)


def set_location(conn, now, me, lat, lng, accuracy):
    require_player(me)
    lat, lng, accuracy = _number(lat), _number(lng), _number(accuracy)
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        raise GameError('Bad location.')
    conn.execute('UPDATE people SET lat=?, lng=?, accuracy=?, loc_at=? WHERE id=?',
                 (lat, lng, accuracy, now, me['id']))


def distance_m(a_lat, a_lng, b_lat, b_lng):
    r = 6_371_000
    p1, p2 = math.radians(a_lat), math.radians(b_lat)
    dp, dl = p2 - p1, math.radians(b_lng - a_lng)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def _check_can_capture(conn, now, me, victim_id):
    require_player(me)
    if phase(conn, now) != 'running':
        raise GameError('The game is not running.', 409)
    if me['status'] != 'active':
        raise GameError("You're out, so you can't capture.", 409)
    victim = _person(conn, victim_id) if isinstance(victim_id, str) else None
    if not victim:
        raise GameError('No such player.', 404)
    if not victim['is_player']:
        raise GameError("You can't capture a host.", 409)
    if victim['id'] == me['id']:
        raise GameError("You can't capture yourself.", 409)
    if victim['status'] != 'active':
        raise GameError(f"{victim['name']} is already out.", 409)
    busy = conn.execute("SELECT 1 FROM captures WHERE victim_id=? AND status='pending' AND catcher_id != ?",
                        (victim['id'], me['id'])).fetchone()
    if busy:
        raise GameError(f"Someone is already capturing {victim['name']}.", 409)
    return victim


def _new_capture(conn, now, catcher_id, victim_id, photo_id, attempt):
    # One capture at a time per catcher and per victim: replace any older one.
    conn.execute("UPDATE captures SET status='cancelled', resolved_at=? WHERE status='pending' AND catcher_id=?",
                 (now, catcher_id))
    cid = new_id()
    conn.execute(
        "INSERT INTO captures (id, catcher_id, victim_id, photo_id, attempt, status, created_at) "
        "VALUES (?,?,?,?,?,'pending',?)", (cid, catcher_id, victim_id, photo_id, attempt, now))
    return cid


def start_capture(conn, now, me, victim_id, photo):
    victim = _check_can_capture(conn, now, me, victim_id)
    return _new_capture(conn, now, me['id'], victim['id'], save_image(conn, photo), 1)


def _capture(conn, cid):
    cap = conn.execute('SELECT * FROM captures WHERE id=?', (cid,)).fetchone()
    if not cap:
        raise GameError('No such capture.', 404)
    return cap


def answer(conn, now, me, cid, yes):
    require_player(me)
    cap = _capture(conn, cid)
    if cap['victim_id'] != me['id']:
        raise GameError('That capture is not about you.', 403)
    if cap['status'] != 'pending':
        return
    if yes is True:
        conn.execute('UPDATE captures SET confirmed=1 WHERE id=?', (cid,))
    else:
        conn.execute("UPDATE captures SET status='denied', resolved_at=? WHERE id=?", (now, cid))


def retry(conn, now, me, cid):
    cap = _capture(conn, cid)
    if not me or cap['catcher_id'] != me['id']:
        raise GameError('That capture is not yours.', 403)
    if cap['status'] != 'denied' or cap['attempt'] != 1:
        raise GameError('You can only ask once more.', 409)
    _check_can_capture(conn, now, me, cap['victim_id'])
    return _new_capture(conn, now, me['id'], cap['victim_id'], cap['photo_id'], 2)


def cancel_capture(conn, now, me, cid):
    cap = _capture(conn, cid)
    if not me or cap['catcher_id'] != me['id']:
        raise GameError('That capture is not yours.', 403)
    if cap['status'] == 'pending':
        conn.execute("UPDATE captures SET status='cancelled', resolved_at=? WHERE id=?", (now, cid))


def checklist(conn, now, cap):
    catcher, victim = _person(conn, cap['catcher_id']), _person(conn, cap['victim_id'])
    fresh = lambda p: p['loc_at'] is not None and now - p['loc_at'] <= FRESH_S  # noqa: E731
    mine, theirs = fresh(catcher), fresh(victim)
    dist = distance_m(catcher['lat'], catcher['lng'], victim['lat'], victim['lng']) if mine and theirs else None
    close = dist is not None and dist <= CLOSE_M
    active = catcher['status'] == 'active' and victim['status'] == 'active'
    return {'myLocation': mine, 'theirLocation': theirs,
            'distanceM': round(dist) if dist is not None else None,
            'close': close, 'confirmed': bool(cap['confirmed']),
            'ready': active and close and bool(cap['confirmed'])}


def _eliminate(conn, now, victim_id, attacker_id, holder_id, reason, notes):
    moved = [r['id'] for r in conn.execute('SELECT id FROM people WHERE is_player=1 AND holder_id=?', (victim_id,))]
    conn.executemany('UPDATE people SET holder_id=? WHERE id=?', [(holder_id, m) for m in moved])
    conn.execute("UPDATE people SET status='out', captured_by=?, eliminated_at=?, elim_reason=?, elim_notes=? WHERE id=?",
                 (attacker_id, now, reason, notes, victim_id))
    conn.execute('INSERT INTO eliminations (victim_id, moved, at) VALUES (?,?,?)', (victim_id, json.dumps(moved), now))
    conn.execute("UPDATE captures SET status='cancelled', resolved_at=? WHERE status='pending' AND (catcher_id=? OR victim_id=?)",
                 (now, victim_id, victim_id))


def _apply_capture(conn, now, cap):
    before = points(conn).get(cap['catcher_id'], 0)
    _eliminate(conn, now, cap['victim_id'], cap['catcher_id'], cap['catcher_id'], None, None)
    after = points(conn).get(cap['catcher_id'], 0)
    conn.execute("UPDATE captures SET status='done', resolved_at=?, gain=? WHERE id=?", (now, after - before, cap['id']))
    catcher, victim = _person(conn, cap['catcher_id']), _person(conn, cap['victim_id'])
    _feed(conn, now, f"{catcher['name']} tagged {victim['name']}. {catcher['name']} now has {plural(after)}.")


def _check_end(conn, now):
    if phase(conn, now) != 'running':
        return
    active = conn.execute("SELECT id, name FROM people WHERE is_player=1 AND status='active'").fetchall()
    if len(active) != 1 or not conn.execute('SELECT 1 FROM eliminations WHERE undone=0').fetchone():
        return
    winner = active[0]
    conn.execute('UPDATE people SET holder_id=? WHERE is_player=1 AND holder_id IS NULL', (winner['id'],))
    conn.execute('UPDATE game SET ended_at=?, winner_id=?', (now, winner['id']))
    _feed(conn, now, f"Game over! {winner['name']} wins.")


def _my_capture(conn, now, me, name_of):
    cap = conn.execute('SELECT * FROM captures WHERE catcher_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1',
                       (me['id'],)).fetchone()
    if not cap:
        return None
    return {'id': cap['id'], 'victimId': cap['victim_id'], 'victim': name_of(cap['victim_id']),
            'attempt': cap['attempt'], 'status': cap['status'], 'gain': cap['gain'],
            'photo': f"/img/{cap['photo_id']}.jpg",
            'checklist': checklist(conn, now, cap) if cap['status'] == 'pending' else None}
```

Extend `settle` (keep the announcement block, then add):

```python
    if phase(conn, now) != 'running':
        return
    for cap in conn.execute("SELECT * FROM captures WHERE status='pending' AND confirmed=1 ORDER BY created_at").fetchall():
        if checklist(conn, now, cap)['ready']:
            _apply_capture(conn, now, cap)
    _check_end(conn, now)
```

Delete the old `_my_capture` stub from Task 1.

Routes in `server.py`:

```python
def api_location(me, body, m, now, token):
    game.set_location(conn, now, me, body.get('lat'), body.get('lng'), body.get('accuracy'))
    game.settle(conn, now)
    return {'ok': True}


def api_capture(me, body, m, now, token):
    return {'id': game.start_capture(conn, now, me, body.get('victimId'), body.get('photo'))}


def api_capture_action(me, body, m, now, token):
    cid, action = m.group(1), m.group(2)
    if action == 'answer':
        game.answer(conn, now, me, cid, body.get('yes'))
        game.settle(conn, now)
        return {'ok': True}
    if action == 'retry':
        return {'id': game.retry(conn, now, me, cid)}
    game.cancel_capture(conn, now, me, cid)
    return {'ok': True}

# in ROUTES:
    ('POST', r'/api/location', api_location),
    ('POST', r'/api/captures', api_capture),
    ('POST', r'/api/captures/([0-9a-f]{32})/(answer|retry|cancel)', api_capture_action),
```

- [ ] **Step 4: Run all tests**

Run: `python3 -m unittest -q`
Expected: `OK`

- [ ] **Step 5: Commit**

```bash
git add game.py server.py test_game.py
git commit -m "Add captures with live checks, chain scoring, and game end"
```

---

### Task 4: Admin player actions and recovery links

**Files:** Modify `game.py`, `server.py`, `test_game.py`

**Interfaces:**
- Produces:
  - `game.admin_eliminate(conn, now, me, pid, reason=None, attacker_id=None, holder_id=None, notes=None)`.
  - `game.uneliminate(conn, now, me, pid, notes=None)`.
  - `game.make_recovery(conn, me, pid) -> code`, `game.use_recovery(conn, code) -> (pid, token)`.
  - `game.remove_admin(conn, me, pid)`.
  - Replaces the `_undo_preview` stub: it returns `[{holderId, holder, count}]`, grouped by the *current* holder of each polaroid that would move back.
  - Routes: `POST /api/admin/players/<id>/(eliminate|uneliminate|recovery|remove-admin)`. Recovery returns `{code}`. `POST /api/recover {code}` → `{id, token}`.

- [ ] **Step 1: Write the failing tests**

```python
class AdminPlayerTest(unittest.TestCase):
    def setUp(self):
        self.conn = fresh()
        self.toks = {n: add_player(self.conn, n)[1] for n in ('Jason', 'Tyler', 'Ruth', 'Zoe', 'Dev', 'Kai')}
        _, self.admin_tok = game.unlock(self.conn, None, 'p', 'p', 'Aditi')

    def admin(self):
        return me_(self.conn, self.admin_tok)

    def pid(self, name):
        return me_(self.conn, self.toks[name])['id']

    def pts(self, name):
        return game.points(self.conn).get(self.pid(name), 0)

    def test_eliminate_without_holder_leaves_polaroids_unowned(self):
        capture(self.conn, self.toks['Tyler'], self.toks['Ruth'])
        game.admin_eliminate(self.conn, T0, self.admin(), self.pid('Tyler'), reason='Left the party')
        s = game.state(self.conn, T0, self.admin())
        tyler = next(p for p in s['players'] if p['name'] == 'Tyler')
        self.assertEqual((tyler['status'], tyler['reason'], tyler['holder']), ('out', 'Left the party', None))
        self.assertIn('Admin eliminated Tyler.', [f['text'] for f in s['feed']])

    def test_eliminate_with_holder_works_like_a_capture(self):
        capture(self.conn, self.toks['Tyler'], self.toks['Ruth'])
        game.admin_eliminate(self.conn, T0, self.admin(), self.pid('Tyler'), holder_id=self.pid('Jason'))
        self.assertEqual(self.pts('Jason'), 2)

    def test_uneliminate_is_a_full_undo(self):
        for v in ('Ruth', 'Zoe', 'Dev'):
            capture(self.conn, self.toks['Tyler'], self.toks[v])
        capture(self.conn, self.toks['Jason'], self.toks['Tyler'])
        self.assertEqual(self.pts('Jason'), 4)
        tyler = next(p for p in game.state(self.conn, T0, self.admin())['players'] if p['name'] == 'Tyler')
        self.assertEqual(tyler['undo'], [{'holderId': self.pid('Jason'), 'holder': 'Jason', 'count': 4}])
        game.uneliminate(self.conn, T0, self.admin(), self.pid('Tyler'))
        self.assertEqual((self.pts('Jason'), self.pts('Tyler')), (0, 3))
        self.assertEqual(me_(self.conn, self.toks['Tyler'])['status'], 'active')

    def test_uneliminate_after_game_over_reopens(self):
        for v in ('Tyler', 'Ruth', 'Zoe', 'Dev', 'Kai'):
            capture(self.conn, self.toks['Jason'], self.toks[v])
        self.assertEqual(game.phase(self.conn, T0), 'over')
        game.uneliminate(self.conn, T0, self.admin(), self.pid('Kai'))
        self.assertEqual(game.phase(self.conn, T0), 'running')

    def test_recovery_moves_identity_once(self):
        code = game.make_recovery(self.conn, self.admin(), self.pid('Tyler'))
        pid, token = game.use_recovery(self.conn, code)
        self.assertEqual(pid, self.pid_from(token))
        self.assertIsNone(me_(self.conn, self.toks['Tyler']))  # old phone is out
        with self.assertRaisesRegex(game.GameError, 'used'):
            game.use_recovery(self.conn, code)

    def pid_from(self, token):
        return me_(self.conn, token)['id']

    def test_remove_admin_and_only_admins_act(self):
        game.unlock(self.conn, self.toks['Kai'], 'p', 'p')
        game.remove_admin(self.conn, self.admin(), self.pid('Kai'))
        self.assertFalse(me_(self.conn, self.toks['Kai'])['is_admin'])
        with self.assertRaisesRegex(game.GameError, 'Admins only'):
            game.admin_eliminate(self.conn, T0, me_(self.conn, self.toks['Kai']), self.pid('Jason'))
```

- [ ] **Step 2: Run them and watch them fail**

Run: `python3 -m unittest test_game -q`
Expected: `AttributeError: module 'game' has no attribute 'admin_eliminate'`

- [ ] **Step 3: Implement.** Append to `game.py` and replace the `_undo_preview` stub.

```python
def _player(conn, pid):
    p = _person(conn, pid) if isinstance(pid, str) else None
    if not p or not p['is_player']:
        raise GameError('No such player.', 404)
    return p


def admin_eliminate(conn, now, me, pid, reason=None, attacker_id=None, holder_id=None, notes=None):
    require_admin(me)
    target = _player(conn, pid)
    if target['status'] != 'active':
        raise GameError(f"{target['name']} is already out.", 409)
    attacker = _player(conn, attacker_id)['id'] if attacker_id else None
    holder = None
    if holder_id:
        h = _player(conn, holder_id)
        if h['status'] != 'active' or h['id'] == target['id']:
            raise GameError('Polaroids can only go to a player who is still in.', 409)
        holder = h['id']
    _eliminate(conn, now, target['id'], attacker, holder, _optional_text(reason), _optional_text(notes))
    _feed(conn, now, f"Admin eliminated {target['name']}.")
    _check_end(conn, now)


def uneliminate(conn, now, me, pid, notes=None):
    require_admin(me)
    target = _player(conn, pid)
    if target['status'] != 'out':
        raise GameError(f"{target['name']} is still in.", 409)
    elim = conn.execute('SELECT * FROM eliminations WHERE victim_id=? AND undone=0 ORDER BY id DESC LIMIT 1',
                        (target['id'],)).fetchone()
    moved = json.loads(elim['moved']) if elim else [target['id']]
    conn.executemany('UPDATE people SET holder_id=? WHERE id=?', [(target['id'], m) for m in moved])
    conn.execute("UPDATE people SET status='active', captured_by=NULL, eliminated_at=NULL, elim_reason=NULL, "
                 'elim_notes=? WHERE id=?', (_optional_text(notes), target['id']))
    if elim:
        conn.execute('UPDATE eliminations SET undone=1 WHERE id=?', (elim['id'],))
    conn.execute('UPDATE game SET ended_at=NULL, winner_id=NULL')
    _feed(conn, now, f"Admin un-eliminated {target['name']}.")


def _undo_preview(conn, pid, by_id):
    elim = conn.execute('SELECT moved FROM eliminations WHERE victim_id=? AND undone=0 ORDER BY id DESC LIMIT 1',
                        (pid,)).fetchone()
    counts = {}
    for m in json.loads(elim['moved']) if elim else []:
        holder = by_id[m]['holder_id'] if m in by_id else None
        if holder and holder != pid:
            counts[holder] = counts.get(holder, 0) + 1
    return [{'holderId': h, 'holder': by_id[h]['name'], 'count': n} for h, n in counts.items()]


def make_recovery(conn, me, pid):
    require_admin(me)
    target = _player(conn, pid)
    conn.execute('DELETE FROM recovery WHERE person_id=? AND used=0', (target['id'],))
    code = secrets.token_urlsafe(9)
    conn.execute('INSERT INTO recovery (code, person_id) VALUES (?, ?)', (code, target['id']))
    return code


def use_recovery(conn, code):
    row = conn.execute('SELECT * FROM recovery WHERE code=?', (code,)).fetchone() if isinstance(code, str) else None
    if not row:
        raise GameError('That recovery link is not valid.', 404)
    if row['used']:
        raise GameError('That recovery link was already used. Ask a host for a new one.', 409)
    token = secrets.token_urlsafe(24)
    conn.execute('UPDATE people SET token_hash=? WHERE id=?', (hash_token(token), row['person_id']))
    conn.execute('UPDATE recovery SET used=1 WHERE code=?', (code,))
    return row['person_id'], token


def remove_admin(conn, me, pid):
    require_admin(me)
    target = _person(conn, pid) if isinstance(pid, str) else None
    if not target or not target['is_admin']:
        raise GameError('That person is not an admin.', 404)
    conn.execute('UPDATE people SET is_admin=0 WHERE id=?', (target['id'],))
```

Routes in `server.py`:

```python
def api_admin_player(me, body, m, now, token):
    pid, action = m.group(1), m.group(2)
    if action == 'eliminate':
        game.admin_eliminate(conn, now, me, pid, body.get('reason'), body.get('attackerId'),
                             body.get('holderId'), body.get('notes'))
    elif action == 'uneliminate':
        game.uneliminate(conn, now, me, pid, body.get('notes'))
    elif action == 'recovery':
        return {'code': game.make_recovery(conn, me, pid)}
    else:
        game.remove_admin(conn, me, pid)
    return {'ok': True}


def api_recover(me, body, m, now, token):
    pid, token = game.use_recovery(conn, body.get('code'))
    return {'id': pid, 'token': token}

# in ROUTES:
    ('POST', r'/api/admin/players/([0-9a-f]{32})/(eliminate|uneliminate|recovery|remove-admin)', api_admin_player),
    ('POST', r'/api/recover', api_recover),
```

- [ ] **Step 4: Run all tests**

Run: `python3 -m unittest -q`
Expected: `OK`

- [ ] **Step 5: Commit**

```bash
git add game.py server.py test_game.py
git commit -m "Add admin eliminate, full-undo un-eliminate, recovery links, remove admin"
```

---

### Task 5: Frontend foundation: shell, tokens, header, tabs, polling, countdown, How to play

**Files:**
- Rewrite: `public/index.html`, `public/app.js`
- Create: `public/api.js`, `public/store.js`, `public/ui.js`, `public/countdown.js`
- Modify: `public/styles.css`

**Interfaces:**
- `api.js` exports:
  - `getToken()`, `setIdentity({id, token})`, `clearIdentity()`;
  - `api(path, body?) -> Promise<json>`, which throws `ApiError {status, message}` and throws `TypeError` when offline.
- `store.js` exports:
  - `store.state` (the last `/api/state`, or null);
  - `store.online` (boolean);
  - `subscribe(fn)`, `refresh()`, `startPolling()`, `setFastPolling(bool)`.
- `ui.js` exports:
  - `$`, `h(tag, attrs, ...children)`;
  - `openSheet(id)`, `closeSheet(id)`;
  - `formatDistance(m)`, `ago(seconds)`, `plural(n, word)`, `clock(epoch)`, `initials(name)`.
- `app.js` exports `showScreen(name)` and `selectTab(name)`. Screens: `countdown | join | app | lost | recovered`. Tabs: `map | players | spotted`.

**Design frames:** A1, A2 (countdown, How to play); the header (`docs/design/AppHeader.dc.html`); the tab bar and dock (`docs/design/TabBar.dc.html`); the Components section (tokens, buttons, sheet).

- [ ] **Step 1: Add the new tokens to `styles.css`**, in both the light `:root` block and the dark block, with the exact values from the design:

```css
/* light */
  --scrim: rgba(18,34,43,.48);
  --line-wash: rgba(255,75,43,.10);
  --tile-filter: saturate(.55);
  --shadow: 0 2px 8px rgba(18,34,43,.28);
/* dark */
    --scrim: rgba(0,0,0,.62);
    --line-wash: rgba(255,106,77,.14);
    --tile-filter: invert(1) hue-rotate(180deg) brightness(.82) contrast(.9) saturate(.45);
    --shadow: 0 2px 10px rgba(0,0,0,.65);
```

Replace the old `.leaflet-tile-pane` dark filter with `.leaflet-tile-pane { filter: var(--tile-filter); }` (no media query).

- [ ] **Step 2: `public/api.js`**

```js
// The phone's identity: a public id and a secret token, kept in this browser only.
const KEY = 'assassin.identity';

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function getIdentity() {
  try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; }
}
export function getToken() { return getIdentity()?.token || null; }
export function setIdentity({ id, token }) { localStorage.setItem(KEY, JSON.stringify({ id, token })); }
export function clearIdentity() { localStorage.removeItem(KEY); }

// GET when body is undefined, POST otherwise. Network failures throw TypeError.
export async function api(path, body) {
  const headers = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(path, body === undefined
    ? { headers, cache: 'no-store' }
    : { method: 'POST', headers, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || 'Something went wrong. Try again.');
  return data;
}
```

- [ ] **Step 3: `public/store.js`**

```js
import { api, ApiError, clearIdentity, getToken } from './api.js';

const subs = new Set();
let timer = null;
let fast = false;
let failingSince = null;

export const store = { state: null, online: true };

export function subscribe(fn) { subs.add(fn); if (store.state) fn(store.state); return () => subs.delete(fn); }
function notify() { for (const fn of subs) fn(store.state); }

export async function refresh() {
  try {
    const s = await api('/api/state');
    // The server no longer knows this token (reset or recovered elsewhere).
    if (getToken() && !s.me) clearIdentity();
    store.state = s;
    store.online = true;
    failingSince = null;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    failingSince ??= Date.now();
    store.online = Date.now() - failingSince < 3000; // "Reconnecting…" after 3 s
  }
  notify();
}

function schedule() {
  clearTimeout(timer);
  if (document.visibilityState !== 'visible') return;
  timer = setTimeout(async () => { await refresh().catch(() => {}); schedule(); }, fast ? 1500 : 3000);
}

export function setFastPolling(on) { fast = on; schedule(); }
export function startPolling() {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh().finally(schedule); });
  return refresh().finally(schedule);
}
```

- [ ] **Step 4: `public/ui.js`**

```js
export const $ = (id) => document.getElementById(id);

// h('div', {class: 'x', onclick: fn}, 'text', childEl)
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c);
  return el;
}

export function openSheet(id) { $(id).hidden = false; $('scrim').hidden = false; }
export function closeSheet(id) {
  $(id).hidden = true;
  if (!document.querySelector('.sheet:not([hidden])')) $('scrim').hidden = true;
}

export function formatDistance(m) {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toFixed(1)} km`;
}
export function plural(n, word = 'point') { return `${n} ${word}${n === 1 ? '' : 's'}`; }
export function ago(seconds) {
  const min = Math.floor(seconds / 60);
  return min < 1 ? 'just now' : `${min} min ago`;
}
export function clock(epoch) {
  return new Date(epoch * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
export function initials(name) { return (name || '?').trim()[0].toUpperCase(); }
```

- [ ] **Step 5: Rewrite `public/index.html`** with these sections, all `hidden` except as routed:
  - `#countdown`: A1.
  - `#join`: the existing checklist markup, kept as is, plus `#joinReason` above the Join button, `#howtoLink`, and the keep-open line.
  - `#app`: `#adminStrip` (the "Admin mode" line); `header.app-head` (avatar `#meAvatar`, `#meName`, `#meStatus` with a dot, buttons `#helpBtn`, `#bellBtn` with `#bellDot`, `#adminMark` as the tilted polaroid SVG from AppHeader); `main` with `#tab-map`, `#tab-players`, `#tab-spotted`; `footer.dock` with `#captureBtn` / `#outCard` and `nav.tabs` (three buttons `data-tab`, the Spotted dot `#spottedDot`).
  - `#lost`: I4. `#recovered`: I3.
  - Sheets, each `.sheet` and hidden: `#howtoSheet`, `#feedSheet`, `#codeSheet`, `#toolsSheet`, `#playerSheet`. Plus `#scrim`.
  - Overlays: `#captureFlow`, `#takeover`, `#chips` (the "Reconnecting…" chip).
  - Scripts: Leaflet 1.9.4; `https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js`; `<script type="module" src="app.js">`.

  These element ids must exist because the JS reads them:
  - countdown: `cdWhen`, `cdDigits`, `cdUnit`;
  - How to play: `howtoList`;
  - header: `meAvatar`, `meName`, `meStatus`, `meDot`, `bellDot`, `helpBtn`, `bellBtn`, `adminMark`, `adminStrip`;
  - dock: `captureBtn`, `outCard`, `outText`, `spottedDot`;
  - map tab: `mapOver`;
  - lost screen: `lostHosts`;
  - overlays: `scrim`, `chips`.

  Sheet close buttons carry `data-close="<sheetId>"`.

  Copy the SVG icons verbatim from `docs/design/AppHeader.dc.html` and `docs/design/TabBar.dc.html`. Style everything in `styles.css` to match the frames: header 46 px avatar with a 3 px `--line` ring; the 21/600 name; the 14/600 status with an 8 px dot (`--bay` in, `--line` out, `--muted` host); 44 px icon buttons; a 3-column tab bar with a `--concrete` top border; the active tab in `--ink`/600, inactive in `--muted`/400; sheets with a 26 px top radius, `--card` fill, a 40×5 `--concrete` grabber, on `--scrim`.

- [ ] **Step 6: `public/countdown.js`**

```js
import { $, clock } from './ui.js';

const RULES = [
  ['Wear your polaroid', 'It shows everyone who you are. It stays yours to keep.'],
  ['Tap a shoulder', 'That\'s a capture. Submit it in the app with a photo of their "you got me" face.'],
  ['They confirm', 'Their phone asks them to confirm. Stand close together while it does.'],
  ['They’re out, you score', 'You get a point for them, plus every point they had.'],
  ['Last one standing wins', 'They end up with everyone’s points.'],
];

export function renderHowTo() {
  $('howtoList').replaceChildren(...RULES.map(([t, d], i) => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="n">${i + 1}</span><div><strong></strong><p></p></div>`;
    li.querySelector('strong').textContent = t;
    li.querySelector('p').textContent = d;
    return li;
  }));
}

let tick = null;
// Server and phone clocks differ; offset = serverNow - phoneNow at the last poll.
export function renderCountdown(state, offset) {
  const start = state.game.startAt;
  $('cdWhen').textContent = start ? `The game starts at ${clock(start)}` : 'The host hasn’t set a start time yet';
  clearInterval(tick);
  const draw = () => {
    const left = start ? Math.max(0, Math.round(start - (Date.now() / 1000 + offset))) : null;
    if (left == null) { $('cdDigits').textContent = '--:--'; return; }
    const hh = Math.floor(left / 3600), mm = Math.floor((left % 3600) / 60), ss = left % 60;
    $('cdDigits').textContent = (hh ? `${hh}:${String(mm).padStart(2, '0')}` : mm) + ':' + String(ss).padStart(2, '0');
    $('cdUnit').textContent = hh ? 'hours, minutes and seconds to go' : 'minutes and seconds to go';
  };
  draw();
  tick = setInterval(draw, 1000);
}
```

- [ ] **Step 7: Rewrite `public/app.js`**: boot, routing, header, tabs, dock, wake lock, location posting.

```js
import { api, getIdentity } from './api.js';
import { store, subscribe, startPolling, refresh } from './store.js';
import { $, openSheet, closeSheet, plural } from './ui.js';
import { renderCountdown, renderHowTo } from './countdown.js';

export const TEST_MODE = new URLSearchParams(location.search).has('test');
let offset = 0;
let tab = 'map';
const views = {};  // tab name -> render(state); filled by later modules via registerTab
export function registerTab(name, render) { views[name] = render; }

export function showScreen(name) {
  for (const s of ['countdown', 'join', 'app', 'lost', 'recovered']) $(s).hidden = s !== name;
}

export function selectTab(name) {
  tab = name;
  for (const b of document.querySelectorAll('.tabs [data-tab]')) b.setAttribute('aria-current', b.dataset.tab === name ? 'page' : 'false');
  for (const t of ['map', 'players', 'spotted']) $(`tab-${t}`).hidden = t !== name;
  if (store.state) views[name]?.(store.state);
}

export function myPlayer(s) { return s.me && s.players.find((p) => p.id === s.me.id); }

function route(s) {
  offset = s.now - Date.now() / 1000;
  const me = s.me, player = myPlayer(s);
  if (location.pathname.startsWith('/r/')) return;  // admin.js handles recovery
  if (player || (me && me.isAdmin && !me.isPlayer)) {
    showScreen('app');
    renderHeader(s, player);
    renderDock(s, player);
    views[tab]?.(s);
  } else if (s.game.phase === 'waiting') {
    showScreen('countdown');
    renderCountdown(s, offset);
  } else if (getIdentity() && !me) {
    showScreen('lost');
    $('lostHosts').textContent = s.hosts.length ? `Hosts today: ${s.hosts.join(', ')}.` : '';
  } else {
    showScreen('join');  // join.js renders the checklist state
  }
  $('chips').hidden = store.online;
}

function renderHeader(s, player) {
  $('adminStrip').hidden = !(s.me.isAdmin && !localStorage.getItem('assassin.hideAdmin'));
  $('meName').textContent = s.me.name;
  $('meAvatar').src = player ? player.selfie : '';
  $('meAvatar').hidden = !player;
  let text, dot;
  if (!player) { text = 'Host · watching'; dot = 'muted'; }
  else if (player.status === 'active') { text = `In the game · ${plural(player.points)}`; dot = 'bay'; }
  else { text = `Out · ${player.holderId === player.id ? 'You have' : (player.holder || 'Nobody') + ' has'} your polaroid`; dot = 'line'; }
  $('meStatus').textContent = text;
  $('meDot').dataset.tone = dot;
  const seen = Number(localStorage.getItem('assassin.feedSeen') || 0);
  $('bellDot').hidden = !s.feed.some((f) => f.id > seen);
}

function renderDock(s, player) {
  const active = player && player.status === 'active' && s.game.phase === 'running';
  $('captureBtn').hidden = !active;
  $('outCard').hidden = !(player && player.status === 'out' && s.game.phase !== 'over');
  if (player && player.status === 'out') {
    $('outText').textContent = `${player.holder || 'Nobody'} has your polaroid. You can still watch.`;
  }
}

/* Keep the screen awake while the game is open. */
async function keepAwake() {
  try { if ('wakeLock' in navigator && document.visibilityState === 'visible') await navigator.wakeLock.request('screen'); } catch {}
}

/* Location: send on change, at most every 5 s, and re-send every 30 s while open so it stays fresh. */
export const position = { current: null };
let lastSent = 0;
async function sendLocation(force = false) {
  const p = position.current;
  const s = store.state;
  if (!p || !s || !myPlayer(s)) return;
  if (!force && Date.now() - lastSent < 5000) return;
  lastSent = Date.now();
  try { await api('/api/location', { lat: p.lat, lng: p.lng, accuracy: p.accuracy }); } catch {}
}
export function watchLocation(onError) {
  navigator.geolocation.watchPosition(
    (pos) => {
      position.current = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy, at: Date.now() };
      document.dispatchEvent(new CustomEvent('position'));
      sendLocation();
    },
    (err) => onError?.(err),
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 },
  );
  setInterval(() => sendLocation(true), 30000);
}

document.querySelectorAll('.tabs [data-tab]').forEach((b) => b.addEventListener('click', () => selectTab(b.dataset.tab)));
$('helpBtn').addEventListener('click', () => openSheet('howtoSheet'));
for (const el of document.querySelectorAll('[data-close]')) el.addEventListener('click', () => closeSheet(el.dataset.close));
$('scrim').addEventListener('click', () => document.querySelectorAll('.sheet:not([hidden])').forEach((s) => closeSheet(s.id)));
document.addEventListener('visibilitychange', keepAwake);

renderHowTo();
keepAwake();
subscribe(route);
startPolling();
export { refresh };

// Screen modules register themselves on import.
import('./join.js'); import('./map.js'); import('./capture.js'); import('./players.js');
import('./spotted.js'); import('./feed.js'); import('./admin.js');
```

Until their tasks land, create each of `join.js`, `map.js`, `capture.js`, `players.js`, `spotted.js`, `feed.js` and `admin.js` as an empty module (`export {};`) so the dynamic imports resolve.

- [ ] **Step 8: Verify in a browser**

Run: `ADMIN_CODE=pineapple python3 server.py` and open `http://localhost:8000/`.
Expected:
- A fresh database shows the countdown with "The host hasn't set a start time yet" and `--:--`.
- No console errors.
- Light and dark themes both match A1.
- The "How to play" link opens the A2 sheet, and Got it closes it.

Then set a start time 2 minutes out:
```bash
python3 -c "import game,time;c=game.connect('game.db');c.execute('UPDATE game SET start_at=?',(time.time()+120,));c.commit()"
```
Reload. Expected: the countdown ticks every second toward 0:00, then swaps to the join screen within one poll, without a reload.

- [ ] **Step 9: Commit**

```bash
git add public
git commit -m "Add the app shell, polling, header, tabs, countdown, and How to play"
```

---

### Task 6: Join screen, revised

**Files:** Create `public/join.js` (move the checklist code from the old `app.js`); modify `public/index.html`, `public/styles.css`

**Interfaces:**
- Consumes: `api`, `setIdentity` (api.js); `refresh`, `subscribe` (store.js); `TEST_MODE`, `watchLocation`, `position` (app.js); `locate` (zone.js).
- Produces: nothing exported.

**Design frames:** B1, B2, B3, I4.

- [ ] **Step 1: Move the logic into `join.js`.** Move the checklist logic from the old `app.js` unchanged: `setStep`, `refresh` (rename it `renderSteps`), `readImage`, the selfie, name and location handlers, and `LOCATION_ERRORS`. Then change the following:
  - **Join button:** it calls `api('/api/join', { name, selfie })` and then `setIdentity(result)`, `watchLocation()`, and `await refresh()`. `route()` in app.js then shows the app.
  - **Blocking reason**, in `#joinReason` above the Join button. The button stays disabled while a reason shows:
    - `state.game.phase === 'over'`: render B3 instead of the checklist ("The game is over" with the winner's name and points; "See the winner" sets `tab='players'` and shows the app in watch mode).
    - The location step is done, `locate()` says `'outside'`, and not `TEST_MODE`: "You're outside the game area, so you can't join from here" and "You're about {d} from the edge. Head to Mission Bay, then update your location."
  - **Collapse:** once all three steps are done, collapse them to one-line rows (B2).
  - **Join errors** keep the existing `#joinError` behavior.
  - **Lost identity (I4):** "Watch the game" sets `sessionStorage['assassin.watch']='1'` and shows the app with no player. Add that case to `route()` in app.js: `if (sessionStorage.getItem('assassin.watch')) { showScreen('app'); … }`. Header text: "Watching".

```js
// Blocking reason for the Join button. Returns null when joining is allowed.
function joinBlocker(s) {
  if (s.game.phase === 'waiting') return { title: "The game hasn't started yet" };
  if (!state.position || TEST_MODE) return null;
  const { status, distanceM } = locate(state.position.lat, state.position.lng);
  if (status !== 'outside') return null;
  return {
    title: "You're outside the game area, so you can't join from here",
    detail: `You're about ${formatDistance(distanceM)} from the edge. Head to Mission Bay, then update your location.`,
  };
}
```

- [ ] **Step 2: Verify in a browser.** Start the game now:
```bash
python3 -c "import game,time;c=game.connect('game.db');c.execute('UPDATE game SET start_at=?',(time.time(),));c.commit()"
```
Then check each of these:
- At `/?test`, take a selfie, enter a name, share your location, and Join. The app shell opens with your name and "In the game · 0 points".
- Reload: you go straight back to the app, with no join screen.
- Without `?test`, away from Mission Bay: the B2 reason appears and Join stays disabled.
- Run `localStorage.setItem('assassin.identity', '{"id":"x","token":"bad"}')` and reload: the I4 screen shows.

- [ ] **Step 3: Commit**

```bash
git add public
git commit -m "Join with secret tokens, blocking reasons, and the game-over and lost-phone screens"
```

---

### Task 7: Map tab

**Files:** Create `public/map.js`; modify `public/styles.css`, `public/index.html`

**Interfaces:**
- Consumes: `registerTab`, `myPlayer`, `position`, `TEST_MODE` (app.js); `GAME_AREA`, `BUFFER_M`, `locate`, `boundsAround` (zone.js).
- Produces: `showOnMap(playerId)` (used by Players).

**Design frames:** C1–C5, I1, I2, I5.

- [ ] **Step 1: Build the map.** Move `startMap`, the mask, the buffer and `sizeBuffer` from the old `app.js` into `map.js` unchanged, then:
  - Render pins on every state update. Keep a `Map<playerId, L.Marker>` and update positions in place rather than recreating markers.
  - Pin sizes: others 36 px with a name tag. Yours is 44 px with a `--line` ring and a "You" tag, and uses the live `position.current`, not the server copy.
  - Quiet players (`now - locAt > 120`) get the class `quiet` (dashed, greyed) and the label "{name} · last seen N min ago".
  - Players with no `lat` are skipped.
  - Pins are `interactive: false`.

```js
function renderPins(s) {
  const me = myPlayer(s);
  const seen = new Set();
  for (const p of s.players) {
    if (p.status !== 'active' || p.id === me?.id || p.lat == null) continue;
    seen.add(p.id);
    const quiet = s.now - p.locAt > 120;
    const label = quiet ? `${p.name} · last seen ${Math.floor((s.now - p.locAt) / 60)} min ago` : p.name;
    const html = `<span class="pin${quiet ? ' quiet' : ''}"><img src="${p.selfie}" alt=""><b></b></span>`;
    let m = pins.get(p.id);
    if (!m) {
      m = L.marker([p.lat, p.lng], { interactive: false, keyboard: false,
        icon: L.divIcon({ className: 'pin-wrap', html, iconSize: [36, 36], iconAnchor: [18, 18] }) }).addTo(map);
      pins.set(p.id, m);
    }
    m.setLatLng([p.lat, p.lng]);
    const el = m.getElement();
    if (el) { el.querySelector('.pin').classList.toggle('quiet', quiet); el.querySelector('b').textContent = label; }
  }
  for (const [id, m] of pins) if (!seen.has(id)) { m.remove(); pins.delete(id); }
}
```

- [ ] **Step 2: Add the area chip and screen states.**
  - **Area chip** ("You're in the game area" / "Outside the game area"): a pill over the top of the map. The out-of-area banner (C2) keeps its existing copy.
  - **Location blocked** (from the `watchLocation` error callback, code 1): the I2 banner.
  - **Empty map** (no other active players): the I5 card "You're the first one in" / "Others show up here as they join."
  - **Out, or game over** (C3/C4): hide the map and show `#mapOver`:
    - Out: "You're out", with "{capturedBy || 'A host'} captured you at {clock(eliminatedAt)} and has your polaroid. You can still follow the game in Players and Spotted."
    - Over: "The game is over", with "{winner} wins with all {points} polaroids. See the final board in Players and every capture in Spotted."
    - Then the "Afterwards / Meet at the brewery / Everyone heads there when the game ends." card, with the **Open in Google Maps** button linking `https://maps.app.goo.gl/sUvEwTWFG8UjXGbt9` (`target="_blank" rel="noopener"`).
  - **Host** (C5): all pins, no "me" pin.
  - `showOnMap(id)`: `selectTab('map')`, then `map.setView([lat,lng], 18)` if that player has a location.

- [ ] **Step 3: Verify in a browser.**
  - Open a second browser profile (or a private window) at `/?test` and join as a second player. Each window shows the other's pin.
  - Stop the second window: after 2 minutes its pin shows dashed with "last seen 2 min ago".
  - Eliminate yourself to check C3:
    ```bash
    python3 -c "import game,time;c=game.connect('game.db');c.execute(\"UPDATE people SET status='out', eliminated_at=? WHERE name='A'\",(time.time(),));c.commit()"
    ```
  - The map tab now shows C3 with a working Google Maps link.

- [ ] **Step 4: Commit**

```bash
git add public
git commit -m "Map shows every active player, quiet pins, and the brewery meet-up when you're out"
```

---

### Task 8: Capture flow and victim takeover

**Files:** Create `public/capture.js`; modify `public/index.html`, `public/styles.css`

**Interfaces:**
- Consumes: `api` (api.js); `store`, `refresh`, `setFastPolling`, `subscribe` (store.js); `myPlayer`, `position`, `selectTab` (app.js); `readImage` (export it from `join.js`); `formatDistance`, `ago`, `h` (ui.js).
- Produces: nothing exported.

**Design frames:** D1–D8.

- [ ] **Step 1: Build the flow as a small state machine** in `#captureFlow` (a full-screen overlay). Each step renders from `store.state`:

```js
// step: 'pick' | 'photo' | 'waiting' | 'no' | 'final' | null
const flow = { step: null, victimId: null, victimName: '', captureId: null, queued: null };

function open() { Object.assign(flow, { step: 'pick', victimId: null, captureId: null, queued: null }); setFastPolling(true); render(); }
function close() { flow.step = null; setFastPolling(false); $('captureFlow').hidden = true; }

$('captureBtn').addEventListener('click', open);
```

  - **pick (D1):**
    - Header: "Cancel" and "Step 1 of 2", then "Who did you catch?", then a search field.
    - Rows are the active players except you, sorted by distance from `position.current` (players with no location go last). Each row: selfie, name, "Seen just now" / "Seen N min ago", and the distance.
    - Below the heading "Can't capture right now": players with `busy` ("Someone is already capturing {name}") and hosts ("You can't capture a host"). Rows are greyed and not tappable.
    - Tapping a row selects it, and the button reads "Next: snap {name}".
  - **photo (D2):**
    - "Step 2 of 2", then "Get their "you got me" face", then "Point your camera at {name} while they react. Your phone's camera opens.", then the **Open camera** button.
    - The button clicks a hidden `<input type="file" accept="image/*" capture="environment">`. On change, run `readImage(file)` and call `submit(photo)` right away.
  - **submit and offline queue:**

```js
async function submit(photo) {
  flow.step = 'waiting';
  flow.queued = { victimId: flow.victimId, photo };
  render();
  while (flow.queued && flow.step === 'waiting') {
    try {
      const { id } = await api('/api/captures', flow.queued);
      flow.captureId = id; flow.queued = null;
      await refresh();
    } catch (e) {
      if (!(e instanceof TypeError)) { flow.queued = null; flow.error = e.message; break; }  // a real rule error
      await new Promise((r) => setTimeout(r, 2000));  // offline: keep trying
    }
  }
  render();
}
```

  - **waiting (D3).** The photo thumb, "Capturing {name}…", and "{done} of {total} done". The fixed-order checklist comes from `store.state.myCapture.checklist`:
    1. While `flow.queued` is set: "Waiting for connection".
    2. `myLocation`: "Found your location" / "We can't find your location".
    3. `theirLocation`: "Found {name}'s location" / "We can't find {name}'s location".
    4. `close`: "You're close to {name}" / "You're too far from {name} ({distanceM} m). Get closer."
    5. `confirmed`: "{name} confirmed" / "Waiting for {name} to confirm…"

    Met items get a filled `--line` check and grey text; unmet items get a spinner and ink text. Below the list: "This finishes on its own the moment everything below is ticked. No need to retry." and a **Cancel** button, which posts `/api/captures/{id}/cancel` and closes the flow. If `flow.error` is set (for example "Someone is already capturing Maya"), show it in `--line` with a "Pick someone else" button that goes back to pick.
  - **Transitions** run on every state update while the flow is open. `mc` is `store.state.myCapture` and must match `flow.captureId`:
    - `mc.status === 'done'`: close the flow, `selectTab('players')`, and show the D5 banner on Players: "You got {name}. +{gain} points" / "Capture confirmed at {clock}." The banner is `#resultBanner` in `#tab-players`; it dismisses itself after 8 s or on tap.
    - `mc.status === 'denied' && mc.attempt === 1`: step 'no' (D7). "Try once more" posts `/retry` and sets `captureId` to the new id. "Cancel capture" closes the flow.
    - `mc.status === 'denied' && mc.attempt === 2`: step 'final' (D8). "Back to the map" closes the flow and selects Map.
    - `mc.status === 'cancelled'` when you didn't cancel it (because you were captured): close the flow.
- [ ] **Step 2: Victim takeover (D4).** On every state update, if `s.incoming` is set and its id isn't in `answered` (a `Set` of ids already answered on this phone), show `#takeover` on top of everything:
  - "Capture", then "{catcher} says he captured you.", then the photo with the caption "{catcher} got {me} · just now", then **Yes, he got me** and **No, he didn't**.
  - There is no close button, and the scrim doesn't close it.
  - Each answer button posts `/api/captures/{id}/answer {yes}`, adds the id to `answered`, hides the takeover and calls `refresh()`.
  - Use "they" instead of "he" (the server doesn't know pronouns): "{catcher} says they captured you." and "Yes, they got me" / "No, they didn't".
- [ ] **Step 3: Victim result (D6).** Remember the last seen `status` of my player. When it changes from `active` to `out` and `capturedBy` is set, `selectTab('players')` and show the banner "You're out. {capturedBy} caught you." / "Your {points before} points went to {capturedBy}. Keep your polaroid, and keep watching." Take the points from the previous state. If the change came from an admin (no `capturedBy`), show "You're out." / "{reason or 'A host took you out of the game.'}"

- [ ] **Step 4: Verify in two browser windows,** both at `/?test` and both joined:
  - **A** taps Capture someone, picks B, and takes any photo. A's checklist shows location and closeness ticked and "Waiting for B to confirm…".
  - **B** gets the takeover and taps Yes. Within ~2 s both land on Players: A sees "+1 point" and B sees "You're out."
  - **Retry path:** do it again with a third window, answer No twice. Check D7, then D8.
  - **Offline path:** in DevTools set A offline during step 2. The checklist shows "Waiting for connection" and finishes after going back online.
  - **Distance path:** set the victim far away (`python3 -c` with `UPDATE people SET lat=lat+0.002`). The checklist shows "too far (≈220 m)".

- [ ] **Step 5: Commit**

```bash
git add public
git commit -m "Capture flow with live checklist, offline queue, victim takeover, and retry"
```

---

### Task 9: Players tab

**Files:** Create `public/players.js`; modify `public/index.html`, `public/styles.css`

**Interfaces:**
- Consumes: `registerTab`, `myPlayer` (app.js); `showOnMap` (map.js); `openPlayerSheet(player)` from admin.js (Task 11). Until then, guard the call with `adminMode()`, which returns false.
- Produces: nothing exported.

**Design frames:** E1–E4, D5, D6.

- [ ] **Step 1: Render the grid.**
  - Top line: "{active} of {total} still in", then "Hosts: …" if there are any.
  - **"Still in"** section: active players, sorted by points (descending), then name. Each tile:
    - the selfie, with your own tile tinted `--line-wash` and ringed;
    - an ADMIN tag if `isAdmin`; the name ("You" above your name on your own tile);
    - the points as a big number with "point"/"points";
    - "Captured by: —";
    - "Polaroid with: You" on your own tile, otherwise the player's name.
  - **"Out · {n}, most recent first"** section: out players sorted by `eliminatedAt` (descending). Each tile:
    - the selfie X'd out in `--line`;
    - the name;
    - "Captured by: {capturedBy}". If there's no attacker, show `reason` instead, or "Captured by: —" if there's no reason either;
    - "Polaroid with: {holder === me ? 'You' : holder || 'Nobody'}".
  - **More than 24 players** (E3): use 4 columns, and each tile shows only photo, name and points. Tapping opens a details card (reuse `#playerSheet` in read-only mode) with the two "…by/with" lines.
  - **Game over** (E2): a winner hero at the top: the crown SVG over the photo, "{name} wins", "Last one standing. Holds all {n} polaroids.", and the point count. Below it, "Everyone else": every other tile with "Polaroid with: {winner}".
  - **Tapping a tile:** in admin mode, `openPlayerSheet(p)`. Otherwise, if the player is active and has a location, `showOnMap(p.id)`.

- [ ] **Step 2: Verify** with three `/?test` windows and two captures:
  - The counts, ordering and "Captured by / Polaroid with" values match the chain rule. Example: C captures A after A captured B, so B shows "Captured by: A, Polaroid with: C".
  - Finish the game: the winner hero appears with "Everyone else" below it.

- [ ] **Step 3: Commit**

```bash
git add public
git commit -m "Players board with captured-by, polaroid-with, out list, and the winner"
```

---

### Task 10: Spotted gallery and the feed

**Files:** Create `public/spotted.js`, `public/feed.js`; modify `public/index.html`, `public/styles.css`

**Design frames:** F1, F2, G1, G2.

- [ ] **Step 1: `spotted.js`.**
  - The header "SPOTTED:" / "CAPTURED" in display type.
  - The newest capture gets the front page: a 1:1 photo, "{catcher} got {victim}", the time, and a NEW tag if it's under 10 minutes old.
  - Older captures go in a 2-column grid, each card rotated by one of `[1.6, -1.4, -0.8, 1.2]` degrees in turn (no rotation under reduced motion).
  - Empty state: "No captures yet" / "The first capture photo lands here, on the front page."
  - **Spotted tab dot:** store the newest gallery id seen while on the Spotted tab in `localStorage['assassin.spottedSeen']`. `#spottedDot` shows when `gallery[0].id` differs and the Spotted tab isn't open.
- [ ] **Step 2: `feed.js`.**
  - The bell opens `#feedSheet`, titled "What happened", listing one row per item: the text, the time `clock(at)`, and an unread dot for `id > feedSeen`.
  - On close, set `localStorage['assassin.feedSeen'] = feed[0].id`.
  - Empty state (G2): "Nothing yet" / "The game starts at {time}. Captures and host actions show up here."
- [ ] **Step 3: Verify.**
  - After a capture, the Spotted dot appears on the other window and clears when that tab is opened.
  - The bell dot clears after closing the feed.
  - Light and dark both match F1/G1.
- [ ] **Step 4: Commit**

```bash
git add public
git commit -m "Add the SPOTTED: CAPTURED gallery and the feed sheet"
```

---

### Task 11: Admin UI and the recovery page

**Files:** Create `public/admin.js`; modify `public/index.html`, `public/styles.css`, `public/players.js` (wire `openPlayerSheet`)

**Interfaces:**
- Consumes: `api`, `setIdentity`, `getIdentity` (api.js); `refresh`, `store` (store.js); `showScreen`, `myPlayer` (app.js).
- Produces: `openPlayerSheet(player)`, `adminMode() -> boolean`.

**Design frames:** H1–H9, I3.

- [ ] **Step 1: Magic code.**
  - `#adminMark` opens `#codeSheet` (H1): a fixed dark sheet in both themes, **WHAT IS THE MAGIC CODE?**, one password field, and **Unlock**.
  - If this phone has no identity, add a "Your name" field (we need it for the "Hosts:" line).
  - POST `/api/admin/unlock {code, name}`:
    - **403 "Nope."**: shake the sheet (3 swings of 8 px over 320 ms; no shake under reduced motion) and show "Nope.". The field clears on the next keystroke.
    - **Success**: `setIdentity` if a token came back, remove `assassin.hideAdmin`, and show H3: "You're an admin" / "Tap any player to manage them. Game controls live behind the same mark." with an **Open admin tools** button.
  - Once you're an admin, `#adminMark` opens `#toolsSheet` directly.
- [ ] **Step 2: Tools (H4/H5).**
  - **Start time:** an `<input type="time">`. On change, convert to today's epoch and POST `/api/admin/start {startAt}`.
  - **Start now:** POST `{now: true}`.
  - **Admins list:** "Aditi, Sam (hosts) · Priya (playing)".
  - **Leave admin mode:** sets `localStorage['assassin.hideAdmin']='1'`; tools and the strip hide on this phone.
  - **Reset game** expands an inline confirm: "Reset the whole game?" / "Every player, capture and photo is deleted. Everyone has to join again. This can't be undone." with **Keep the game** and **Yes, reset**. "Yes, reset" is enabled for 10 s, then the panel folds back. It POSTs `/api/admin/reset`, then `refresh()`.
  - No `confirm()` dialogs anywhere.
- [ ] **Step 3: Player sheet (H6–H9).** `openPlayerSheet(p)` shows the photo, the name, and "{Admin · }{Still in|Out} · {points}". Actions:
  - **Eliminate** (active players; H7): Reason (text, placeholder "Left the party"), Captured by (select: Nobody plus the players), Polaroids go to (select: "Nobody, they leave the game" plus the *active* players), Notes ("Only admins see this"). Nothing is required. The **Eliminate {name}** button POSTs `/eliminate {reason, attackerId, holderId, notes}`.
  - **Un-eliminate** (out players; H8): "Out · Captured by {x} at {time}", then the box "This will undo", built from `p.undo`:
    - "{name} gets back {total-1} polaroids from {holder}" (when one holder holds them all; otherwise "from {a} and {b}");
    - one line per holder: "{holder} goes from {points} to {points - count} points";
    - "{name} is back in the game".

    Then Notes and the **Un-eliminate {name}** button.
  - **Recovery link** (H9):
    - POST `/recovery` → `{code}`. The link is `${location.origin}/r/${code}`.
    - Show the QR code with `new QRCode(el, { text: link, width: 180, height: 180 })`, the link text, and a **Copy** button (`navigator.clipboard.writeText`).
    - "{name} scans or opens it on the new phone. The old phone stops working as {name}."
    - **Make a new link** calls POST again.
  - **Remove admin:** only on *another* admin.

  Every action refreshes the state and closes the sheet. Errors show inline in `--line`.
- [ ] **Step 4: Recovery page (I3).** On boot, if `location.pathname` starts with `/r/`:
  - POST `/api/recover {code}`.
  - **Success:** `setIdentity`, then show the I3 screen: "Welcome back, {name}" / "This phone is now you in the game. You still have {points} points." **Back to the game** replaces the URL with `/` (`history.replaceState`) and routes.
  - **Error:** show the message with a link to `/`.
- [ ] **Step 5: Verify.**
  - The wrong code shakes; the right code unlocks.
  - Start now works from the countdown.
  - Eliminate with and without a holder updates points as expected.
  - Un-eliminate shows the right undo summary and restores the points.
  - A recovery link opened in another browser takes over the identity, and the old window lands on I4.
  - Reset clears everything except admins.
- [ ] **Step 6: Commit**

```bash
git add public
git commit -m "Add admin tools, the player sheet, and recovery links"
```

---

### Task 12: Deploy v1

**Files:** Modify `deploy/birthday-game.service`, `deploy/deploy.sh`, `deploy/setup.sh`, `README.md`, `.gitignore`

- [ ] **Step 1: Point the service at a private env file.** In `deploy/birthday-game.service`, add this under `[Service]`, after the `Environment=` lines:

```ini
# ADMIN_CODE lives only on the server: sudo nano /etc/birthday-game.env
EnvironmentFile=-/etc/birthday-game.env
```

- [ ] **Step 2: Create the env file in `deploy/setup.sh`** if it's missing, by adding this before `systemctl daemon-reload`:

```bash
if [ ! -f /etc/birthday-game.env ]; then
  read -rp "Pick the admin magic code (a word): " CODE
  echo "ADMIN_CODE=$CODE" | sudo tee /etc/birthday-game.env >/dev/null
  sudo chmod 600 /etc/birthday-game.env
fi
```

- [ ] **Step 3: Run all tests in `deploy/deploy.sh`.** Replace both `python3 test_server.py` calls with `python3 -m unittest -q`.

- [ ] **Step 4: Update `.gitignore` and the README.**
  - Add `game.db`, `game.db-journal` and `deploy/.host` to `.gitignore`.
  - In the README, describe the new files (`game.py`, the `public/*.js` modules), `ADMIN_CODE`, how to run locally (`ADMIN_CODE=word python3 server.py`), and that tests run with `python3 -m unittest -q`.

- [ ] **Step 5: Run everything once more**

Run: `python3 -m unittest -q`
Expected: `OK`

- [ ] **Step 6: Merge and deploy.** Commit, merge `v1-game` into `main`, and run `./deploy/deploy.sh`. On the server, create `/etc/birthday-game.env` with the code once (`sudo tee`), and restart the game: `sudo systemctl restart birthday-game`. The old `players.json` stays in `/var/lib/birthday-game/` unused.

- [ ] **Step 7: Live check on a phone**
  - Open the live link: the countdown shows.
  - Enter the magic code with the name "Aditi": the H3 screen appears.
  - In admin tools, tap Start now.
  - Join at `/?test` from a second phone and check the full capture flow between the two phones.
  - Reset the game afterwards.

---

## Self-review

**Spec coverage:**

| Spec section | Task |
|---|---|
| §1 countdown and start time | Tasks 2 and 5 (start now and reset: 2 and 11) |
| §2 join | Tasks 1 and 6: gating, inside check, tokens, lost-identity screen, game over |
| §3 map | Task 7: header (5), tabs (5), quiet pins, out/over plus brewery, banner, chip, reconnecting (5), location blocked |
| §4 capture | Task 3 (rules) and Task 8 (UI), including the offline queue, retry once, and clashes |
| §5 scoring | Task 3: 0 points to start, victim + 1, chain |
| §6 admin | Task 2 (unlock, hosts, start, reset); Task 4 (eliminate, un-eliminate, recovery, remove admin); Task 11 (UI) |
| §7 end | Task 3: winner, unowned polaroids to winner; Task 4: reopen; Task 9: crown |
| §8 feed | Tasks 1, 3 and 4 (events); Task 10 (sheet, dots) |
| §9 pages | Tasks 5–11 |
| Meet-up link | Task 7 |

**Known simplification:** the inside-the-area check for joining runs in the browser only (`zone.js`), so `?test` can join from anywhere. That's acceptable for a party, and it keeps the outline in one place.
