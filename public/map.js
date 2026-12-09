import { store } from './store.js';
import { $, clock, formatDistance, plural } from './ui.js';
import { TEST_MODE, myPlayer, position, registerTab, selectTab, watchLocation } from './core.js';
import { GAME_AREA, BUFFER_M, locate, boundsAround } from './zone.js';

let map = null;
let meMarker = null;
let accuracyCircle = null;
let centeredOnMe = false;
const pins = new Map(); // playerId -> L.Marker
const QUIET_S = 120;

function startMap() {
  map = L.map('map', {
    zoomControl: false,
    maxBounds: TEST_MODE ? null : boundsAround(GAME_AREA, BUFFER_M + 250),
    maxBoundsViscosity: 1,
    maxZoom: 19,
  });
  L.control.zoom({ position: 'bottomright' }).addTo(map);

  // ponytail: OSM's free tiles allow light use like a party game. Switch to a keyed
  // provider (CARTO, MapTiler, Stadia) if many players play at once.
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);

  // Fade everything outside the game area so the playable streets stand out.
  const world = [[38.2, -123.2], [38.2, -121.6], [37.2, -121.6], [37.2, -123.2]];
  L.polygon([world, GAME_AREA], { className: 'outside-mask', stroke: false, fillOpacity: 0.55, interactive: false }).addTo(map);

  // The buffer shows as a soft band: a stroke 2 x BUFFER_M wide (in pixels at this zoom).
  const buffer = L.polygon(GAME_AREA, { className: 'buffer-line', fill: false, opacity: 0.12, lineJoin: 'round', interactive: false }).addTo(map);
  L.polygon(GAME_AREA, { className: 'zone-line', weight: 3, fillOpacity: 0.06, interactive: false }).addTo(map);
  const sizeBuffer = () => {
    const c = map.getCenter();
    const metersPerPixel = (40075016.686 * Math.cos((c.lat * Math.PI) / 180)) / 2 ** (map.getZoom() + 8);
    buffer.setStyle({ weight: (2 * BUFFER_M) / metersPerPixel });
  };
  map.on('zoomend', sizeBuffer);
  map.fitBounds(boundsAround(GAME_AREA, 40));
  if (!TEST_MODE) map.setMinZoom(map.getZoom());
  sizeBuffer();

  accuracyCircle = L.circle([0, 0], { className: 'accuracy', radius: 1, weight: 1, fillOpacity: 0.12, interactive: false });
}

