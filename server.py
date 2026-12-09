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
import traceback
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


failed_unlocks = {}  # ip -> (count, locked_until); guarded by lock


def api_unlock(me, body, m, now, token, ip=None):
    count, until = failed_unlocks.get(ip, (0, 0))
    if now < until:
        raise game.GameError('Too many tries. Wait a minute.', 429)
    try:
        pid, token = game.unlock(conn, token, body.get('code'), ADMIN_CODE, body.get('name'))
    except game.GameError:
        count += 1
        failed_unlocks[ip] = (count, now + 60 if count % 5 == 0 else 0)
        raise
    failed_unlocks.pop(ip, None)
    pid, token = pid, token = game.unlock(conn, token, body.get('code'), ADMIN_CODE, body.get('name'))
    return {'id': pid, 'token': token}


def api_start(me, body, m, now, token):
    game.set_start(conn, now, me, start_at=body.get('startAt'), start_now=bool(body.get('now')))
    return {'ok': True}


def api_reset(me, body, m, now, token):
    game.reset(conn, me)
    return {'ok': True}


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


ROUTES = [
    ('GET', r'/api/state', api_state),
    ('POST', r'/api/join', api_join),
    ('POST', r'/api/admin/unlock', api_unlock),
    ('POST', r'/api/admin/start', api_start),
    ('POST', r'/api/admin/reset', api_reset),
    ('POST', r'/api/location', api_location),
    ('POST', r'/api/captures', api_capture),
    ('POST', r'/api/captures/([0-9a-f]{32})/(answer|retry|cancel)', api_capture_action),
    ('POST', r'/api/admin/players/([0-9a-f]{32})/(eliminate|uneliminate|recovery|remove-admin)', api_admin_player),
    ('POST', r'/api/recover', api_recover),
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
            try:
                size = max(0, int(self.headers.get('Content-Length') or 0))
            except ValueError:
                return self.send_json(400, {'error': 'Bad request.'})
            if size > MAX_BODY:
                return self.send_json(413, {'error': 'That photo is too large.'})
            try:
                body = json.loads(self.rfile.read(size) or b'{}')
            except ValueError:  # bad JSON or bad UTF-8
                return self.send_json(400, {'error': 'Bad request.'})
            if not isinstance(body, dict):
                return self.send_json(400, {'error': 'Bad request.'})
        auth = self.headers.get('Authorization', '')
        token = auth[7:] if auth.startswith('Bearer ') else None
        with lock:
            try:
                me = game.person_for(conn, token)
                # Behind Caddy every request comes from 127.0.0.1; Caddy puts the real IP last in X-Forwarded-For.
                ip = (self.headers.get('X-Forwarded-For') or self.client_address[0]).split(',')[-1].strip()
                kwargs = {'ip': ip} if fn is api_unlock else {}
                result = fn(me, body, m, time.time(), token, **kwargs)
                conn.commit()
            except game.GameError as e:
                conn.rollback()
                return self.send_json(e.status, {'error': str(e)})
            except Exception:
                conn.rollback()
                self.log_error('Unexpected error on %s %s', method, path)
                traceback.print_exc()
                return self.send_json(500, {'error': 'Something went wrong. Try again.'})
        self.send_json(200, result)


if __name__ == '__main__':
    port = int(sys.argv[1] if len(sys.argv) > 1 else os.environ.get('PORT', 8000))
    open_db()
    print(f'Serving on http://localhost:{port}', flush=True)
    # Stays on 127.0.0.1 even when hosted: Caddy forwards public traffic here.
    ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()
