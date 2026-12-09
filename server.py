#!/usr/bin/env python3
"""Serves the game and saves every registered player to players.json.

Run: python3 server.py [port]   (default: $PORT, else 8000)

Only files in public/ are served, so players.json and the code stay private.
Set DATA_DIR to keep players.json somewhere else (the server uses
/var/lib/birthday-game).

API:
  GET  /api/players  -> list of players
  POST /api/players  {id?, name, selfie} -> the saved player. A known id updates
                      that player; no id (or an unknown one) registers a new player.
"""
import json
import os
import sys
import threading
import time
import uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / 'public'
DB = Path(os.environ.get('DATA_DIR') or ROOT) / 'players.json'
MAX_BODY = 1_000_000  # a 640 px JPEG selfie is about 50-150 KB
lock = threading.Lock()


# ponytail: one JSON file rewritten on each save. Fine for a party of players;
# move to SQLite if writes get frequent (live positions, kills).
def load():
    try:
        return json.loads(DB.read_text())
    except FileNotFoundError:
        return {}


def save(players):
    tmp = DB.with_suffix('.tmp')
    tmp.write_text(json.dumps(players))
    os.replace(tmp, DB)  # atomic swap, so a crash mid-write can't wipe the file


def validate(body):
    if not isinstance(body, dict):
        raise ValueError('Bad request.')
    name = body.get('name')
    selfie = body.get('selfie')
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 40:
        raise ValueError('Name must be 1 to 40 characters.')
    if not isinstance(selfie, str) or not selfie.startswith('data:image/jpeg;base64,'):
        raise ValueError('Selfie must be a JPEG photo.')
    pid = body.get('id') if isinstance(body.get('id'), str) else None
    return pid, name.strip(), selfie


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
        if self.path.split('?')[0] == '/api/players':
            with lock:
                players = load()
            return self.send_json(200, list(players.values()))
        return super().do_GET()

    def do_POST(self):
        if self.path.split('?')[0] != '/api/players':
            return self.send_json(404, {'error': 'Not found.'})
        size = int(self.headers.get('Content-Length') or 0)
        if size > MAX_BODY:
            return self.send_json(413, {'error': 'That selfie is too large.'})
        try:
            pid, name, selfie = validate(json.loads(self.rfile.read(size) or b'null'))
        except ValueError as e:  # includes bad JSON
            msg = str(e) if not isinstance(e, json.JSONDecodeError) else 'Bad request.'
            return self.send_json(400, {'error': msg})

        # ponytail: anyone who knows a player's id can edit that player. Fine on a
        # private tailnet; add a per-player secret before hosting publicly.
        with lock:
            players = load()
            if pid not in players:
                pid = uuid.uuid4().hex
                players[pid] = {'id': pid, 'joinedAt': int(time.time())}
            players[pid].update(name=name, selfie=selfie)
            save(players)
            player = players[pid]
        self.send_json(200, player)


if __name__ == '__main__':
    port = int(sys.argv[1] if len(sys.argv) > 1 else os.environ.get('PORT', 8000))
    # Stays on 127.0.0.1 even when hosted: Caddy receives the public HTTPS
    # traffic and forwards it here.
    print(f'Serving on http://localhost:{port}', flush=True)
    ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()
