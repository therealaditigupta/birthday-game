export const $ = (id) => document.getElementById(id);

// h('div', {class: 'x', onclick: fn}, 'text', childEl)
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c);
  return el;
}

// An inline <svg><use href="#id"></svg> from the symbols in index.html.
export function icon(id, w, hgt = w) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', w);
  svg.setAttribute('height', hgt);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', `#${id}`);
  svg.append(use);
  return svg;
}

export function openSheet(id) {
  $(id).hidden = false;
  $('scrim').hidden = false;
}
export function closeSheet(id) {
  $(id).hidden = true;
  $(id).dispatchEvent(new CustomEvent('sheetclose'));
  if (!document.querySelector('.sheet:not([hidden])')) $('scrim').hidden = true;
}

export function formatDistance(m) {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toFixed(1)} km`;
}
export function plural(n, word = 'point') { return `${n} ${word}${n === 1 ? '' : 's'}`; }
export function seen(seconds) {
  const min = Math.floor(seconds / 60);
  return min < 1 ? 'Seen just now' : `Seen ${min} min ago`;
}
export function clock(epoch) {
  return new Date(epoch * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
export function initials(name) { return (name || '?').trim().charAt(0).toUpperCase() || '?'; }

// Straight-line distance in meters.
export function distanceM(a, b) {
  const r = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(x));
}

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
