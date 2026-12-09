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
  ended_at REAL, winner_id TEXT,
  end_moved TEXT);                  -- JSON ids given to the winner at game end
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
    if 'end_moved' not in [c[1] for c in conn.execute('PRAGMA table_info(game)')]:
        conn.execute('ALTER TABLE game ADD COLUMN end_moved TEXT')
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
    if phase(conn, now) != 'running':
        return
    for cap in conn.execute("SELECT * FROM captures WHERE status='pending' AND confirmed=1 ORDER BY created_at").fetchall():
        if checklist(conn, now, cap)['ready']:
            _apply_capture(conn, now, cap)
    _check_end(conn, now)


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
    if phase(conn, now) == 'running' and not start_now:
        raise GameError('The game has already started.', 409)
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


def _number(v):
    try:
        f = float(v)
    except (TypeError, ValueError, OverflowError):
        raise GameError('Bad location.')
    if not isinstance(v, (int, float)) or isinstance(v, bool) or not math.isfinite(f):
        raise GameError('Bad location.')
    return f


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
    unowned = [r['id'] for r in conn.execute('SELECT id FROM people WHERE is_player=1 AND holder_id IS NULL')]
    conn.executemany('UPDATE people SET holder_id=? WHERE id=?', [(winner['id'], u) for u in unowned])
    conn.execute('UPDATE game SET ended_at=?, winner_id=?, end_moved=?', (now, winner['id'], json.dumps(unowned)))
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


def _still_moved(conn, target_id, moved):
    # A later un-elimination may already have put some of these players back in the game.
    return [m for m in moved if m == target_id or (_person(conn, m) or {'status': None})['status'] == 'out']


def _reopen(conn):
    g = _game(conn)
    if g['ended_at'] is None:
        return
    for u in json.loads(g['end_moved'] or '[]'):
        conn.execute('UPDATE people SET holder_id=NULL WHERE id=? AND holder_id=?', (u, g['winner_id']))
    conn.execute('UPDATE game SET ended_at=NULL, winner_id=NULL, end_moved=NULL')


def uneliminate(conn, now, me, pid, notes=None):
    require_admin(me)
    target = _player(conn, pid)
    if target['status'] != 'out':
        raise GameError(f"{target['name']} is still in.", 409)
    elim = conn.execute('SELECT * FROM eliminations WHERE victim_id=? AND undone=0 ORDER BY id DESC LIMIT 1',
                        (target['id'],)).fetchone()
    moved = _still_moved(conn, target['id'], json.loads(elim['moved']) if elim else [target['id']])
    _reopen(conn)
    conn.executemany('UPDATE people SET holder_id=? WHERE id=?', [(target['id'], m) for m in moved])
    conn.execute("UPDATE people SET status='active', captured_by=NULL, eliminated_at=NULL, elim_reason=NULL, "
                 'elim_notes=? WHERE id=?', (_optional_text(notes), target['id']))
    if elim:
        conn.execute('UPDATE eliminations SET undone=1 WHERE id=?', (elim['id'],))
    _feed(conn, now, f"Admin un-eliminated {target['name']}.")


def _undo_preview(conn, pid, by_id):
    elim = conn.execute('SELECT moved FROM eliminations WHERE victim_id=? AND undone=0 ORDER BY id DESC LIMIT 1',
                        (pid,)).fetchone()
    counts = {}
    for m in _still_moved(conn, pid, json.loads(elim['moved'])) if elim else []:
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
