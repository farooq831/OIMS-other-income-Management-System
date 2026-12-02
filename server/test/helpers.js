import crypto from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createDb } from '../src/db/knex.js';

export { PASSWORD } from './globalSetup.js';

export function makeContext(options = {}) {
  const db = createDb({ role: 'app' });
  const app = createApp({ db, ...options });
  return { db, app };
}

// Session cookies are "Secure", so supertest will not send them back over plain http by itself.
// We carry them by hand, the way a browser would over HTTPS.
const cookiesFrom = (res) =>
  (res.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]).filter((c) => !c.endsWith('='));

export async function anonymous(app) {
  const res = await request(app).get('/api/auth/csrf');
  const cookies = cookiesFrom(res);
  return client(app, cookies.join('; '), res.body.csrfToken);
}

export async function login(app, username, password) {
  const anon = await anonymous(app);
  const res = await anon.post('/api/auth/login', { username, password });
  if (res.status !== 200) throw new Error(`Login as ${username} failed: ${res.status} ${JSON.stringify(res.body)}`);
  return client(app, cookiesFrom(res).join('; '), res.body.csrfToken, res.body.user);
}

function client(app, cookie, csrf, user) {
  const send = (method) => (url, body) => {
    let req = request(app)[method](url).set('Cookie', cookie);
    if (method !== 'get') req = req.set('X-CSRF-Token', csrf);
    return body === undefined ? req : req.send(body);
  };
  return {
    cookie,
    csrf,
    user,
    get: send('get'),
    post: send('post'),
    put: send('put'),
    patch: send('patch'),
    delete: send('delete'),
    // For multipart uploads.
    raw: (method, url) => request(app)[method](url).set('Cookie', cookie).set('X-CSRF-Token', csrf),
  };
}

export const newOrder = (overrides = {}) => ({
  idempotencyKey: crypto.randomUUID(),
  student: { vuId: `BC${crypto.randomInt(100000000, 999999999)}`, name: 'Test Student', phone: '03001234567' },
  lines: [{ courseCode: 'CS101', title: 'Introduction to Computing', pageRanges: '1-10, 5-15' }],
  payment: { method: 'cash' },
  ...overrides,
});

// supertest parser for downloads such as Excel files: keep the raw bytes.
export const binary = (res, done) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => done(null, Buffer.concat(chunks)));
};

// A valid 1x1 PNG.
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);
