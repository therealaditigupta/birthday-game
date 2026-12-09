import { api, ApiError, clearIdentity, getToken } from './api.js';

const subs = new Set();
let timer = null;
let fast = false;
let failingSince = null;

// state: the last GET /api/state. online: false after 3 s of failed polls.
// lostIdentity: this browser had a token the server no longer knows (recovered elsewhere, or a reset).
export const store = { state: null, online: true, lostIdentity: false };

export function subscribe(fn) {
  subs.add(fn);
  if (store.state) fn(store.state);
  return () => subs.delete(fn);
}
function notify() { for (const fn of subs) fn(store.state); }

export async function refresh() {
  try {
    const s = await api('/api/state');
    // The server no longer knows this token (game reset, or recovered on another phone).
    if (getToken() && !s.me) { clearIdentity(); store.lostIdentity = true; }
    store.state = s;
    store.online = true;
    failingSince = null;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    failingSince ??= Date.now();
    store.online = Date.now() - failingSince < 3000;
  }
  notify();
}

function schedule() {
  clearTimeout(timer);
  if (document.visibilityState !== 'visible') return;
  timer = setTimeout(async () => { await refresh().catch(() => {}); schedule(); }, fast ? 1500 : 3000);
}

export function setFastPolling(on) { if (fast !== on) { fast = on; schedule(); } }

export function startPolling() {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh().catch(() => {}).finally(schedule);
  });
  return refresh().catch(() => {}).finally(schedule);
}
