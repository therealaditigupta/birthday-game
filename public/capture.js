// D1-D8: the catcher's two-step capture flow, the live checklist, and the victim's takeover.
import { api } from './api.js';
import { refresh, setFastPolling, store, subscribe } from './store.js';
import { $, h, icon, clock, distanceM, formatDistance, plural, seen } from './ui.js';
import { myPlayer, position, selectTab } from './core.js';
import { readImage } from './join.js';

// step: 'pick' | 'photo' | 'waiting' | 'no' | 'final' | null
const flow = { step: null, victimId: null, query: '', captureId: null, queued: null, error: null, photo: null };
const root = $('captureFlow');

function victim() { return store.state?.players.find((p) => p.id === flow.victimId); }
function victimName() { return victim()?.name || 'them'; }

function open() {
  Object.assign(flow, { step: 'pick', victimId: null, query: '', captureId: null, queued: null, error: null, photo: null });
  setFastPolling(true);
  render();
}
function close() {
  flow.step = null;
  setFastPolling(false);
  root.hidden = true;
  root.replaceChildren();
}

$('captureBtn').addEventListener('click', open);

/* ---------- result banners on Players (D5, D6) ---------- */

let resultTimer = null;
export function showResult(title, text) {
  selectTab('players');
  const el = $('resultBanner');
  el.querySelector('strong').textContent = title;
  el.querySelector('span').textContent = text;
  el.hidden = false;
  clearTimeout(resultTimer);
  resultTimer = setTimeout(() => { el.hidden = true; }, 8000);
}
$('resultBanner').addEventListener('click', () => { $('resultBanner').hidden = true; });

/* ---------- steps ---------- */

function topBar(stepText, onCancel = close) {
  return h('div', { class: 'flow-top' },
    h('button', { class: 'link strong', type: 'button', onclick: onCancel }, 'Cancel'),
    stepText ? h('span', { class: 'hint' }, stepText) : null);
}

function face(p, size = 48) {
  return h('img', { class: 'face', src: p.selfie, alt: '', width: size, height: size });
}

function renderPick(s) {
  const me = myPlayer(s);
  const here = position.current;
  const q = flow.query.trim().toLowerCase();
  const others = s.players.filter((p) => p.id !== me?.id && p.status === 'active' && (!q || p.name.toLowerCase().includes(q)));
  const dist = (p) => (here && p.lat != null ? distanceM(here, p) : Infinity);
  const open = others.filter((p) => !p.busy).sort((a, b) => dist(a) - dist(b));
  const blocked = others.filter((p) => p.busy);

  const row = (p) => {
    const d = dist(p);
    const selected = flow.victimId === p.id;
    return h('button', { class: `pick-row${selected ? ' selected' : ''}`, type: 'button', onclick: () => { flow.victimId = p.id; render(); } },
      face(p),
      h('span', { class: 'pick-text' }, h('strong', {}, p.name), h('span', { class: 'hint' }, p.locAt ? seen(s.now - p.locAt) : 'No location yet')),
      h('span', { class: 'pick-dist' }, Number.isFinite(d) ? formatDistance(d) : ''));
  };
  const blockedRow = (p, why) => h('div', { class: 'pick-row blocked' },
    face(p), h('span', { class: 'pick-text' }, h('strong', {}, p.name), h('span', { class: 'hint' }, why)));

  const search = h('label', { class: 'search' }, icon('i-search', 20),
    h('input', { type: 'search', placeholder: 'Search players', value: flow.query, 'aria-label': 'Search players',
      oninput: (e) => { flow.query = e.target.value; const pos = e.target.selectionStart; render(); const inp = root.querySelector('.search input'); inp.focus(); inp.setSelectionRange(pos, pos); } }));

  const list = h('div', { class: 'pick-list' }, open.map(row));
  if (!open.length) list.append(h('p', { class: 'hint pad' }, q ? 'Nobody by that name is still in.' : 'Nobody else is in the game yet.'));
  const blockedBox = blocked.length || s.hosts.length
    ? h('div', { class: 'pick-blocked' },
      h('div', { class: 'eyebrow' }, 'Can’t capture right now'),
      blocked.map((p) => blockedRow(p, `Someone is already capturing ${p.name}`)),
      s.hosts.map((name) => h('div', { class: 'pick-row blocked' },
        h('span', { class: 'face initials' }, name[0]), h('span', { class: 'pick-text' }, h('strong', {}, name), h('span', { class: 'hint' }, 'You can’t capture a host')))))
    : null;

  const v = victim();
  return [
    topBar('Step 1 of 2'),
    h('div', { class: 'flow-body' }, h('h2', { class: 'flow-title' }, 'Who did you catch?'), search, list, blockedBox),
    h('div', { class: 'flow-foot' },
      h('button', { class: 'btn primary', type: 'button', disabled: !v, onclick: () => { flow.step = 'photo'; render(); } },
        v ? `Next: snap ${v.name}` : 'Pick who you caught')),
  ];
}

