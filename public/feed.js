// G1-G2: the bell sheet. Unread items keep a dot until the sheet closes.
import { store, subscribe } from './store.js';
import { $, h, clock, closeSheet, openSheet } from './ui.js';

const SEEN_KEY = 'assassin.feedSeen';
const seenId = () => Number(localStorage.getItem(SEEN_KEY) || 0);

function render(s) {
  const seen = seenId();
  $('feedBody').replaceChildren(...(s.feed.length
    ? s.feed.map((f) => h('div', { class: `feed-row${f.id > seen ? ' unread' : ''}` },
      h('span', { class: 'feed-dot' }), h('span', { class: 'feed-text' }, f.text), h('span', { class: 'hint' }, clock(f.at))))
    : [h('div', { class: 'empty' }, h('strong', {}, 'Nothing yet'),
      h('span', {}, s.game.startAt
        ? `The game starts at ${clock(s.game.startAt)}. Captures and host actions show up here.`
        : 'Captures and host actions show up here.'))]));
}

$('bellBtn').addEventListener('click', () => { if (store.state) render(store.state); openSheet('feedSheet'); });
$('feedSheet').addEventListener('sheetclose', () => {
  const top = store.state?.feed[0]?.id;
  if (top) localStorage.setItem(SEEN_KEY, top);
  $('bellDot').hidden = true;
});

subscribe((s) => {
  $('bellDot').hidden = !s.feed.some((f) => f.id > seenId());
  if (!$('feedSheet').hidden) render(s);
});
