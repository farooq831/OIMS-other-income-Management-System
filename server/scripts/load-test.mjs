// Load test: 25 campus admins and 100 staff use the system together, all on a PRIVATE practice area ("load" schema of the
// TEST database). It never touches the real database or any other system. The API is started as its own process on
// 127.0.0.1:4290 so that the numbers are what users would feel.
//
//   node server/scripts/load-test.mjs [admins=25] [staffPerAdmin=4] [steadySeconds=60] [peakSeconds=30]
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [A = 25, S = 4, STEADY = 60, PEAK = 30] = process.argv.slice(2).map(Number);
const PORT = 4290;
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'Load-test-pass-2026';
const here = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(here, '..');
Object.assign(process.env, { NODE_ENV: 'test', DB_SCHEMA: 'load', BCRYPT_ROUNDS: '12', PORT: String(PORT) });

const { createDb, dropSchema, migrateLatest } = await import('../src/db/knex.js');
const { hashPassword } = await import('../src/services/auth.js');
const { config } = await import('../src/config.js');

// ---------- set up the practice area ----------
console.log(`Setting up ${A} admins and ${A * S} staff in schema "load" of ${config.db.database} ...`);
await dropSchema('load');
await migrateLatest('load');
const db = createDb({ role: 'migrator', schema: 'load' });
const hash = await hashPassword(PASSWORD);
const MODS = ['books', 'short', 'acca', 'scrap', 'cbe', 'canteen'];
const users = [];
await db('course_codes').insert([{ code: 'CS101', source: 'load' }]);
for (let i = 0; i < A; i++) {
  const [campus] = await db('campuses')
    .insert({
      code: `L${String(i).padStart(2, '0')}`,
      name: `Load Campus ${i}`,
      address: 'Load Road',
      phones: ['0300-0000000'],
    })
    .returning('*');
  const mod = MODS[i % MODS.length];
  const [admin] = await db('users')
    .insert({
      username: `la${i}`,
      full_name: `Load Admin ${i}`,
      role: 'campus_admin',
      campus_id: campus.id,
      password_hash: hash,
      must_change_password: false,
    })
    .returning('*');
  await db('users').where({ id: admin.id }).update({ team_id: admin.id });
  await db('user_modules').insert({ user_id: admin.id, module_key: mod });
  users.push({ username: admin.username, role: 'admin', mod, i });
  for (let s = 0; s < S; s++) {
    const [st] = await db('users')
      .insert({
        username: `ls${i}_${s}`,
        full_name: `Load Staff ${i} ${s}`,
        role: 'staff',
        campus_id: campus.id,
        team_id: admin.id,
        password_hash: hash,
        must_change_password: false,
      })
      .returning('*');
    await db('user_modules').insert({ user_id: st.id, module_key: mod });
    users.push({ username: st.username, role: 'staff', mod, i });
  }
}
const [acct] = await db('users')
  .insert({
    username: 'lacct',
    full_name: 'Load Accountant',
    role: 'accountant',
    password_hash: hash,
    must_change_password: false,
  })
  .returning('*');
await db('user_modules').insert(MODS.filter((m) => m !== 'books').map((k) => ({ user_id: acct.id, module_key: k })));
await db('user_modules').insert({ user_id: acct.id, module_key: 'books' }).onConflict().ignore();
users.push({ username: 'lacct', role: 'accountant', mod: 'books', i: -1 });

// ---------- start the real API as its own process ----------
const server = spawn(process.execPath, ['src/index.js'], {
  cwd: serverDir,
  env: { ...process.env, LOG_LEVEL: 'silent' },
  stdio: 'ignore',
});
const stopServer = () => server.kill();
process.on('exit', stopServer);
for (let t = 0; ; t++) {
  try {
    if ((await fetch(`${BASE}/api/health`)).ok) break;
  } catch {
    /* not up yet */
  }
  if (t > 100) throw new Error('The API did not start');
  await new Promise((r) => setTimeout(r, 200));
}

