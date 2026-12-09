// The phone's identity: a public id and a secret token, kept in this browser only.
const KEY = 'assassin.identity';

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function getIdentity() {
  try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; }
}
export function getToken() { return getIdentity()?.token || null; }
export function setIdentity({ id, token }) { localStorage.setItem(KEY, JSON.stringify({ id, token })); }
export function clearIdentity() { localStorage.removeItem(KEY); }

// GET when body is undefined, POST otherwise. Network failures throw TypeError.
export async function api(path, body) {
  const headers = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(path, body === undefined
    ? { headers, cache: 'no-store' }
    : { method: 'POST', headers, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || 'Something went wrong. Try again.');
  return data;
}
