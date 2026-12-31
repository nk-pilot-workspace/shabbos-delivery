import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { openStore, newCode, Refused } from './core.mjs';
import { mapsRoute } from './route.mjs';
import { seedSample } from './seed.mjs';

const env = process.env, local = env.LOCAL === '1', sample = env.SAMPLE === '1';
const file = env.DATA_FILE || (sample ? join(tmpdir(), 'shabbos-sample.db') : 'data/shabbos.db');
mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
const store = openStore(file);
if (!store.hasUsers()) {
  if (sample) {
    const code = env.SAMPLE_CODE || newCode();
    if (code.length < 8) throw Error('SAMPLE_CODE needs at least 8 characters');
    seedSample(store, code);
    console.log(env.SAMPLE_CODE ? 'Sample data ready.' : `Sample data ready. Every sample account uses the code ${code}`);
    console.log('Phones: coordinator 305-555-0100, Dina 305-555-0150, Eli 305-555-0151, Ari 305-555-0152');
  } else {
    const { ADMIN_PHONE, ADMIN_PASSWORD } = env;
    if (!ADMIN_PHONE || !ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12) throw Error('First start: set ADMIN_PHONE and ADMIN_PASSWORD (12 or more characters)');
    store.addUser({ name: env.ADMIN_NAME || 'Coordinator', phone: ADMIN_PHONE, is_coord: 1, is_driver: 0 }, ADMIN_PASSWORD);
  }
}

const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
  'X-Robots-Tag': 'noindex, nofollow', 'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https://tile.openstreetmap.org; frame-ancestors 'none'; object-src 'none'; base-uri 'none'" };
const send = (res, status, body, type = 'application/json', extra = {}) => {
  res.writeHead(status, { ...headers, 'Content-Type': `${type}; charset=utf-8`, ...extra });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};
const assets = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'],
  '/vendor/leaflet.js': ['vendor/leaflet.js', 'text/javascript'], '/vendor/leaflet.css': ['vendor/leaflet.css', 'text/css'],
  '/motion.js': ['motion.js', 'text/javascript'], '/vendor/gsap.js': ['../node_modules/gsap/dist/gsap.min.js', 'text/javascript'],
  '/vendor/scrolltrigger.js': ['../node_modules/gsap/dist/ScrollTrigger.min.js', 'text/javascript'] };
const hash = t => createHash('sha256').update(t ?? '').digest('hex');
const token = req => /(?:^|;\s*)sd=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
const cookie = (value, age) => `sd=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Strict${local ? '' : '; Secure'}`;
const readBody = async req => { let s = ''; for await (const c of req) { s += c; if (s.length > 300_000) throw new Refused('That is too large.'); } return JSON.parse(s || '{}'); };
const tries = new Map();
const limited = (key, max) => {
  const now = Date.now(); let t = tries.get(key);
  if (!t || t.until < now) tries.set(key, t = { n: 0, until: now + 3e5 });
  return ++t.n > max;
};
const listeners = new Map();
const tellEveryone = () => { for (const [res, t] of listeners) store.sessionUser(t) ? res.write('event: refresh\ndata: {}\n\n') : res.end(); };
setInterval(() => { for (const res of listeners.keys()) res.write(': beat\n\n'); }, 20_000).unref();

// Google Maps links are built only when the coordinator has allowed it.
function links(state, items) {
  if (state.settings.maps !== 'on') return null;
  const left = items.filter(d => ['scheduled', 'en_route'].includes(d.status));
  if (!left.length) return null;
  const start = left.some(d => !d.picked) && state.settings.warehouse_place ? [state.settings.warehouse_place] : [];
  const r = mapsRoute([...start, ...left.map(d => d.place || d.address)]);
  return r.error ? null : r;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), path = url.pathname;
  try {
    if (req.method === 'GET' && Object.hasOwn(assets, path)) return send(res, 200, await readFile(new URL(`public/${assets[path][0]}`, import.meta.url)), assets[path][1]);
    if (path === '/healthz') return send(res, 200, 'ok', 'text/plain');
    if (req.method === 'POST' && (req.headers['x-app'] !== '1' || req.headers['sec-fetch-site'] === 'cross-site')) return send(res, 403, { error: 'Request not allowed.' });
    if (req.method === 'POST' && path === '/api/login') {
      const { phone, code } = await readBody(req);
      const who = String(phone ?? '').replace(/\D/g, '');
      if (limited(`p:${who}`, 8) || limited(`i:${req.socket.remoteAddress}`, 60)) return send(res, 429, { error: 'Too many tries. Wait five minutes.' });
      const user = store.login(phone, code);
      if (!user) return send(res, 401, { error: 'Phone or code not recognized.' });
      tries.delete(`p:${who}`);
      const t = randomBytes(32).toString('base64url'), age = user.is_coord ? 12 * 3600 : 30 * 86400;
      store.startSession(hash(t), user.id, Date.now() + age * 1000);
      return send(res, 200, { ok: true }, 'application/json', { 'Set-Cookie': cookie(t, age) });
    }
    const key = hash(token(req)), user = store.sessionUser(key);
    if (!user) return send(res, 401, { error: 'Please sign in.' });
    if (req.method === 'POST' && path === '/api/logout') { store.endSession(key); return send(res, 200, { ok: true }, 'application/json', { 'Set-Cookie': cookie('', 0) }); }
    if (req.method === 'GET' && path === '/api/events') {
      if (listeners.size >= 500) return send(res, 429, { error: 'Too many connections.' });
      res.writeHead(200, { ...headers, 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
      res.write('retry: 3000\n\n'); listeners.set(res, key); res.on('close', () => listeners.delete(res)); return;
    }
    if (req.method === 'GET' && path === '/api/state') {
      const state = store.read(user, url.searchParams.get('week'), url.searchParams.get('view'));
      state.routes = {};
      if (state.view === 'driver') { if (state.vote === 'yes' || state.vote === 'wed') state.routes.me = links(state, state.deliveries); }
      else for (const u of state.users) state.routes[u.id] = links(state, state.deliveries.filter(d => d.driver_id === u.id && d.status !== 'skipped'));
      return send(res, 200, state);
    }
    if (req.method === 'POST' && path === '/api/do') {
      const { cmd, args } = await readBody(req);
      const result = store.run(user, cmd, args);
      if (cmd !== 'importPreview') tellEveryone();
      return send(res, 200, { ok: true, ...result });
    }
    if (req.method === 'GET' && path === '/api/backup' && user.is_coord) {
      const copy = join(tmpdir(), `backup-${randomBytes(8).toString('hex')}.db`);
      try {
        store.db.prepare('vacuum into ?').run(copy);
        return send(res, 200, await readFile(copy), 'application/octet-stream', { 'Content-Disposition': 'attachment; filename="shabbos-backup.db"' });
      } finally { await rm(copy, { force: true }); }
    }
    return send(res, 404, { error: 'Not found.' });
  } catch (e) {
    if (!(e instanceof Refused)) console.error('Request failed:', e.message);
    if (!res.headersSent) send(res, e instanceof Refused ? 409 : 500, { error: e instanceof Refused ? e.message : 'Something went wrong. Try again.' });
  }
});
server.listen(Number(env.PORT ?? 3000), local ? '127.0.0.1' : '0.0.0.0', () => console.log(`Ready on port ${server.address().port}`));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { store.db.close(); process.exit(0); });