// ---------- measuring ----------
const stats = new Map(); // label -> { times: [], errors: Map(status -> n) }
const rec = (label, ms, status) => {
  const s = stats.get(label) ?? { times: [], errors: new Map() };
  stats.set(label, s);
  s.times.push(ms);
  if (status >= 400 || status === 0) s.errors.set(status, (s.errors.get(status) ?? 0) + 1);
};
const pct = (arr, p) => {
  const a = [...arr].sort((x, y) => x - y);
  return a.length ? a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))] : 0;
};
const phases = [];
function startPhase(name) {
  stats.clear();
  return { name, t0: Date.now(), stats };
}
function endPhase(ph) {
  phases.push({
    name: ph.name,
    seconds: (Date.now() - ph.t0) / 1000,
    stats: new Map([...stats].map(([k, v]) => [k, { times: [...v.times], errors: new Map(v.errors) }])),
  });
}

// A tiny browser: keeps cookies, sends the CSRF token.
function makeClient() {
  let cookie = '';
  let csrf = '';
  const jar = new Map();
  const take = (res) => {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const [k, ...v] = pair.split('=');
      if (v.join('=')) jar.set(k, v.join('='));
      else jar.delete(k);
    }
    cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  };
  async function call(name, method, url, body, form) {
    const t = performance.now();
    let status;
    let json = null;
    try {
      const headers = { Cookie: cookie };
      if (method !== 'GET') headers['X-CSRF-Token'] = csrf;
      let payload;
      if (form) payload = form;
      else if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
        payload = JSON.stringify(body);
      }
      const res = await fetch(BASE + url, { method, headers, body: payload, signal: AbortSignal.timeout(60000) });
      status = res.status;
      take(res);
      const type = res.headers.get('content-type') ?? '';
      if (type.includes('json')) json = await res.json();
      else await res.arrayBuffer();
    } catch {
      status = 0;
    }
    rec(name, performance.now() - t, status);
    return { status, json };
  }
  return {
    call,
    async login(username) {
      const a = await call('auth: csrf', 'GET', '/api/auth/csrf');
      csrf = a.json?.csrfToken ?? '';
      const r = await call('auth: login', 'POST', '/api/auth/login', { username, password: PASSWORD });
      if (r.status !== 200) return false;
      csrf = r.json.csrfToken;
      return true;
    },
  };
}

const rnd = (n) => crypto.randomInt(n);
const mobile = () => `03${crypto.randomInt(100000000, 999999999)}`;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');
const catalog = new Map(); // admin index -> { id }

