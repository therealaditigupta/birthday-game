import { api, setIdentity } from './api.js';
import { refresh, store, subscribe } from './store.js';
import { $, formatDistance, plural } from './ui.js';
import { TEST_MODE, setPosition, watchLocation, position, selectTab, showScreen, ui } from './core.js';
import { locate } from './zone.js';

const state = { selfie: null, name: '' };

const steps = { selfie: $('stepSelfie'), name: $('stepName'), location: $('stepLocation') };
const nameInput = $('nameInput');
const locBtn = $('locBtn');
const locHint = $('locHint');
const joinBtn = $('joinBtn');

function setStep(el, stepState) {
  el.dataset.state = stepState;
  el.querySelector('.mark').textContent = stepState === 'done' ? '✓' : el.dataset.n;
}

// Why Join is off right now, or null when joining is allowed.
function joinBlocker(s) {
  if (!s) return null;
  if (s.game.phase === 'waiting') return { title: 'The game hasn’t started yet', detail: 'Joining opens at the start time.' };
  const p = position.current;
  if (!p || TEST_MODE) return null;
  const { status, distanceM } = locate(p.lat, p.lng);
  if (status !== 'outside') return null;
  return {
    title: 'You’re outside the game area, so you can’t join from here',
    detail: `You’re about ${formatDistance(distanceM)} from the edge. Head to Mission Bay, then update your location.`,
  };
}

// Each step opens only after the one before it is done.
function renderSteps() {
  const s = store.state;
  const over = s?.game.phase === 'over';
  $('joinOver').hidden = !over;
  $('checklist').hidden = over;
  $('joinFoot').hidden = over;
  if (over) return renderOver(s);

  const hasSelfie = Boolean(state.selfie);
  const hasName = state.name.trim().length > 0;
  const hasLocation = Boolean(position.current);

  setStep(steps.selfie, hasSelfie ? 'done' : 'active');
  nameInput.disabled = !hasSelfie;
  setStep(steps.name, !hasSelfie ? 'locked' : hasName ? 'done' : 'active');
  const locationOpen = hasSelfie && hasName;
  if (!locBtn.dataset.busy) locBtn.disabled = !locationOpen;
  setStep(steps.location, !locationOpen ? 'locked' : hasLocation ? 'done' : 'active');

  // Once all three are done, finished steps collapse to one line so the reason stays in view.
  $('checklist').classList.toggle('compact', hasSelfie && hasName && hasLocation);

  const blocker = joinBlocker(s);
  $('joinReason').hidden = !blocker;
  if (blocker) {
    $('joinReason').querySelector('strong').textContent = blocker.title;
    $('joinReason').querySelector('span').textContent = blocker.detail;
  }
  if (!joinBtn.dataset.busy) joinBtn.disabled = !(hasSelfie && hasName && hasLocation) || Boolean(blocker);
}

function renderOver(s) {
  const winner = s.players.find((p) => p.id === s.game.winnerId);
  $('overWinnerImg').src = winner?.selfie || '';
  $('overWinnerText').textContent = winner ? `${winner.name} won with all ${plural(winner.points)}.` : '';
}

$('seeWinner').addEventListener('click', () => {
  sessionStorage.setItem('assassin.watch', '1');
  selectTab('players');
  refresh();
});

// Shrink the photo so it stays light for everyone who loads it.
export function readImage(file, max = 640) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('That file is not an image.'));
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * k);
        canvas.height = Math.round(img.height * k);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

$('selfieBtn').addEventListener('click', () => $('selfieInput').click());

$('selfieInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    state.selfie = await readImage(file);
  } catch {
    return;
  }
  $('selfieImg').src = state.selfie;
  $('selfieImg').hidden = false;
  $('selfieLabel').hidden = true;
  $('retakeHint').hidden = false;
  $('selfieBtn').classList.add('has-photo');
  $('selfieBtn').setAttribute('aria-label', 'Retake your selfie');
  renderSteps();
  if (!state.name) nameInput.focus();
});

nameInput.addEventListener('input', () => { state.name = nameInput.value; renderSteps(); });
nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !locBtn.disabled) locBtn.click(); });

const LOCATION_ERRORS = {
  1: 'Location is blocked for this page. Allow it in your browser’s site settings, then try again.',
  2: 'Your phone couldn’t find where you are. Turn on Wi‑Fi or step outside, then try again.',
  3: 'Finding your location took too long. Try again.',
};

function showLocHint(text, isError = false) {
  locHint.textContent = text;
  locHint.classList.toggle('error', isError);
}

locBtn.addEventListener('click', () => {
  if (!window.isSecureContext) return showLocHint('Location only works on an https page or on localhost.', true);
  if (!('geolocation' in navigator)) return showLocHint('This browser can’t share a location.', true);
  locBtn.dataset.busy = '1';
  locBtn.disabled = true;
  locBtn.textContent = 'Waiting for your browser…';
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      delete locBtn.dataset.busy;
      setPosition({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy });
      locBtn.textContent = 'Update my location';
      showLocHint(`Location shared, accurate to about ${formatDistance(pos.coords.accuracy)}.`);
      renderSteps();
    },
    (err) => {
      delete locBtn.dataset.busy;
      locBtn.textContent = 'Share my location';
      showLocHint(LOCATION_ERRORS[err.code] || 'Something blocked the location request. Try again.', true);
      renderSteps();
    },
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
  );
});

$('joinBack').addEventListener('click', () => {
  ui.hostJoining = false;
  $('joinBack').hidden = true;
  refresh();
});

const joinError = $('joinError');
joinBtn.addEventListener('click', async () => {
  if (joinBtn.disabled) return;
  joinBtn.dataset.busy = '1';
  joinBtn.disabled = true;
  joinBtn.textContent = 'Joining…';
  joinError.hidden = true;
  try {
    setIdentity(await api('/api/join', { name: state.name.trim(), selfie: state.selfie }));
    sessionStorage.removeItem('assassin.watch');
    ui.hostJoining = false;
    $('joinBack').hidden = true;
    watchLocation();
    await refresh();
    selectTab('map');
  } catch (e) {
    joinError.textContent = e instanceof TypeError ? 'Couldn’t reach the game server. Try again.' : e.message;
    joinError.hidden = false;
  } finally {
    delete joinBtn.dataset.busy;
    joinBtn.textContent = 'Join the game';
    renderSteps();
  }
});

$('joinNewBtn').addEventListener('click', () => {
  store.lostIdentity = false;
  showScreen('join');
  refresh();
});

$('watchBtn').addEventListener('click', () => {
  sessionStorage.setItem('assassin.watch', '1');
  showScreen('app');
  refresh();
});

document.addEventListener('position', renderSteps);
subscribe(renderSteps);
