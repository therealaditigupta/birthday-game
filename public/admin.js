// H1-H9 and I3: magic code, admin tools, the player sheet, and recovery links.
import { api, getIdentity, setIdentity } from './api.js';
import { refresh, store, subscribe } from './store.js';
import { $, h, clock, closeSheet, openSheet, plural, reducedMotion } from './ui.js';
import { adminMode, myPlayer, showScreen } from './core.js';

const HIDE_KEY = 'assassin.hideAdmin';

/* ---------- magic code (H1-H3) ---------- */

function openCode() {
  if (adminMode()) return openTools();
  $('codeForm').hidden = false;
  $('codeOk').hidden = true;
  $('codeNope').hidden = true;
  $('codeInput').value = '';
  $('codeNameWrap').hidden = Boolean(getIdentity());
  openSheet('codeSheet');
  setTimeout(() => $('codeInput').focus(), 50);
}
for (const b of document.querySelectorAll('.admin-mark')) b.addEventListener('click', openCode);

$('codeInput').addEventListener('input', () => { $('codeNope').hidden = true; });
$('codeForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = { code: $('codeInput').value };
  if (!getIdentity()) body.name = $('codeName').value;
  try {
    const res = await api('/api/admin/unlock', body);
    if (res.token) setIdentity(res);
    localStorage.removeItem(HIDE_KEY);
    $('codeForm').hidden = true;
    $('codeOk').hidden = false;
    await refresh().catch(() => {});
  } catch (err) {
    $('codeNope').textContent = err.status === 403 ? 'Nope.' : (err.message || 'Couldn’t reach the game server.');
    $('codeNope').hidden = false;
    $('codeInput').value = '';
    if (!reducedMotion()) {
      $('codeSheet').animate(
        [{ transform: 'translateX(0)' }, { transform: 'translateX(-8px)' }, { transform: 'translateX(8px)' },
          { transform: 'translateX(-8px)' }, { transform: 'translateX(8px)' }, { transform: 'translateX(0)' }],
        { duration: 320 });
    }
  }
});
$('openTools').addEventListener('click', () => { closeSheet('codeSheet'); openTools(); });

/* ---------- tools (H4/H5) ---------- */