// One unit of work for a person, according to the module they use.
async function work(c, u) {
  const m = u.mod;
  const roll = Math.random();
  if (m === 'books') {
    if (roll < 0.45)
      return c.call('books: save order', 'POST', '/api/orders', {
        idempotencyKey: crypto.randomUUID(),
        student: { vuId: `BC${crypto.randomInt(100000000, 999999999)}`, name: 'Load Student', phone: mobile() },
        lines: [{ courseCode: 'CS101', title: 'Introduction to Computing', pageRanges: '1-10, 5-15' }],
        payment: { method: 'cash' },
      });
    if (roll < 0.8) return c.call('books: order list', 'GET', '/api/orders?pageSize=25');
    return c.call('reports: daily', 'GET', '/api/reports/daily');
  }
  if (m === 'short') {
    if (roll < 0.45)
      return c.call('short: save booking', 'POST', '/api/short/bookings', {
        idempotencyKey: crypto.randomUUID(),
        student: {
          name: 'Load Student',
          fatherName: 'Load Father',
          dob: '2001-04-12',
          mobile: mobile(),
          address: 'House 5, Rawalpindi',
        },
        lines: [{ courseId: catalog.get(u.i), applyDiscount: false }],
        payment: { method: 'cash' },
      });
    if (roll < 0.8) return c.call('short: booking list', 'GET', '/api/short/bookings?pageSize=25');
    return c.call('reports: daily', 'GET', '/api/reports/daily?module=short');
  }
  if (m === 'acca') {
    if (roll < 0.45)
      return c.call('acca: save sale', 'POST', '/api/acca/bookings', {
        idempotencyKey: crypto.randomUUID(),
        student: { name: 'Load Student', fatherName: 'Load Father', mobile: mobile() },
        lines: [{ paperId: catalog.get(u.i) }],
        payment: { method: 'cash' },
      });
    if (roll < 0.8) return c.call('acca: sale list', 'GET', '/api/acca/bookings?pageSize=25');
    return c.call('reports: daily', 'GET', '/api/reports/daily?module=acca');
  }
  if (m === 'cbe') {
    if (roll < 0.45)
      return c.call('cbe: save registration', 'POST', '/api/cbe/bookings', {
        idempotencyKey: crypto.randomUUID(),
        student: { regNo: String(crypto.randomInt(1000000, 9999999)), name: 'Load Student' },
        lines: [{ paperId: catalog.get(u.i) }],
        payment: { method: 'cash' },
      });
    if (roll < 0.8) return c.call('cbe: list', 'GET', '/api/cbe/bookings?pageSize=25');
    return c.call('reports: daily', 'GET', '/api/reports/daily?module=cbe');
  }
  if (m === 'scrap') {
    if (roll < 0.45) {
      const form = new FormData();
      form.set(
        'data',
        JSON.stringify({
          idempotencyKey: crypto.randomUUID(),
          buyerName: 'Load Buyer',
          lines: [
            { itemName: 'Old chairs', amountPaisa: 1200000 },
            { itemName: 'Iron rods', amountPaisa: 450000 },
          ],
          payment: { method: 'cash' },
        }),
      );
      form.set('mail', new Blob([PDF], { type: 'application/pdf' }), 'mail.pdf');
      return c.call('scrap: save sale (with PDF)', 'POST', '/api/scrap/bookings', undefined, form);
    }
    if (roll < 0.8) return c.call('scrap: sale list', 'GET', '/api/scrap/bookings?pageSize=25');
    return c.call('reports: daily', 'GET', '/api/reports/daily?module=scrap');
  }
  return c.call('home', 'GET', '/api/auth/me');
}

