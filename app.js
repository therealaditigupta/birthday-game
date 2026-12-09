import { GAME_AREA, BUFFER_M, locate, boundsAround } from './zone.js';

const $ = (id) => document.getElementById(id);

const state = {
  selfie: null, // data URL of the resized photo
  name: '',
  position: null, // { lat, lng, accuracy }
};

const steps = { selfie: $('stepSelfie'), name: $('stepName'), location: $('stepLocation') };
const nameInput = $('nameInput');
const locBtn = $('locBtn');
const locHint = $('locHint');
const joinBtn = $('joinBtn');

/* ---------------- join checklist ---------------- */

function setStep(el, stepState) {
  el.dataset.state = stepState;
  el.querySelector('.mark').textContent = stepState === 'done' ? '✓' : el.dataset.n;
}

// Each step opens only after the one before it is done.
function refresh() {
  const hasSelfie = Boolean(state.selfie);
  const hasName = state.name.trim().length > 0;
  const hasLocation = Boolean(state.position);

  setStep(steps.selfie, hasSelfie ? 'done' : 'active');

  nameInput.disabled = !hasSelfie;
  setStep(steps.name, !hasSelfie ? 'locked' : hasName ? 'done' : 'active');

  const locationOpen = hasSelfie && hasName;
  if (!locBtn.dataset.busy) locBtn.disabled = !locationOpen;
  setStep(steps.location, !locationOpen ? 'locked' : hasLocation ? 'done' : 'active');

  joinBtn.disabled = !(hasSelfie && hasName && hasLocation);
}

// Shrink the photo so it stays light when it gets sent to other players later.
function readImage(file, max = 640) {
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
  const img = $('selfieImg');
  img.src = state.selfie;
  img.hidden = false;
  $('selfieLabel').hidden = true;
  $('selfieBtn').classList.add('has-photo');
  $('selfieBtn').setAttribute('aria-label', 'Retake your selfie');
  refresh();
  if (!state.name) nameInput.focus();
});

nameInput.addEventListener('input', () => {
  state.name = nameInput.value;
  refresh();
});
nameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !locBtn.disabled) locBtn.click();
});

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
  if (!window.isSecureContext) {
    return showLocHint('Location only works on an https page or on localhost.', true);
  }
  if (!('geolocation' in navigator)) {
    return showLocHint('This browser can’t share a location.', true);
  }
  locBtn.dataset.busy = '1';
  locBtn.disabled = true;
  locBtn.textContent = 'Waiting for your browser…';

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      delete locBtn.dataset.busy;
      state.position = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy };
      locBtn.textContent = 'Update my location';
      showLocHint(`Location shared, accurate to about ${formatDistance(pos.coords.accuracy)}.`);
      refresh();
    },
    (err) => {
      delete locBtn.dataset.busy;
      locBtn.textContent = 'Share my location';
      showLocHint(LOCATION_ERRORS[err.code] || 'Something blocked the location request. Try again.', true);
      refresh();
    },
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
  );
});

joinBtn.addEventListener('click', () => {
  if (joinBtn.disabled) return;
  $('join').hidden = true;
  $('play').hidden = false;
  $('playAvatar').src = state.selfie;
  $('playName').textContent = state.name.trim();
  startMap();
});

/* ---------------- map ---------------- */

let map, meMarker, accuracyCircle, watchId;
let centeredOnMe = false;

function formatDistance(m) {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toFixed(1)} km`;
}

function startMap() {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;

  map = L.map('map', {
    zoomControl: false,
    maxBounds: boundsAround(GAME_AREA, BUFFER_M + 250),
    maxBoundsViscosity: 1,
    maxZoom: 19,
  });
  L.control.zoom({ position: 'bottomright' }).addTo(map);

  L.tileLayer(`https://{s}.basemaps.cartocdn.com/${dark ? 'dark_all' : 'light_all'}/{z}/{x}/{y}{r}.png`, {
    subdomains: 'abcd',
    maxZoom: 20,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
  }).addTo(map);

  // Fade everything outside the game area so the playable streets stand out.
  const world = [[38.2, -123.2], [38.2, -121.6], [37.2, -121.6], [37.2, -123.2]];
  L.polygon([world, GAME_AREA], { className: 'outside-mask', stroke: false, fillOpacity: 0.55, interactive: false }).addTo(map);

  // The buffer shows as a soft band. A stroke 2 x BUFFER_M wide in pixels at the
  // current zoom reaches BUFFER_M past the edge.
  const buffer = L.polygon(GAME_AREA, { className: 'buffer-line', fill: false, opacity: 0.12, lineJoin: 'round', interactive: false }).addTo(map);
  L.polygon(GAME_AREA, { className: 'zone-line', weight: 3, fillOpacity: 0.06, interactive: false }).addTo(map);

  const sizeBuffer = () => {
    const c = map.getCenter();
    const metersPerPixel = (40075016.686 * Math.cos((c.lat * Math.PI) / 180)) / 2 ** (map.getZoom() + 8);
    buffer.setStyle({ weight: (2 * BUFFER_M) / metersPerPixel });
  };
  map.on('zoomend', sizeBuffer);

  map.fitBounds(boundsAround(GAME_AREA, 40));
  map.setMinZoom(map.getZoom());
  sizeBuffer();

  const icon = L.divIcon({ className: 'me-pin', html: `<img src="${state.selfie}" alt="">`, iconSize: [44, 44], iconAnchor: [22, 22] });
  meMarker = L.marker([0, 0], { icon, keyboard: false, interactive: false });
  accuracyCircle = L.circle([0, 0], { className: 'accuracy', radius: 1, weight: 1, fillOpacity: 0.12, interactive: false });

  if (state.position) showPosition(state.position);

  watchId = navigator.geolocation.watchPosition(
    (pos) => showPosition({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
    () => {},
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 },
  );
}

function showPosition(p) {
  state.position = p;
  const { status, distanceM } = locate(p.lat, p.lng);
  const statusEl = $('playStatus');

  if (status === 'outside') {
    $('outBanner').hidden = false;
    $('outDetail').textContent = `You’re about ${formatDistance(distanceM)} from the edge. Head to Mission Bay to play.`;
    statusEl.textContent = 'Outside the game area';
    statusEl.classList.remove('ok');
    meMarker.remove();
    accuracyCircle.remove();
    return;
  }

  $('outBanner').hidden = true;
  statusEl.textContent = status === 'inside' ? 'You’re in the game area' : 'You’re at the edge of the game area';
  statusEl.classList.add('ok');

  meMarker.setLatLng([p.lat, p.lng]).addTo(map);
  accuracyCircle.setLatLng([p.lat, p.lng]).setRadius(p.accuracy || 1).addTo(map);

  if (!centeredOnMe) {
    centeredOnMe = true;
    map.setView([p.lat, p.lng], Math.max(map.getZoom(), 17));
  }
}

refresh();