function toLocalTime(epoch) {
  const d = new Date(epoch * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function renderTools(s) {
  if (s.game.startAt && document.activeElement !== $('startTime')) $('startTime').value = toLocalTime(s.game.startAt);
  const hosts = s.hosts.length ? `${s.hosts.join(', ')} (hosts)` : '';
  const playing = s.players.filter((p) => p.isAdmin).map((p) => p.name);
  $('adminList').textContent = [hosts, playing.length ? `${playing.join(', ')} (playing)` : ''].filter(Boolean).join(' · ');
  $('startNow').disabled = s.game.phase !== 'waiting';
  $('startNow').textContent = s.game.phase === 'waiting' ? 'Start now' : s.game.phase === 'running' ? 'The game is on' : 'The game is over';
}

function openTools() {
  if (store.state) renderTools(store.state);
  $('resetConfirm').hidden = true;
  $('resetBtn').hidden = false;
  $('toolsError').hidden = true;
  openSheet('toolsSheet');
}

async function toolAction(path, body = {}) {
  $('toolsError').hidden = true;
  try {
    await api(path, body);
    await refresh().catch(() => {});
    return true;
  } catch (err) {
    $('toolsError').textContent = err.message || 'Couldn’t reach the game server.';
    $('toolsError').hidden = false;
    return false;
  }
}

$('startTime').addEventListener('change', () => {
  const [hh, mm] = $('startTime').value.split(':').map(Number);
  if (Number.isNaN(hh)) return;
  const d = new Date();
  d.setHours(hh, mm, 0, 0);
  toolAction('/api/admin/start', { startAt: d.getTime() / 1000 });
});
$('startNow').addEventListener('click', () => toolAction('/api/admin/start', { now: true }));
$('leaveAdmin').addEventListener('click', () => {
  localStorage.setItem(HIDE_KEY, '1');
  closeSheet('toolsSheet');
  refresh();
});

let resetTimer = null;
function foldReset() {
  clearTimeout(resetTimer);
  $('resetConfirm').hidden = true;
  $('resetBtn').hidden = false;
}
$('resetBtn').addEventListener('click', () => {
  $('resetBtn').hidden = true;
  $('resetConfirm').hidden = false;
  $('resetYes').disabled = false;
  clearTimeout(resetTimer);
  resetTimer = setTimeout(foldReset, 10000); // "Yes, reset" only stays live for 10 s
});
$('resetKeep').addEventListener('click', foldReset);
$('resetYes').addEventListener('click', async () => {
  $('resetYes').disabled = true;
  if (await toolAction('/api/admin/reset')) { foldReset(); closeSheet('toolsSheet'); }
});

/* ---------- player sheet (H6-H9) ---------- */

let sheetPlayer = null;

function field(label, input) { return h('label', { class: 'field' }, h('span', {}, label), input); }

function select(options, none) {
  return h('select', {}, h('option', { value: '' }, none), options.map((p) => h('option', { value: p.id }, p.name)));
}

function errorOut(err) {
  $('psError').textContent = err.message || 'Couldn’t reach the game server.';
  $('psError').hidden = false;
}

async function playerAction(action, body = {}) {
  $('psError').hidden = true;
  try {
    const res = await api(`/api/admin/players/${sheetPlayer.id}/${action}`, body);
    await refresh().catch(() => {});
    return res;
  } catch (err) {
    errorOut(err);
    return null;
  }
}

function actionRow(title, text, onclick) {
  return h('button', { class: 'action-row', type: 'button', onclick }, h('strong', {}, title), h('span', { class: 'hint' }, text));
}

function menu(p, s) {
  const me = s.me;
  const rows = [];
  if (p.status === 'active') rows.push(actionRow('Eliminate', `Take ${p.name} out of the game.`, () => showEliminate(p, s)));
  else rows.push(actionRow('Un-eliminate', `Put ${p.name} back in the game.`, () => showUneliminate(p, s)));
  rows.push(actionRow('Recovery link', `Put ${p.name} back on a new phone.`, () => showRecovery(p)));
  if (p.isAdmin && p.id !== me.id) {
    rows.push(actionRow('Remove admin', `${p.name} keeps playing as a normal player.`, async () => {
      if (await playerAction('remove-admin')) closeSheet('playerSheet');
    }));
  }
  return rows;
}

function showEliminate(p, s) {
  const others = s.players.filter((x) => x.id !== p.id);
  const reason = h('input', { type: 'text', maxlength: 200, placeholder: 'Left the party' });
  const by = select(others, 'Nobody');
  const to = select(others.filter((x) => x.status === 'active'), 'Nobody, they leave the game');
  const notes = h('input', { type: 'text', maxlength: 200, placeholder: 'Only admins see this' });
  $('psMeta').textContent = `Still in · ${plural(p.points)}. Everything below is optional.`;
  $('psName').textContent = `Eliminate ${p.name}`;
  $('psBody').replaceChildren(
    field('Reason', reason), field('Captured by', by), field('Polaroids go to', to), field('Notes', notes),
    h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      const ok = await playerAction('eliminate', {
        reason: reason.value || null, attackerId: by.value || null, holderId: to.value || null, notes: notes.value || null });
      if (ok) closeSheet('playerSheet');
    } }, `Eliminate ${p.name}`));
}

function showUneliminate(p, s) {
  const undo = p.undo || [];
  // The count includes their own polaroid when someone else holds it; that one isn't "getting back".
  const ownHeld = p.holderId && p.holderId !== p.id ? 1 : 0;
  const back = undo.reduce((n, u) => n + u.count, 0) - ownHeld;
  const from = undo.map((u) => u.holder);
  const fromText = from.length > 1 ? `${from.slice(0, -1).join(', ')} and ${from.at(-1)}` : from[0];
  const lines = [];
  if (back > 0 && fromText) lines.push(`${p.name} gets back ${plural(back, 'polaroid')} from ${fromText}`);
  for (const u of undo) {
    const holder = s.players.find((x) => x.id === u.holderId);
    if (holder) lines.push(`${u.holder} goes from ${holder.points} to ${plural(holder.points - u.count)}`);
  }
  lines.push(`${p.name} is back in the game`);
  const notes = h('input', { type: 'text', maxlength: 200, placeholder: 'Optional' });
  $('psName').textContent = `Un-eliminate ${p.name}`;
  $('psMeta').textContent = `Out · ${p.capturedBy ? `Captured by ${p.capturedBy}` : p.reason || 'Eliminated by a host'}${p.eliminatedAt ? ` at ${clock(p.eliminatedAt)}` : ''}`;
  $('psBody').replaceChildren(
    h('div', { class: 'undo-box' }, h('div', { class: 'eyebrow' }, 'This will undo'), h('ul', {}, lines.map((l) => h('li', {}, l)))),
    field('Notes', notes),
    h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      if (await playerAction('uneliminate', { notes: notes.value || null })) closeSheet('playerSheet');
    } }, `Un-eliminate ${p.name}`));
}

