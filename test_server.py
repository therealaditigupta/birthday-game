"""Run: python3 test_server.py"""
import json
import tempfile
import threading
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

import server

SELFIE = 'data:image/jpeg;base64,AAAA'


def call(base, method, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(base + '/api/players', data=data, method=method,
                                 headers={'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


with tempfile.TemporaryDirectory() as d:
    server.DB = Path(d) / 'players.json'
    httpd = ThreadingHTTPServer(('127.0.0.1', 0), server.Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    base = f'http://127.0.0.1:{httpd.server_port}'

    code, me = call(base, 'POST', {'name': ' Aditi ', 'selfie': SELFIE})
    assert code == 200 and me['name'] == 'Aditi' and me['id'], me

    code, again = call(base, 'POST', {'id': me['id'], 'name': 'Adi', 'selfie': SELFIE})
    assert code == 200 and again['id'] == me['id'] and again['name'] == 'Adi'

    code, other = call(base, 'POST', {'id': 'made-up', 'name': 'Sam', 'selfie': SELFIE})
    assert code == 200 and other['id'] != 'made-up'

    assert call(base, 'POST', {'name': '', 'selfie': SELFIE})[0] == 400
    assert call(base, 'POST', {'name': 'X', 'selfie': 'javascript:1'})[0] == 400
    assert call(base, 'POST', ['not', 'a', 'dict'])[0] == 400

    code, players = call(base, 'GET')
    assert code == 200 and sorted(p['name'] for p in players) == ['Adi', 'Sam'], players

    def status(path):
        try:
            with urllib.request.urlopen(base + path) as r:
                return r.status
        except urllib.error.HTTPError as e:
            return e.code

    # The page is public; player data and code are not.
    assert status('/') == 200 and status('/app.js') == 200
    for private in ['/players.json', '/server.py', '/.git/config', '/../server.py']:
        assert status(private) == 404, private
    httpd.shutdown()

print('ok')
