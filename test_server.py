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

    def test_admin_needs_the_code(self):
        self.assertEqual(self.call('POST', '/api/admin/unlock', {'code': 'nope', 'name': 'A'})[0], 403)
        self.assertEqual(self.call('POST', '/api/admin/start', {'now': True})[0], 403)
        code, j = self.call('POST', '/api/admin/unlock', {'code': 'Pineapple', 'name': 'Host'})
        self.assertEqual(code, 200)
        self.assertEqual(self.call('POST', '/api/admin/start', {'now': True}, token=j['token'])[0], 200)


if __name__ == '__main__':
    unittest.main()
