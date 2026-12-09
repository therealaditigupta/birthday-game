import { $, h, clock } from './ui.js';

const RULES = [
  ['Wear your polaroid', 'It shows everyone who you are. It stays yours to keep.'],
  ['Tap a shoulder', 'That’s a capture. Submit it in the app with a photo of their “you got me” face.'],
  ['They confirm', 'Their phone asks them to confirm. Stand close together while it does.'],
  ['They’re out, you score', 'You get a point for them, plus every point they had.'],
  ['Last one standing wins', 'They end up with everyone’s points.'],
];

$('howtoList').replaceChildren(...RULES.map(([title, text], i) =>
  h('li', {}, h('span', { class: 'n' }, String(i + 1)), h('div', {}, h('strong', {}, title), h('p', {}, text)))));

let tick = null;

// offset = server clock - phone clock, so every phone counts down to the same moment.
export function renderCountdown(state, offset) {
  const start = state.game.startAt;
  $('cdWhen').textContent = start ? `The game starts at ${clock(start)}` : 'The host hasn’t set a start time yet';
  clearInterval(tick);
  const draw = () => {
    if (!start) { $('cdDigits').textContent = '--:--'; $('cdUnit').textContent = 'Check back soon'; return; }
    const left = Math.max(0, Math.round(start - (Date.now() / 1000 + offset)));
    const hh = Math.floor(left / 3600), mm = Math.floor((left % 3600) / 60), ss = String(left % 60).padStart(2, '0');
    $('cdDigits').textContent = hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
    $('cdUnit').textContent = hh ? 'hours, minutes and seconds to go' : 'minutes and seconds to go';
  };
  draw();
  tick = setInterval(draw, 1000);
}

export function stopCountdown() { clearInterval(tick); }