function pinIcon(p, { me = false, quiet = false, label }) {
  const cls = me ? 'pin me' : quiet ? 'pin quiet' : 'pin';
  const size = me ? 44 : 36;
  const html = `<span class="${cls}"><img alt=""><b></b></span>`;
  const icon = L.divIcon({ className: 'pin-wrap', html, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
  return { icon, fill: (el) => { el.querySelector('img').src = p.selfie; el.querySelector('b').textContent = label; } };
}

function renderMe(s) {
  const me = myPlayer(s);
  const p = position.current;
  if (!me || me.status !== 'active' || !p) {
    meMarker?.remove();
    accuracyCircle.remove();
    return;
  }
  const outside = locate(p.lat, p.lng).status === 'outside';
  if (outside && !TEST_MODE) { meMarker?.remove(); accuracyCircle.remove(); return; }
  if (!meMarker) {
    const { icon, fill } = pinIcon(me, { me: true, label: 'You' });
    meMarker = L.marker([p.lat, p.lng], { icon, interactive: false, keyboard: false, zIndexOffset: 1000 });
    meMarker.on('add', () => fill(meMarker.getElement()));
  }
  meMarker.setLatLng([p.lat, p.lng]).addTo(map);
  accuracyCircle.setLatLng([p.lat, p.lng]).setRadius(p.accuracy || 1).addTo(map);
  if (!centeredOnMe) {
    centeredOnMe = true;
    map.setView([p.lat, p.lng], Math.max(map.getZoom(), 17));
  }
}

function renderPins(s) {
  const me = myPlayer(s);
  const keep = new Set();
  for (const p of s.players) {
    if (p.status !== 'active' || p.id === me?.id || p.lat == null) continue;
    keep.add(p.id);
    const quietFor = s.now - p.locAt;
    const quiet = quietFor > QUIET_S;
    const label = quiet ? `${p.name} · last seen ${Math.floor(quietFor / 60)} min ago` : p.name;
    let m = pins.get(p.id);
    const key = `${quiet}|${label}|${p.selfie}`;
    if (!m || m.options.key !== key) {
      m?.remove();
      const { icon, fill } = pinIcon(p, { quiet, label });
      m = L.marker([p.lat, p.lng], { icon, interactive: false, keyboard: false, key });
      m.on('add', () => fill(m.getElement()));
      m.addTo(map);
      pins.set(p.id, m);
    }
    m.setLatLng([p.lat, p.lng]);
  }
  for (const [id, m] of pins) if (!keep.has(id)) { m.remove(); pins.delete(id); }
  return keep.size;
}

function renderStatus(s) {
  const me = myPlayer(s);
  const p = position.current;
  const chip = $('areaChip');
  $('locBlocked').hidden = !(me && position.error === 1);
  if (!me || !p) { chip.hidden = true; $('outBanner').hidden = true; return; }
  const { status, distanceM } = locate(p.lat, p.lng);
  chip.hidden = false;
  chip.classList.toggle('outside', status === 'outside');
  chip.lastElementChild.textContent = status === 'outside'
    ? 'Outside the game area' + (TEST_MODE ? ' (test mode)' : '')
    : 'You’re in the game area' + (TEST_MODE ? ' (test mode)' : '');
  $('outBanner').hidden = status !== 'outside';
  $('outDetail').textContent = `You’re about ${formatDistance(distanceM)} from the edge. ` +
    (TEST_MODE ? 'Test mode: showing you anyway.' : 'Head to Mission Bay to play.');
}

// "Jason captured you at 2:14 PM and has your polaroid." and its variants.
function outLine(me) {
  const at = clock(me.eliminatedAt);
  if (!me.capturedBy) {
    return `A host took you out at ${at}${me.reason ? ` (${me.reason})` : ''}.` +
      (me.holder ? ` ${me.holder} has your polaroid.` : '');
  }
  if (me.holderId === me.capturedById) return `${me.capturedBy} captured you at ${at} and has your polaroid.`;
  return `${me.capturedBy} captured you at ${at}.` + (me.holder ? ` ${me.holder} has your polaroid now.` : '');
}

function renderOver(s, me) {
  const over = s.game.phase === 'over';
  const out = me && me.status === 'out';
  $('mapOver').hidden = !(over || out);
  $('mapWrap').hidden = over || out;
  if (over) {
    const w = s.players.find((p) => p.id === s.game.winnerId);
    $('mapOverTitle').textContent = 'The game is over';
    $('mapOverText').textContent = w
      ? `${w.id === me?.id ? 'You win' : `${w.name} wins`} with all ${plural(w.points + 1, 'polaroid')}. See the final board in Players and every capture in Spotted.`
      : 'See the final board in Players and every capture in Spotted.';
  } else if (out) {
    $('mapOverTitle').textContent = 'You’re out';
    $('mapOverText').textContent = `${outLine(me)} You can still follow the game in Players and Spotted.`;
  }
  return over || out;
}

function render(s) {
  const me = myPlayer(s);
  if (renderOver(s, me)) { $('outBanner').hidden = true; $('locBlocked').hidden = true; return; }
  if (!map) startMap();
  setTimeout(() => map.invalidateSize(), 0);
  const others = renderPins(s);
  renderMe(s);
  renderStatus(s);
  $('mapEmpty').hidden = !(me && others === 0);
}

// Centre the map on a player (used from Players).
export function showOnMap(id) {
  selectTab('map');
  const p = store.state?.players.find((x) => x.id === id);
  if (map && p?.lat != null) map.setView([p.lat, p.lng], 18);
}

$('locRetry').addEventListener('click', () => {
  position.error = null;
  navigator.geolocation.getCurrentPosition(() => watchLocation(), () => {}, { enableHighAccuracy: true });
});

document.addEventListener('position', () => { if (map && store.state) { renderMe(store.state); renderStatus(store.state); } });
registerTab('map', render);
