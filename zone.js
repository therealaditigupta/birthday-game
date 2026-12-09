// Game geometry, traced by hand from the Google Maps screenshot of Mission Bay.
// Points are [lat, lng], clockwise from the northwest corner.
// Walk the edges once on site and nudge these if the outline sits off the streets.

// Outer game area (the yellow outline): China Basin Park south to 16th St,
// between 3rd St and the waterfront.
export const GAME_AREA = [
  [37.7771, -122.3897], // China Basin Park, 3rd St side
  [37.7771, -122.3864], // China Basin Park, water side
  [37.7745, -122.3863], // Pier 48
  [37.7732, -122.3862], // Mission Rock St at Terry A Francois Blvd
  [37.7713, -122.3854], // Bay View Boat Club
  [37.7699, -122.3850], // Thrive City waterfront
  [37.7672, -122.3854], // 16th St, water side
  [37.7671, -122.3889], // 16th St at 3rd St
  [37.7713, -122.3896], // 3rd St at Mission Bay
];

// Inner zone (the red outline): Mission Rock, China Basin Park to Bay View Boat Club.
// Not drawn yet. Kept here for a later shrinking-zone phase.
export const INNER_ZONE = [
  [37.7768, -122.3892],
  [37.7768, -122.3871],
  [37.7732, -122.3871],
  [37.7716, -122.3861],
  [37.7713, -122.3863],
  [37.7713, -122.3889],
];

// Phone GPS drifts, especially between tall buildings. A player counts as in the
// game if they are inside the outline or within this many meters of its edge.
export const BUFFER_M = 200;

const EARTH_R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;

// Flat projection around a reference point, in meters. Accurate to well under a
// meter at the scale of a few city blocks.
function toXY([lat, lng], [lat0, lng0]) {
  return [rad(lng - lng0) * EARTH_R * Math.cos(rad(lat0)), rad(lat - lat0) * EARTH_R];
}

function pointInPolygon([x, y], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function distToSegment([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// Where a point sits relative to an area.
// status: "inside", "edge" (outside the outline but within the buffer) or "outside".
// distanceM: meters to the nearest edge, 0 when inside.
export function locate(lat, lng, area = GAME_AREA, bufferM = BUFFER_M) {
  const origin = area[0];
  const poly = area.map((p) => toXY(p, origin));
  const pt = toXY([lat, lng], origin);
  if (pointInPolygon(pt, poly)) return { status: 'inside', distanceM: 0 };
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) d = Math.min(d, distToSegment(pt, poly[i], poly[(i + 1) % poly.length]));
  return { status: d <= bufferM ? 'edge' : 'outside', distanceM: d };
}

// [[south, west], [north, east]] around an area, grown by a margin in meters.
export function boundsAround(area = GAME_AREA, marginM = BUFFER_M) {
  const lats = area.map((p) => p[0]);
  const lngs = area.map((p) => p[1]);
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const dLat = marginM / 111320;
  const dLng = marginM / (111320 * Math.cos(rad(midLat)));
  return [
    [Math.min(...lats) - dLat, Math.min(...lngs) - dLng],
    [Math.max(...lats) + dLat, Math.max(...lngs) + dLng],
  ];
}