async function showRecovery(p) {
  $('psName').textContent = 'Recovery link';
  $('psMeta').textContent = `For ${p.name}. Works once.`;
  $('psBody').replaceChildren(h('p', { class: 'hint' }, 'Making a link…'));
  const res = await playerAction('recovery');
  if (!res) return;
  const link = `${location.origin}/r/${res.code}`;
  const qr = h('div', { class: 'qr' });
  const copy = h('button', { class: 'btn secondary', type: 'button', onclick: async () => {
    try { await navigator.clipboard.writeText(link); copy.textContent = 'Copied'; } catch { copy.textContent = 'Copy failed'; }
  } }, 'Copy');
  $('psBody').replaceChildren(
    qr,
    h('div', { class: 'link-row' }, h('code', {}, link), copy),
    h('p', { class: 'hint' }, `${p.name} scans or opens it on the new phone. The old phone stops working as ${p.name}.`),
    h('button', { class: 'btn secondary', type: 'button', onclick: () => showRecovery(p) }, 'Make a new link'));
  if (window.QRCode) new window.QRCode(qr, { text: link, width: 180, height: 180 });
}

// Admin mode: the full action menu. readOnly: the details card for dense boards.
export function openPlayerSheet(p, { readOnly = false } = {}) {
  const s = store.state;
  sheetPlayer = p;
  $('psError').hidden = true;
  $('psFace').src = p.selfie;
  $('psName').textContent = p.name;
  const status = p.status === 'active' ? `Still in · ${plural(p.points)}` : 'Out';
  $('psMeta').textContent = `${p.isAdmin ? 'Admin · ' : ''}${status}`;
  if (readOnly) {
    const me = myPlayer(s);
    $('psBody').replaceChildren(
      h('p', {}, p.status === 'active' ? 'Captured by: —' : p.capturedBy ? `Captured by: ${p.capturedBy}` : (p.reason || 'Captured by: —')),
      h('p', { class: 'hint' }, `Polaroid with: ${!p.holderId ? 'Nobody' : me && p.holderId === me.id ? 'You' : p.holder}`));
  } else {
    $('psBody').replaceChildren(...menu(p, s));
  }
  openSheet('playerSheet');
}

/* ---------- recovery page (I3) ---------- */

async function recover(code) {
  showScreen('recovered');
  try {
    setIdentity(await api('/api/recover', { code }));
    await refresh().catch(() => {});
    const me = myPlayer();
    $('recTitle').textContent = `Welcome back, ${store.state?.me?.name || 'player'}`;
    $('recText').textContent = me
      ? `This phone is now you in the game. You still have ${plural(me.points)}.`
      : 'This phone is now you in the game.';
    if (me) { $('recImg').src = me.selfie; $('recImg').hidden = false; }
  } catch (err) {
    $('recTitle').textContent = 'That link didn’t work';
    $('recText').textContent = err.message || 'Couldn’t reach the game server. Try again.';
  }
  $('recBtn').hidden = false;
}
$('recBtn').addEventListener('click', () => {
  history.replaceState(null, '', '/');
  refresh();
});

export function handleRecoveryRoute() {
  const m = location.pathname.match(/^\/r\/([A-Za-z0-9_-]+)$/);
  if (m) recover(m[1]);
  return Boolean(m);
}

subscribe((s) => {
  if (!$('toolsSheet').hidden) renderTools(s);
});