function renderPhoto() {
  return [
    topBar('Step 2 of 2', () => { flow.step = 'pick'; render(); }),
    h('div', { class: 'flow-body' },
      h('h2', { class: 'flow-title' }, 'Get their “you got me” face'),
      h('p', { class: 'lead' }, `Point your camera at ${victimName()} while they react. Your phone’s camera opens.`)),
    h('div', { class: 'flow-foot' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => $('captureInput').click() }, icon('i-camera', 22), 'Open camera')),
  ];
}

$('captureInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file || flow.step !== 'photo') return;
  try { submit(await readImage(file)); } catch { /* not an image: stay on this step */ }
});

async function submit(photo) {
  Object.assign(flow, { step: 'waiting', photo, error: null, captureId: null, queued: { victimId: flow.victimId, photo } });
  render();
  while (flow.queued && flow.step === 'waiting') {
    try {
      const { id } = await api('/api/captures', flow.queued);
      flow.captureId = id;
      flow.queued = null;
      await refresh().catch(() => {});
    } catch (err) {
      if (!(err instanceof TypeError)) { flow.queued = null; flow.error = err.message; break; }
      render();
      await new Promise((r) => setTimeout(r, 2000)); // offline: the capture waits and retries
    }
  }
  render();
}

function checkItem(done, doneText, todoText) {
  return h('li', { class: done ? 'done' : 'todo' },
    done ? h('span', { class: 'tick' }, icon('i-check', 14)) : h('span', { class: 'spin' }),
    h('span', {}, done ? doneText : todoText));
}

function renderWaiting(s) {
  const name = victimName();
  const mc = s.myCapture && s.myCapture.id === flow.captureId ? s.myCapture : null;
  const c = mc?.checklist;
  const items = [];
  if (flow.queued) items.push(checkItem(false, '', 'Waiting for connection'));
  items.push(
    checkItem(Boolean(c?.myLocation), 'Found your location', 'We can’t find your location'),
    checkItem(Boolean(c?.theirLocation), `Found ${name}’s location`, `We can’t find ${name}’s location`),
    checkItem(Boolean(c?.close), `You’re close to ${name}`,
      c?.distanceM != null ? `You’re too far from ${name} (${c.distanceM} m). Get closer.` : `Get close to ${name}`),
    checkItem(Boolean(c?.confirmed), `${name} confirmed`, `Waiting for ${name} to confirm…`),
  );
  const done = items.filter((i) => i.classList.contains('done')).length;
  return [
    h('div', { class: 'flow-body' },
      h('div', { class: 'wait-head' },
        h('figure', { class: 'polaroid mini tilt-left' }, h('img', { src: flow.photo, alt: '' })),
        h('div', {}, h('h2', { class: 'flow-title' }, `Capturing ${name}…`), h('p', { class: 'hint' }, `${done} of ${items.length} done`))),
      flow.error
        ? h('div', { class: 'reason' }, h('strong', {}, flow.error),
          h('button', { class: 'btn secondary', type: 'button', onclick: () => { flow.step = 'pick'; flow.error = null; flow.victimId = null; render(); } }, 'Pick someone else'))
        : h('p', { class: 'lead' }, 'This finishes on its own the moment everything below is ticked. No need to retry.'),
      h('ol', { class: 'checks' }, items)),
    h('div', { class: 'flow-foot' }, h('button', { class: 'btn secondary', type: 'button', onclick: cancel }, 'Cancel')),
  ];
}

async function cancel() {
  const id = flow.captureId;
  flow.queued = null;
  close();
  if (id) await api(`/api/captures/${id}/cancel`, {}).catch(() => {});
  refresh();
}

function renderNo() {
  const name = victimName();
  return [
    h('div', { class: 'flow-body center' },
      h('h2', { class: 'big' }, `${name} says no`),
      h('p', { class: 'lead' }, `If you did tag ${name}, sort it out face to face, then ask once more.`)),
    h('div', { class: 'flow-foot' },
      h('button', { class: 'btn primary', type: 'button', onclick: retry }, 'Try once more'),
      h('button', { class: 'btn secondary', type: 'button', onclick: () => { close(); refresh(); } }, 'Cancel capture')),
  ];
}

