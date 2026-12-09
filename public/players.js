// E1-E4: the Players board.
import { store } from './store.js';
import { $, h, icon, plural } from './ui.js';
import { adminMode, myPlayer, registerTab } from './core.js';
import { showOnMap } from './map.js';
import { openPlayerSheet } from './admin.js';

const DENSE_OVER = 24;

function holderText(p, me) {
  if (!p.holderId) return 'Nobody';
  return me && p.holderId === me.id ? 'You' : p.holder;
}

function capturedText(p) {
  if (p.status === 'active') return 'Captured by: —';
  if (p.capturedBy) return `Captured by: ${p.capturedBy}`;
  return p.reason || 'Captured by: —';
}

function photo(p, me) {
  const out = p.status === 'out';
  return h('div', { class: `tile-photo${out ? ' out' : ''}` },
    h('img', { src: p.selfie, alt: '', loading: 'lazy' }),
    out ? h('span', { class: 'x' }, icon('i-x', '80%', '80%')) : null,
    me && p.id === me.id ? h('span', { class: 'tag you' }, 'You') : p.isAdmin ? h('span', { class: 'tag admin' }, 'ADMIN') : null);
}

function tile(p, me, dense) {
  const mine = me && p.id === me.id;
  const active = p.status === 'active';
  const el = h('button', { class: `tile${mine ? ' mine' : ''}${active ? '' : ' is-out'}`, type: 'button', onclick: () => tap(p) },
    photo(p, me),
    h('div', { class: 'tile-name' }, h('span', {}, p.name), active ? h('b', {}, String(p.points)) : null));
  if (dense) return el;
  if (active) el.append(h('div', { class: 'tile-unit' }, h('span', { class: 'dot bay' }), p.points === 1 ? 'point' : 'points'));
  el.append(
    h('div', { class: 'tile-by' }, capturedText(p)),
    h('div', { class: 'tile-with' }, `Polaroid with: ${holderText(p, me)}`));
  return el;
}

function tap(p) {
  if (adminMode()) return openPlayerSheet(p);
  if (store.state.players.length > DENSE_OVER) return openPlayerSheet(p, { readOnly: true });
  if (p.status === 'active' && p.lat != null) showOnMap(p.id);
}

function render(s) {
  const me = myPlayer(s);
  const body = $('playersBody');
  const active = s.players.filter((p) => p.status === 'active')
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
  const out = s.players.filter((p) => p.status === 'out')
    .sort((a, b) => (b.eliminatedAt || 0) - (a.eliminatedAt || 0));
  const dense = s.players.length > DENSE_OVER;
  const grid = (list) => h('div', { class: `tiles${dense ? ' dense' : ''}` }, list.map((p) => tile(p, me, dense)));

  if (s.game.phase === 'over') {
    const w = s.players.find((p) => p.id === s.game.winnerId);
    const others = s.players.filter((p) => p.id !== w?.id);
    body.replaceChildren(...[
      w ? h('div', { class: 'winner' },
        h('div', { class: 'winner-face' }, h('span', { class: 'crown' }, icon('i-crown', 44, 33)), h('img', { src: w.selfie, alt: '' })),
        h('div', {},
          h('h2', {}, me && w.id === me.id ? 'You win' : `${w.name} wins`),
          h('p', { class: 'hint' }, `Last one standing. Holds all ${plural(w.points + 1, 'polaroid')}.`),
          h('div', { class: 'winner-pts' }, String(w.points)))) : null,
      h('div', { class: 'eyebrow' }, 'Everyone else'),
      grid(others)].filter(Boolean));
    return;
  }

  const hosts = s.hosts.length ? h('span', { class: 'hint' }, `Hosts: ${s.hosts.join(', ')}`) : null;
  body.replaceChildren(...[
    h('div', { class: 'players-head' }, h('h2', {}, `${active.length} of ${s.players.length} still in`), hosts),
    s.players.length ? null : h('p', { class: 'hint pad' }, 'Nobody has joined yet.'),
    active.length ? grid(active) : null,
    out.length ? h('div', { class: 'eyebrow' }, `Out · ${out.length}, most recent first`) : null,
    out.length ? grid(out) : null,
    active.length === 2 && out.length === 0 ? h('p', { class: 'hint pad' }, 'First capture wins the game. More players can join until then.') : null,
  ].filter(Boolean));
}

registerTab('players', render);
