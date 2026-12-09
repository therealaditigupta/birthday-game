// F1-F2: the SPOTTED: CAPTURED gallery, plus the Spotted tab dot.
import { subscribe } from './store.js';
import { $, h, clock } from './ui.js';
import { registerTab, ui } from './core.js';

const TILTS = [1.6, -1.4, -0.8, 1.2];
const SEEN_KEY = 'assassin.spottedSeen';

function card(g, { front = false, tilt = 0, now }) {
  const isNew = front && now - g.at < 600;
  return h('figure', { class: `polaroid${front ? ' front' : ''}`, style: `--tilt:${tilt}deg` },
    h('img', { src: g.photo, alt: `${g.catcher} got ${g.victim}`, loading: 'lazy' }),
    h('figcaption', {}, h('strong', {}, `${g.catcher} got ${g.victim}`), h('span', {}, clock(g.at))),
    isNew ? h('span', { class: 'new-tag' }, 'NEW') : null);
}

function render(s) {
  const [first, ...rest] = s.gallery;
  if (first) localStorage.setItem(SEEN_KEY, first.id);
  $('spottedDot').hidden = true;
  $('spottedBody').replaceChildren(...(first
    ? [card(first, { front: true, tilt: -1.2, now: s.now }),
      h('div', { class: 'wall' }, rest.map((g, i) => card(g, { tilt: TILTS[i % TILTS.length], now: s.now })))]
    : [h('div', { class: 'empty' }, h('strong', {}, 'No captures yet'), h('span', {}, 'The first capture photo lands here, on the front page.'))]));
}

subscribe((s) => {
  const newest = s.gallery[0]?.id;
  $('spottedDot').hidden = ui.tab === 'spotted' || !newest || newest === localStorage.getItem(SEEN_KEY);
});
registerTab('spotted', render);