async function retry() {
  try {
    const { id } = await api(`/api/captures/${flow.captureId}/retry`, {});
    Object.assign(flow, { captureId: id, step: 'waiting', error: null });
  } catch (err) {
    Object.assign(flow, { step: 'waiting', error: err.message || 'Couldn’t reach the game server. Try again.' });
  }
  await refresh().catch(() => {});
  render();
}

function renderFinal() {
  return [
    h('div', { class: 'flow-body center' },
      h('h2', { class: 'big' }, 'Capture cancelled'),
      h('p', { class: 'lead' }, `${victimName()} said no twice. Nobody scored. If you think it counted, find a host.`)),
    h('div', { class: 'flow-foot' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => { close(); selectTab('map'); } }, 'Back to the map')),
  ];
}

function render() {
  const s = store.state;
  if (!flow.step || !s) return;
  const views = { pick: renderPick, photo: renderPhoto, waiting: renderWaiting, no: renderNo, final: renderFinal };
  root.className = `overlay step-${flow.step}`;
  root.replaceChildren(...views[flow.step](s).filter(Boolean));
  root.hidden = false;
}

// Move the flow along as the server's view of the capture changes.
function advance(s) {
  const mc = s.myCapture;
  // After a reload the capture is still waiting on the server: bring its checklist back.
  if (!flow.step && mc?.status === 'pending' && myPlayer(s)?.status === 'active') {
    Object.assign(flow, { step: 'waiting', victimId: mc.victimId, captureId: mc.id, photo: mc.photo, queued: null, error: null });
    setFastPolling(true);
  }
  if (!flow.step) return;
  // A winning capture also ends the game, so check for success before anything closes the flow.
  if (flow.captureId && mc?.id === flow.captureId && mc.status === 'done') {
    close();
    showResult(`You got ${mc.victim}. +${plural(mc.gain ?? 1)}`, `Capture confirmed at ${clock(s.now)}.`);
    return;
  }
  const me = myPlayer(s);
  if (!me || me.status !== 'active' || s.game.phase !== 'running') { close(); return; }
  if (flow.step === 'waiting' && flow.captureId && mc?.id === flow.captureId) {
    if (mc.status === 'denied') { flow.step = mc.attempt === 1 ? 'no' : 'final'; }
    if (mc.status === 'cancelled') { close(); return; }
  }
  // Keep the search box from being rebuilt while typing.
  if (flow.step === 'pick' && root.contains(document.activeElement) && document.activeElement.type === 'search') return;
  render();
}

/* ---------- victim takeover (D4) ---------- */

const answered = new Set();
let shownIncoming = null;

function renderTakeover(s) {
  const inc = s.incoming;
  if (!inc || answered.has(inc.id)) {
    $('takeover').hidden = true;
    shownIncoming = null;
    return;
  }
  if (shownIncoming === inc.id) return;
  shownIncoming = inc.id;
  $('toTitle').textContent = `${inc.catcher} says they captured you.`;
  $('toImg').src = inc.photo;
  $('toCaption').textContent = `${inc.catcher} got ${s.me.name}`;
  $('takeover').hidden = false;
  setFastPolling(true);
}

async function answer(yes) {
  const inc = store.state?.incoming;
  if (!inc) return;
  answered.add(inc.id);
  $('takeover').hidden = true;
  shownIncoming = null;
  try { await api(`/api/captures/${inc.id}/answer`, { yes }); } catch { answered.delete(inc.id); }
  await refresh().catch(() => {});
  if (!flow.step) setFastPolling(false);
}
$('toYes').addEventListener('click', () => answer(true));
$('toNo').addEventListener('click', () => answer(false));

/* ---------- "you're out" (D6) ---------- */

let last = null; // my player as of the previous poll
function watchMyStatus(s) {
  const me = myPlayer(s);
  if (last && me && last.id === me.id && last.status === 'active' && me.status === 'out') {
    if (me.capturedBy) {
      showResult(`You’re out. ${me.capturedBy} caught you.`,
        `Your ${plural(last.points + 1)} went to ${me.holder || me.capturedBy}. Keep your polaroid, and keep watching.`);
    } else {
      showResult('You’re out.', me.reason || 'A host took you out of the game.');
    }
  }
  last = me ? { ...me } : null;
}

subscribe((s) => {
  watchMyStatus(s);
  renderTakeover(s);
  advance(s);
});