// ---------- the health probe: is the API still quick for everyone while others are busy? ----------
let probing = true;
const probe = [];
(async () => {
  while (probing) {
    const t = performance.now();
    try {
      await fetch(`${BASE}/api/health`);
      probe.push(performance.now() - t);
    } catch {
      probe.push(60000);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
})();

// ---------- phase 1: the morning login storm ----------
const clients = new Map();
let ph = startPhase(`Login storm: ${users.length} people sign in at the same moment`);
await Promise.all(
  users.map(async (u) => {
    const c = makeClient();
    if (await c.login(u.username)) clients.set(u.username, c);
  }),
);
endPhase(ph);
console.log(`signed in: ${clients.size} of ${users.length}`);

// Admins add their catalogue (a short course, a paper) through the real API.
for (const u of users.filter((x) => x.role === 'admin')) {
  const c = clients.get(u.username);
  if (!c) continue;
  const tag = crypto.randomUUID().slice(0, 6);
  let r;
  if (u.mod === 'short')
    r = await c.call('setup', 'POST', '/api/short/courses', { name: `Course ${tag}`, pricePaisa: 500000 });
  if (u.mod === 'acca')
    r = await c.call('setup', 'POST', '/api/acca/papers', { name: `Notes ${tag}`, pricePaisa: 250000 });
  if (u.mod === 'cbe')
    r = await c.call('setup', 'POST', '/api/cbe/papers', { code: `P${tag}`, name: 'Paper', pricePaisa: 200000 });
  const made = r?.json?.course ?? r?.json?.paper;
  if (made) catalog.set(u.i, made.id);
}

// ---------- phase 2 and 3: everybody works ----------
async function run(name, seconds, thinkMs, who) {
  const ph = startPhase(name);
  const end = Date.now() + seconds * 1000;
  await Promise.all(
    who.map(async (u) => {
      const c = clients.get(u.username);
      if (!c) return;
      await new Promise((r) => setTimeout(r, rnd(2000)));
      while (Date.now() < end) {
        await work(c, u);
        if (thinkMs) await new Promise((r) => setTimeout(r, thinkMs / 2 + rnd(thinkMs)));
      }
    }),
  );
  endPhase(ph);
}
const workers = users.filter((u) => u.role !== 'accountant' && u.mod !== 'canteen');
await run(`Normal day: ${workers.length} people, one action every ~2-3 seconds`, STEADY, 2500, workers);
await run(`Peak rush: ${workers.length} people, no waiting between actions`, PEAK, 0, workers);

probing = false;
await new Promise((r) => setTimeout(r, 400));

// ---------- consistency checks ----------
const [{ count: orders }] = await db('orders').count();
const [{ count: payments }] = await db('payments').count();
const [{ sum: paid }] = await db('payments').sum('amount_paisa as sum');
const dupes = await db('orders').select('idempotency_key').groupBy('idempotency_key').havingRaw('count(*) > 1');
const modTables = ['short_bookings', 'acca_bookings', 'cbe_bookings', 'scrap_bookings'];
const counts = {};
for (const t of modTables) counts[t] = Number((await db(t).count())[0].count);
const dbConn = (await db.raw('select count(*)::int as n from pg_stat_activity where datname = ?', [config.db.database]))
  .rows[0].n;
const maxConn = (await db.raw('show max_connections')).rows[0].max_connections;

// ---------- report ----------
const line = (label, s) => {
  const total = s.times.length;
  const bad = [...s.errors].reduce((n, [, v]) => n + v, 0);
  return `  ${label.padEnd(32)} ${String(total).padStart(6)} req  p50 ${String(Math.round(pct(s.times, 50))).padStart(5)} ms  p95 ${String(Math.round(pct(s.times, 95))).padStart(5)} ms  p99 ${String(Math.round(pct(s.times, 99))).padStart(5)} ms  max ${String(Math.round(Math.max(0, ...s.times))).padStart(6)} ms  errors ${bad}${bad ? ' (' + [...s.errors].map(([k, v]) => `${k}:${v}`).join(',') + ')' : ''}`;
};
let report = `# Load test report\n\nPeople: ${A} admins, ${A * S} staff (${users.length} accounts). Real API process, real PostgreSQL, bcrypt rounds ${config.bcryptRounds}, machine ${os.cpus().length} CPU threads.\n`;
let totalReq = 0;
let totalErr = 0;
for (const p of phases) {
  report += `\n## ${p.name}\n\n\`\`\`\n`;
  let all = [];
  for (const [label, s] of [...p.stats].sort()) {
    report += line(label, s) + '\n';
    all = all.concat(s.times);
    totalReq += s.times.length;
    totalErr += [...s.errors].reduce((n, [, v]) => n + v, 0);
  }
  report += `  ${'-- all requests --'.padEnd(32)} ${String(all.length).padStart(6)} req  p50 ${Math.round(pct(all, 50))} ms  p95 ${Math.round(pct(all, 95))} ms  p99 ${Math.round(pct(all, 99))} ms  in ${p.seconds.toFixed(0)} s = ${(all.length / p.seconds).toFixed(1)} req/s\n\`\`\`\n`;
}
report += `\n## Was the system still quick for everyone? (a "ping" every 0.25 s during the whole test)\n\nPing p50 ${Math.round(pct(probe, 50))} ms, p95 ${Math.round(pct(probe, 95))} ms, p99 ${Math.round(pct(probe, 99))} ms, slowest ${Math.round(Math.max(...probe))} ms (${probe.length} pings)\n`;
report += `\n## Data check\n\n- Orders saved: ${orders}; payments: ${payments}; money taken: Rs ${(Number(paid) / 100).toLocaleString()}\n- Other modules: ${JSON.stringify(counts)}\n- Orders saved twice (same key): ${dupes.length}\n- Database connections open now: ${dbConn} of ${maxConn}\n- Requests: ${totalReq}; failed: ${totalErr}\n`;
console.log(report);
fs.writeFileSync(path.resolve(serverDir, '..', 'LOAD-TEST-REPORT.md'), report, 'utf8');

await db.destroy();
stopServer();
process.exit(0);
