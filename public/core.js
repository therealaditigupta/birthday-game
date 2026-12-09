// Shared app plumbing: screens, tabs, the viewer's own player, and live location.
import { api } from './api.js';
import { store, subscribe } from './store.js';
import { $ } from './ui.js';

// Open the page with ?test to play from anywhere (joining outside the area is allowed).
export const TEST_MODE = new URLSearchParams(location.search).has('test');

const SCREENS = ['countdown', 'join', 'app', 'lost', 'recovered'];
export function showScreen(name) {
  for (const s of SCREENS) $(s).hidden = s !== name;
}

const views = {};
// hostJoining: a host tapped "Join the game as a player" and is on the join screen.
export const ui = { tab: 'map', hostJoining: false };
export function registerTab(name, render) { views[name] = render; }
export function renderTab() { if (store.state) views[ui.tab]?.(store.state); }

export function selectTab(name) {
  ui.tab = name;
  for (const b of document.querySelectorAll('.tabs [data-tab]')) {
    b.setAttribute('aria-current', b.dataset.tab === name ? 'page' : 'false');
  }
  for (const t of ['map', 'players', 'spotted']) $(`tab-${t}`).hidden = t !== name;
  renderTab();
  document.dispatchEvent(new CustomEvent('tabchange', { detail: name }));
}

export function myPlayer(s = store.state) {
  return s?.me ? s.players.find((p) => p.id === s.me.id) || null : null;
}

// Admin tools show only for admins who haven't hidden them on this phone.
export function adminMode(s = store.state) {
  return Boolean(s?.me?.isAdmin) && !localStorage.getItem('assassin.hideAdmin');
}

/* ---------- location ---------- */

// position.current: { lat, lng, accuracy, at } from this phone's GPS.
export const position = { current: null, error: null };
let watching = false;
let lastSent = 0;

async function sendLocation(force = false) {
  const p = position.current;
  if (!p || !myPlayer()) return;
  if (!force && Date.now() - lastSent < 5000) return;
  lastSent = Date.now();
  try { await api('/api/location', { lat: p.lat, lng: p.lng, accuracy: p.accuracy }); } catch { /* next tick retries */ }
}

export function setPosition(p) {
  position.current = { ...p, at: Date.now() };
  position.error = null;
  document.dispatchEvent(new CustomEvent('position'));
  sendLocation();
}

// The first GPS fix can land before this phone knows it joined, and a still phone may
// stop reporting. Re-send on polls whenever the server's copy is older than 10 s.
subscribe(() => { if (Date.now() - lastSent > 10000) sendLocation(true); });

// Watch GPS for the rest of the visit.
export function watchLocation() {
  if (watching || !('geolocation' in navigator)) return;
  watching = true;
  navigator.geolocation.watchPosition(
    (pos) => setPosition({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
    (err) => { position.error = err.code; document.dispatchEvent(new CustomEvent('position')); },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 },
  );
}
