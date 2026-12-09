// Entry point: routes between screens, draws the header and dock, keeps the screen awake.
import { store, subscribe, startPolling } from './store.js';
import { $, closeSheet, openSheet, plural } from './ui.js';
import { adminMode, myPlayer, renderTab, selectTab, showScreen, ui, watchLocation } from './core.js';
import { renderCountdown, stopCountdown } from './countdown.js';
import './join.js';
import './map.js';
import './capture.js';
import './players.js';
import './spotted.js';
import './feed.js';
import { handleRecoveryRoute } from './admin.js';

const onRecoveryPage = () => location.pathname.startsWith('/r/');

function route(s) {
  $('chips').hidden = store.online;
  if (!s || onRecoveryPage()) return;
  const offset = s.now - Date.now() / 1000;
  const player = myPlayer(s);
  const host = s.me && !s.me.isPlayer;
  const watching = sessionStorage.getItem('assassin.watch') && s.game.phase !== 'waiting';

  if (s.game.phase !== 'waiting') stopCountdown();
  if (host && ui.hostJoining && s.game.phase === 'running') {
    showScreen('join');
    $('joinBack').hidden = false;
  } else if (player || host || watching) {
    if ($('app').hidden) { showScreen('app'); selectTab(ui.tab); }
    if (player && player.status === 'active') watchLocation();
    renderHeader(s, player);
    renderDock(s, player);
    renderTab();
  } else if (s.game.phase === 'waiting') {
    showScreen('countdown');
    renderCountdown(s, offset);
  } else if (store.lostIdentity && !s.me) {
    showScreen('lost');
    $('lostHosts').textContent = s.hosts.length ? `Hosts today: ${s.hosts.join(', ')}.` : '';
  } else {
    showScreen('join');
  }
}

function renderHeader(s, player) {
  $('adminStrip').hidden = !adminMode(s);
  $('meName').textContent = s.me?.name || 'Watching';
  $('meAvatar').hidden = !player;
  if (player && $('meAvatar').getAttribute('src') !== player.selfie) $('meAvatar').src = player.selfie;

  let text;
  let tone;
  const over = s.game.phase === 'over';
  if (over && player && s.game.winnerId === player.id) { text = 'Game over · You won'; tone = 'line'; }
  else if (over) { text = 'Game over'; tone = 'line'; }
  else if (!player) { text = s.me ? 'Host · watching' : 'Watching the game'; tone = 'muted'; }
  else if (player.status === 'active') { text = `In the game · ${plural(player.points)}`; tone = 'bay'; }
  else { text = `Out · ${player.holder || 'Nobody'} has your polaroid`; tone = 'line'; }
  $('meStatus').textContent = text;
  $('meDot').dataset.tone = tone;
}

function renderDock(s, player) {
  const running = s.game.phase === 'running';
  $('captureBtn').hidden = !(player && player.status === 'active' && running);
  $('hostJoinBtn').hidden = !(s.me && !s.me.isPlayer && running);
  const out = player && player.status === 'out' && running;
  $('outCard').hidden = !out;
  if (out) $('outText').textContent = `${player.holder || 'Nobody'} has your polaroid. You can still watch.`;
}

/* Keep the screen awake while the game is open (re-requested whenever the page comes back). */
async function keepAwake() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible') await navigator.wakeLock.request('screen');
  } catch { /* not allowed right now; try again on the next visibility change */ }
}

$('hostJoinBtn').addEventListener('click', () => {
  ui.hostJoining = true;
  const name = $('nameInput');
  if (!name.value && store.state?.me?.name) {
    name.value = store.state.me.name;
    name.dispatchEvent(new Event('input'));
  }
  route(store.state);
});
document.querySelectorAll('.tabs [data-tab]').forEach((b) => b.addEventListener('click', () => selectTab(b.dataset.tab)));
document.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => openSheet(b.dataset.open)));
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => closeSheet(b.dataset.close)));
$('scrim').addEventListener('click', () => {
  document.querySelectorAll('.sheet:not([hidden])').forEach((sheet) => closeSheet(sheet.id));
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') document.querySelectorAll('.sheet:not([hidden])').forEach((sheet) => closeSheet(sheet.id));
});
document.addEventListener('visibilitychange', keepAwake);
document.addEventListener('click', keepAwake, { once: true }); // some browsers need a tap first

keepAwake();
selectTab('map');
handleRecoveryRoute();
subscribe(route);
startPolling();
