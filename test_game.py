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

    def test_uneliminate_out_of_order_keeps_points_right(self):
        capture(self.conn, self.toks['Tyler'], self.toks['Ruth'])
        capture(self.conn, self.toks['Jason'], self.toks['Tyler'])
        game.uneliminate(self.conn, T0, self.admin(), self.pid('Ruth'))
        game.uneliminate(self.conn, T0, self.admin(), self.pid('Tyler'))
        self.assertEqual((self.pts('Jason'), self.pts('Tyler'), self.pts('Ruth')), (0, 0, 0))
        self.assertEqual(me_(self.conn, self.toks['Ruth'])['holder_id'], self.pid('Ruth'))
        capture(self.conn, self.toks['Zoe'], self.toks['Ruth'])
        self.assertEqual(self.pts('Zoe'), 1)

    def test_reopening_returns_unowned_polaroids(self):
        game.admin_eliminate(self.conn, T0, self.admin(), self.pid('Kai'))
        for v in ('Tyler', 'Ruth', 'Zoe', 'Dev'):
            capture(self.conn, self.toks['Jason'], self.toks[v])
        self.assertEqual(self.pts('Jason'), 5)  # 4 captures + Kai's unowned polaroid at game end
        game.uneliminate(self.conn, T0, self.admin(), self.pid('Dev'))
        self.assertEqual(self.pts('Jason'), 3)
        self.assertIsNone(me_(self.conn, self.toks['Kai'])['holder_id'])

    def test_start_time_locked_once_running(self):
        with self.assertRaisesRegex(game.GameError, 'already started'):
            game.set_start(self.conn, T0, self.admin(), start_at=T0 + 600)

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


if __name__ == '__main__':
    unittest.main()
