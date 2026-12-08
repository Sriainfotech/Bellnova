import fs from 'node:fs';
export const BASE = process.env.API ?? 'http://localhost:3000/api/v1';
if (!new URL(BASE).hostname.match(/^(localhost|127\.0\.0\.1)$/))
  throw new Error('local-world refuses to run against anything but localhost');
export const CODE = process.env.DEV_OTP_CODE ?? '246810';
const STATE_FILE = new URL('./state.json', import.meta.url);
export const state = fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) : {};
export const save = () => fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 1));
/** Runs fn once; later runs reuse the saved result. */
export async function once(key, fn) {
  if (state[key] !== undefined) return state[key];
  state[key] = (await fn()) ?? true;
  save();
  return state[key];
}
const tokens = new Map();
export async function login(phone) {
  await raw('POST', '/auth/otp/request', null, { phone });
  const r = await raw('POST', '/auth/otp/verify', null, { phone, code: CODE, deviceName: 'local-seed' });
  if (r.status !== 200) throw new Error(`login ${phone}: ${r.status} ${JSON.stringify(r.body)}`);
  tokens.set(phone, r.body.accessToken);
  return r.body.accessToken;
}
async function raw(method, path, token, body, headers = {}, form) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined && body !== null) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(BASE + path, { method, headers: h, body: payload });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}
let n = 0;
export const idem = () => `seed-${Date.now()}-${++n}-${Math.random().toString(36).slice(2, 8)}`;
/** who = phone. Expects 2xx unless `allow` lists other statuses. */
export async function api(who, method, path, { body, headers, allow = [], form } = {}) {
  if (!tokens.has(who)) await login(who);
  let r = await raw(method, path, tokens.get(who), body, headers, form);
  if (r.status === 401) { await login(who); r = await raw(method, path, tokens.get(who), body, headers, form); }
  if ((r.status < 200 || r.status >= 300) && !allow.includes(r.status))
    throw new Error(`${method} ${path} as ${who} -> ${r.status} ${JSON.stringify(r.body)}`);
  return r;
}
export const get = (who, path, o) => api(who, 'GET', path, o).then((r) => r.body);
export const post = (who, path, body, o = {}) => api(who, 'POST', path, { ...o, body });
export const put = (who, path, body, o = {}) => api(who, 'PUT', path, { ...o, body });
export const patch = (who, path, body, o = {}) => api(who, 'PATCH', path, { ...o, body });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function today(offsetDays = 0) {
  const d = new Date(Date.now() + 5.5 * 3600e3 + offsetDays * 86400e3);
  return d.toISOString().slice(0, 10);
}
export const log = (...a) => console.log(...a);
