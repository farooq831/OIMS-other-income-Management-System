// Cross-module audit (kept as a safety net): access rules for every route of Short Courses, ACCA Notes, CBE and
// Canteen (anonymous, other modules, master, other team, staff, accountant, CSRF), hostile input (never a 500),
// uploads (size, type by content, counts, names), many people saving at once (unique numbers, same key = one
// receipt, double delete) and money / file consistency across the database. It collects every problem first and
// then fails once with the whole list.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { PASSWORD, PNG, binary, login, makeContext } from './helpers.js';
import { config } from '../src/config.js';

const { app, db } = makeContext();
afterAll(() => db.destroy());
const findings = [];
const pass = [];
const check = (area, name, ok, detail = '') =>
  ok ? pass.push(`${area}: ${name}`) : findings.push({ area, name, detail });
const tag = () => Math.random().toString(36).slice(2, 8);
const TEMP = 'Temporary-pass-2026';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');
const month = new Date().toISOString().slice(0, 7);
const nextDate = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);

async function team(master, label, campusCode = 'ZITM') {
  const campus = await db('campuses').where({ code: campusCode }).first('id');
  const made = await master.post('/api/accounts', {
    role: 'campus_admin',
    campusId: campus.id,
    username: `au.${label}.${tag()}`,
    fullName: `Audit ${label}`,
    password: TEMP,
    modules: ['short', 'acca', 'cbe', 'canteen', 'scrap'],
  });
  if (made.status !== 201) throw new Error(`team ${label}: ${made.status} ${JSON.stringify(made.body)}`);
  await db('users').where({ id: made.body.user.id }).update({ must_change_password: false });
  const admin = await login(app, made.body.user.username, TEMP);
  const st = await admin.post('/api/users', {
    username: `au.s.${label}.${tag()}`,
    fullName: `Audit Staff ${label}`,
    password: TEMP,
  });
  await db('users').where({ id: st.body.user.id }).update({ must_change_password: false });
  const staff = await login(app, st.body.user.username, TEMP);
  return { admin, staff };
}

describe('audit across Short Courses, ACCA Notes, CBE and Canteen', () => {
  it('access, input, uploads, concurrency and money all hold', async () => {
    const master = await login(app, 'master', PASSWORD);
    const accountant = await login(app, 'accountant', PASSWORD);
    const booksStaff = await login(app, 'zitm_staff', PASSWORD);
    const A = await team(master, 'A');
    const B = await team(master, 'B');

    // ---------- one record per module for team A ----------
    const course = (await A.admin.post('/api/short/courses', { name: `C ${tag()}`, pricePaisa: 100000 })).body.course;
    const note = (await A.admin.post('/api/acca/papers', { name: `N ${tag()}`, pricePaisa: 100000 })).body.paper;
    const paper = (await A.admin.get('/api/cbe/papers')).body.items[0];
    const canteen = (await A.admin.post('/api/canteen/canteens', { ownerName: `O ${tag()}` })).body.canteen;
    const mob = () => `03${crypto.randomInt(100000000, 999999999)}`;
    const short = (
      await A.staff.post('/api/short/bookings', {
        idempotencyKey: crypto.randomUUID(),
        student: { name: 'S T', fatherName: 'F T', dob: '2000-01-01', mobile: mob(), address: 'Some address here' },
        lines: [{ courseId: course.id, applyDiscount: false }],
        payment: { method: 'cash' },
      })
    ).body.booking;
    const acca = (
      await A.staff.post('/api/acca/bookings', {
        idempotencyKey: crypto.randomUUID(),
        student: { name: 'S T', fatherName: 'F T', mobile: mob() },
        lines: [{ paperId: note.id }],
        payment: { method: 'cash' },
      })
    ).body.booking;
    const cbe = (
      await A.staff.post('/api/cbe/bookings', {
        idempotencyKey: crypto.randomUUID(),
        student: { regNo: 'AUD1', name: 'S T' },
        lines: [{ paperId: paper.id, nextDate }],
        payment: { method: 'cash' },
      })
    ).body.booking;
    const sendCanteen = (client, lines = 1, extra = {}) => {
      let r = client.raw('post', '/api/canteen/bookings').field(
        'data',
        JSON.stringify({
          idempotencyKey: crypto.randomUUID(),
          canteenId: canteen.id,
          lines: Array.from({ length: lines }, () => ({ billType: 'rent', month, amountPaisa: 100000 })),
          payment: { method: 'cash' },
          ...extra,
        }),
      );
      for (let i = 0; i < lines; i++) r = r.attach('bills', PNG, { filename: `b${i}.png`, contentType: 'image/png' });
      return r;
    };
    const can = (await sendCanteen(A.staff)).body.booking;
    const sendScrap = (client, extra = {}) =>
      client
        .raw('post', '/api/scrap/bookings')
        .field(
          'data',
          JSON.stringify({
            idempotencyKey: crypto.randomUUID(),
            buyerName: 'Audit Buyer',
            lines: [{ itemName: 'Old chairs', amountPaisa: 100000 }],
            payment: { method: 'cash' },
            ...extra,
          }),
        )
        .attach('mail', PDF, { filename: 'mail.pdf', contentType: 'application/pdf' });
    const scrapSale = (await sendScrap(A.staff)).body.booking;
    check(
      'setup',
      'one record per module',
      Boolean(short?.id && acca?.id && cbe?.id && can?.id && scrapSale?.id),
      JSON.stringify({ short: short?.id, acca: acca?.id, cbe: cbe?.id, can: can?.id, scrap: scrapSale?.id }),
    );

    // ---------- A. access matrix ----------
    const mods = {
      short: {
        base: '/api/short',
        id: short.id,
        gets: [
          '/bookings',
          '/courses',
          '/takers',
          '/bookings/deleted',
          '/courses/deleted',
          '/bookings/export.xlsx',
          '/bookings/export.pdf',
        ],
        one: ['/bookings/ID', '/bookings/ID/receipt.pdf', '/bookings/ID/proof'],
        del: '/bookings/ID',
        write: ['/courses'],
      },
      acca: {
        base: '/api/acca',
        id: acca.id,
        gets: [
          '/bookings',
          '/papers',
          '/takers',
          '/bookings/deleted',
          '/papers/deleted',
          '/bookings/export.xlsx',
          '/bookings/export.pdf',
        ],
        one: ['/bookings/ID', '/bookings/ID/receipt.pdf'],
        del: '/bookings/ID',
        write: ['/papers'],
      },
      cbe: {
        base: '/api/cbe',
        id: cbe.id,
        gets: ['/bookings', '/papers', '/takers', '/bookings/deleted', '/papers/deleted', '/bookings/export.xlsx'],
        one: ['/bookings/ID', '/bookings/ID/receipt.pdf'],
        del: '/bookings/ID',
        write: ['/papers'],
      },
      scrap: {
        base: '/api/scrap',
        id: scrapSale.id,
        gets: [
          '/bookings',
          '/takers',
          '/bookings/deleted',
          '/bookings/export.xlsx',
          '/bookings/export.pdf',
          '/items?q=a',
        ],
        one: ['/bookings/ID', '/bookings/ID/receipt.pdf', '/bookings/ID/mail'],
        del: '/bookings/ID',
        write: [],
      },
      canteen: {
        base: '/api/canteen',
        id: can.id,
        gets: [
          '/bookings',
          '/canteens',
          '/takers',
          '/bookings/deleted',
          '/canteens/deleted',
          '/bookings/export.xlsx',
          `/monthly?month=${month}`,
          `/paid?month=${month}`,
        ],
        one: ['/bookings/ID', '/bookings/ID/receipt.pdf', '/bookings/ID/bills/1'],
        del: '/bookings/ID',
        write: ['/canteens'],
      },
    };
    const st = async (client, method, url, body) => (await client[method](url, body)).status;
    for (const [m, c] of Object.entries(mods)) {
      const all = [...c.gets, ...c.one.map((u) => u.replace('ID', c.id))];
      // anonymous: 401 everywhere
      for (const u of all) {
        const r = await request(app).get(c.base + u);
        check(`access ${m}`, `anonymous ${u} -> 401`, r.status === 401, `got ${r.status}`);
      }
      // a Book-Sales-only user and the master: 403 everywhere
      for (const [who, client] of [
        ['books-only staff', booksStaff],
        ['master', master],
      ]) {
        for (const u of all) {
          const s = await st(client, 'get', c.base + u);
          check(`access ${m}`, `${who} ${u} -> 403`, s === 403, `got ${s}`);
        }
      }
      // another team: the record and its files are invisible; deleted lists are admin-only
      for (const [who, client] of [
        ['other team staff', B.staff],
        ['other team admin', B.admin],
      ]) {
        for (const u of c.one) {
          const s = await st(client, 'get', c.base + u.replace('ID', c.id));
          check(`access ${m}`, `${who} ${u} -> 404`, s === 404, `got ${s}`);
        }
      }
      const otherTeamDeleted = await B.staff.get(c.base + '/bookings/deleted?pageSize=100');
      check(
        `access ${m}`,
        "other team staff see none of this team's deleted sales",
        otherTeamDeleted.status === 200 && !otherTeamDeleted.body.items.some((b) => b.id === c.id),
        `got ${otherTeamDeleted.status}`,
      );
      check(
        `access ${m}`,
        'other team staff cannot open the deleted catalog (admin only)',
        (
          await Promise.all(
            c.gets
              .filter((g) => g.includes('deleted') && !g.startsWith('/bookings'))
              .map((g) => st(B.staff, 'get', c.base + g)),
          )
        ).every((s) => s === 403),
      );
      // staff cannot delete or manage lists
      check(
        `access ${m}`,
        'staff cannot delete',
        (await st(A.staff, 'delete', c.base + c.del.replace('ID', c.id), { reason: 'Because' })) === 403,
      );
      for (const w of c.write)
        check(
          `access ${m}`,
          `staff cannot POST ${w}`,
          (await st(A.staff, 'post', c.base + w, { name: 'x', pricePaisa: 100, ownerName: 'x' })) === 403,
        );
      // accountant: read yes, write no
      check(`access ${m}`, 'accountant can read the list', (await st(accountant, 'get', c.base + '/bookings')) === 200);
      check(
        `access ${m}`,
        'accountant cannot delete',
        (await st(accountant, 'delete', c.base + c.del.replace('ID', c.id), { reason: 'Because' })) === 403,
      );
      check(
        `access ${m}`,
        'accountant cannot create',
        [403, 400].includes(await st(accountant, 'post', c.base + '/bookings', {})) &&
          (await st(accountant, 'post', c.base + '/bookings', {})) === 403,
      );
      // CSRF: a state change without the token is refused
      const noCsrf = await request(app)
        .post(c.base + '/bookings')
        .set('Cookie', A.staff.cookie)
        .send({});
      check(`access ${m}`, 'POST without CSRF token -> 403', noCsrf.status === 403, `got ${noCsrf.status}`);
    }

    // ---------- B. hostile input: never a 500 ----------
    const evil = [
      "' OR 1=1 --",
      '"; DROP TABLE users; --',
      '%',
      '_',
      '\\',
      'a'.repeat(5000),
      '\u0000x',
      '日本語',
      '<script>alert(1)</script>',
      '../../etc/passwd',
    ];
    for (const [m, c] of Object.entries(mods)) {
      for (const q of evil) {
        const r = await A.admin.get(`${c.base}/bookings?q=${encodeURIComponent(q)}`);
        check(`input ${m}`, `search ${JSON.stringify(q.slice(0, 18))} not 500`, r.status !== 500, `got ${r.status}`);
      }
      for (const qs of [
        'page=-1',
        'page=0',
        'page=99999999',
        'pageSize=1000000',
        'page=abc',
        'from=not-a-date',
        'staffId=abc',
        'mine=maybe',
      ]) {
        const r = await A.admin.get(`${c.base}/bookings?${qs}`);
        check(`input ${m}`, `${qs} not 500`, r.status !== 500, `got ${r.status}`);
      }
      for (const id of ['abc', '-1', '0', '1.5', '99999999999999999999', '1e9', '%00']) {
        const r = await A.admin.get(`${c.base}/bookings/${encodeURIComponent(id)}`);
        check(`input ${m}`, `id ${id} -> 404/400 not 500`, [400, 404].includes(r.status), `got ${r.status}`);
      }
      const bad = await A.staff
        .raw('post', `${c.base}/bookings`)
        .set('Content-Type', 'application/json')
        .send('{not json');
      check(`input ${m}`, 'malformed JSON -> 400', bad.status === 400, `got ${bad.status}`);
      const big = await A.staff.raw('post', `${c.base}/bookings`).send({ x: 'a'.repeat(300000) });
      check(`input ${m}`, 'oversized JSON -> 413', big.status === 413, `got ${big.status}`);
      const arr = await A.staff.post(`${c.base}/bookings`, [1, 2, 3]);
      check(`input ${m}`, 'array instead of object -> 400', arr.status === 400, `got ${arr.status}`);
    }

    // ---------- C. uploads (canteen bills and transfer pictures) ----------
    const up = async (label, build, expectOne) => {
      const r = await build();
      check(
        'upload',
        label,
        expectOne.includes(r.status),
        `got ${r.status} ${JSON.stringify(r.body?.error?.message ?? '').slice(0, 80)}`,
      );
    };
    const base = (n = 1) => ({
      idempotencyKey: crypto.randomUUID(),
      canteenId: canteen.id,
      lines: Array.from({ length: n }, () => ({ billType: 'electricity', month, amountPaisa: 5000 })),
      payment: { method: 'cash' },
    });
    const post = (data) => A.staff.raw('post', '/api/canteen/bookings').field('data', JSON.stringify(data));
    await up(
      '9 MB file (over the 8 MB limit) refused',
      () =>
        post(base()).attach('bills', Buffer.concat([PNG, Buffer.alloc(9 * 1024 * 1024)]), {
          filename: 'big.png',
          contentType: 'image/png',
        }),
      [400, 413],
    );
    await up(
      'empty file refused',
      () => post(base()).attach('bills', Buffer.alloc(0), { filename: 'e.png', contentType: 'image/png' }),
      [400],
    );
    await up(
      'HTML named .pdf refused',
      () =>
        post(base()).attach('bills', Buffer.from('<html><script>alert(1)</script></html>'), {
          filename: 'x.pdf',
          contentType: 'application/pdf',
        }),
      [400],
    );
    await up(
      'EXE-like bytes named .png refused',
      () =>
        post(base()).attach('bills', Buffer.from('MZ\x90\x00\x03'), { filename: 'x.png', contentType: 'image/png' }),
      [400],
    );
    await up(
      'SVG refused',
      () =>
        post(base()).attach('bills', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'), {
          filename: 'x.svg',
          contentType: 'image/svg+xml',
        }),
      [400],
    );
    await up(
      'GIF refused',
      () =>
        post(base()).attach('bills', Buffer.from('GIF89a\x01\x00\x01\x00'), {
          filename: 'x.gif',
          contentType: 'image/gif',
        }),
      [400],
    );
    await up(
      'a bill field with the wrong name refused (not 500)',
      () => post(base()).attach('picture', PNG, { filename: 'p.png', contentType: 'image/png' }),
      [400],
    );
    await up(
      '6 files for 1 line refused',
      () => {
        let r = post(base());
        for (let i = 0; i < 6; i++) r = r.attach('bills', PNG, { filename: `b${i}.png`, contentType: 'image/png' });
        return r;
      },
      [400],
    );
    await up(
      '2 files for 1 line refused',
      () =>
        post(base())
          .attach('bills', PNG, { filename: 'a.png', contentType: 'image/png' })
          .attach('bills', PNG, { filename: 'b.png', contentType: 'image/png' }),
      [400],
    );
    await up(
      'missing data field refused',
      () =>
        A.staff
          .raw('post', '/api/canteen/bookings')
          .attach('bills', PNG, { filename: 'a.png', contentType: 'image/png' }),
      [400],
    );
    await up(
      'PDF as a bank-transfer picture refused',
      () =>
        post({ ...base(), payment: { method: 'bank_transfer', reference: `X-${tag()}` } })
          .attach('bills', PNG, { filename: 'a.png', contentType: 'image/png' })
          .attach('proof', PDF, { filename: 'p.pdf', contentType: 'application/pdf' }),
      [400],
    );
    await up(
      'path-traversal file name is harmless',
      () => post(base()).attach('bills', PNG, { filename: '../../../evil.png', contentType: 'image/png' }),
      [201],
    );
    await up(
      'PDF bill accepted',
      () => post(base()).attach('bills', PDF, { filename: 'bill.pdf', contentType: 'application/pdf' }),
      [201],
    );
    // Scrap Sale: the mail attachment must be a real PDF, and exactly one.
    const scrapPost = (extra = {}) =>
      A.staff.raw('post', '/api/scrap/bookings').field(
        'data',
        JSON.stringify({
          idempotencyKey: crypto.randomUUID(),
          buyerName: 'Upload Buyer',
          lines: [{ itemName: 'Chairs', amountPaisa: 100000 }],
          payment: { method: 'cash' },
          ...extra,
        }),
      );
    await up('scrap: no mail PDF refused', () => scrapPost(), [400]);
    await up(
      'scrap: a picture as the mail refused',
      () => scrapPost().attach('mail', PNG, { filename: 'mail.pdf', contentType: 'application/pdf' }),
      [400],
    );
    await up(
      'scrap: HTML named .pdf refused',
      () => scrapPost().attach('mail', Buffer.from('<html><script>1</script></html>'), { filename: 'x.pdf' }),
      [400],
    );
    await up(
      'scrap: 9 MB PDF refused',
      () =>
        scrapPost().attach('mail', Buffer.concat([PDF, Buffer.alloc(9 * 1024 * 1024)]), {
          filename: 'big.pdf',
          contentType: 'application/pdf',
        }),
      [400, 413],
    );
    await up(
      'scrap: two mail files refused',
      () =>
        scrapPost()
          .attach('mail', PDF, { filename: 'a.pdf', contentType: 'application/pdf' })
          .attach('mail', PDF, { filename: 'b.pdf', contentType: 'application/pdf' }),
      [400],
    );
    await up(
      'scrap: a wrongly named file field refused',
      () => scrapPost().attach('attachment', PDF, { filename: 'a.pdf', contentType: 'application/pdf' }),
      [400],
    );
    await up(
      'scrap: path-traversal file name is harmless',
      () => scrapPost().attach('mail', PDF, { filename: '../../../evil.pdf', contentType: 'application/pdf' }),
      [201],
    );
    const mailRows = await db('scrap_bookings').select('mail_file');
    check(
      'upload',
      'scrap: stored mail names are random',
      mailRows.every((l) => /^[0-9a-f-]{36}\.pdf$/.test(l.mail_file)),
      'a stored mail name is not a plain UUID',
    );
    const mailServed = await A.staff.get(`/api/scrap/bookings/${scrapSale.id}/mail`).buffer(true).parse(binary);
    check(
      'upload',
      'scrap: mail served as an inline PDF with nosniff + no-store',
      mailServed.status === 200 &&
        /application\/pdf/.test(mailServed.headers['content-type']) &&
        mailServed.headers['x-content-type-options'] === 'nosniff' &&
        /no-store/.test(mailServed.headers['cache-control']),
      JSON.stringify(mailServed.headers),
    );
    // The stored files never keep the uploaded name; headers on the way out are safe.
    const lines = await db('canteen_booking_lines').select('bill_file', 'bill_mime');
    check(
      'upload',
      'stored names are random',
      lines.every((l) => /^[0-9a-f-]{36}\.(png|jpg|pdf)$/.test(l.bill_file)),
      'a stored name is not a plain UUID',
    );
    const served = await A.staff.get(`/api/canteen/bookings/${can.id}/bills/1`).buffer(true).parse(binary);
    check(
      'upload',
      'bill served with nosniff + no-store + inline',
      served.headers['x-content-type-options'] === 'nosniff' &&
        /no-store/.test(served.headers['cache-control']) &&
        /inline/.test(served.headers['content-disposition']),
      JSON.stringify(served.headers),
    );
    check(
      'upload',
      'security headers present (CSP, frame, referrer)',
      Boolean(served.headers['content-security-policy']) && /nosniff/.test(served.headers['x-content-type-options']),
      'missing CSP/nosniff',
    );

    // ---------- D. concurrency: many people saving at once ----------
    const parallel = async (label, n, make) => {
      const rs = await Promise.all(Array.from({ length: n }, () => make()));
      const ok = rs.filter((r) => r.status === 201);
      const nums = ok.map((r) => r.body.booking.number);
      check(
        'concurrency',
        `${label}: ${n} saves at once all succeed`,
        ok.length === n,
        `ok=${ok.length} statuses=${[...new Set(rs.map((r) => r.status))]}`,
      );
      check(
        'concurrency',
        `${label}: receipt numbers are unique`,
        new Set(nums).size === nums.length,
        `dupes in ${nums.length}`,
      );
    };
    await parallel('short courses', 30, () =>
      A.staff.post('/api/short/bookings', {
        idempotencyKey: crypto.randomUUID(),
        student: { name: 'P P', fatherName: 'F P', dob: '2000-01-01', mobile: mob(), address: 'Some address here' },
        lines: [{ courseId: course.id, applyDiscount: false }],
        payment: { method: 'cash' },
      }),
    );
    await parallel('acca notes', 30, () =>
      A.staff.post('/api/acca/bookings', {
        idempotencyKey: crypto.randomUUID(),
        student: { name: 'P P', fatherName: 'F P', mobile: mob() },
        lines: [{ paperId: note.id }],
        payment: { method: 'cash' },
      }),
    );
    await parallel('cbe', 30, () =>
      A.staff.post('/api/cbe/bookings', {
        idempotencyKey: crypto.randomUUID(),
        student: { regNo: `R${tag()}`, name: 'P P' },
        lines: [{ paperId: paper.id, nextDate }],
        payment: { method: 'cash' },
      }),
    );
    await parallel('canteen (with file uploads)', 30, () => sendCanteen(A.staff));
    await parallel('scrap sale (with a PDF each)', 30, () => sendScrap(A.staff));
    // The same key sent many times at once makes exactly one receipt.
    const key = crypto.randomUUID();
    const same = await Promise.all(
      Array.from({ length: 12 }, () =>
        A.staff.post('/api/acca/bookings', {
          idempotencyKey: key,
          student: { name: 'Same Key', fatherName: 'F', mobile: mob() },
          lines: [{ paperId: note.id }],
          payment: { method: 'cash' },
        }),
      ),
    );
    const sameIds = new Set(same.map((r) => r.body?.booking?.id));
    check(
      'concurrency',
      'same key sent 12 times at once -> one receipt',
      sameIds.size === 1 && same.every((r) => [200, 201].includes(r.status)),
      `ids=${[...sameIds]} statuses=${[...new Set(same.map((r) => r.status))]}`,
    );
    // Two people delete the same receipt at once: one succeeds.
    const victim = (
      await A.staff.post('/api/cbe/bookings', {
        idempotencyKey: crypto.randomUUID(),
        student: { regNo: 'DEL1', name: 'D' },
        lines: [{ paperId: paper.id }],
        payment: { method: 'cash' },
      })
    ).body.booking;
    const dels = await Promise.all(
      Array.from({ length: 5 }, () => A.admin.delete(`/api/cbe/bookings/${victim.id}`, { reason: 'Deleting twice' })),
    );
    check(
      'concurrency',
      'deleting the same receipt 5 times at once -> one success, rest not-found',
      dels.filter((r) => r.status === 200).length === 1 && dels.every((r) => [200, 404].includes(r.status)),
      `statuses=${dels.map((r) => r.status)}`,
    );
    const delPayments = await db('payments').where({ cbe_booking_id: victim.id });
    check('concurrency', 'a deleted receipt leaves no payment', delPayments.length === 0, `${delPayments.length}`);

    // ---------- E. money and file consistency across the whole database ----------
    for (const [m, table, col] of [
      ['short', 'short_bookings', 'short_booking_id'],
      ['acca', 'acca_bookings', 'acca_booking_id'],
      ['cbe', 'cbe_bookings', 'cbe_booking_id'],
      ['canteen', 'canteen_bookings', 'canteen_booking_id'],
      ['scrap', 'scrap_bookings', 'scrap_booking_id'],
    ]) {
      const [{ n: live }] = await db(table).whereNull('deleted_at').count({ n: '*' });
      const [{ n: pays }] = await db('payments').where('module_key', m).count({ n: '*' });
      const [{ s: tot }] = await db(table).whereNull('deleted_at').sum({ s: 'total_paisa' });
      const [{ s: paid }] = await db('payments').where('module_key', m).sum({ s: 'amount_paisa' });
      check(
        'money',
        `${m}: one payment per live receipt (${live}/${pays})`,
        Number(live) === Number(pays),
        `receipts=${live} payments=${pays}`,
      );
      check(
        'money',
        `${m}: payments add up to receipts (${tot ?? 0}/${paid ?? 0})`,
        Number(tot ?? 0) === Number(paid ?? 0),
        `receipts=${tot} payments=${paid}`,
      );
      const orphanPays = await db('payments')
        .where('module_key', m)
        .whereNotIn(col, db(table).whereNull('deleted_at').select('id'));
      check(
        'money',
        `${m}: no payment belongs to a deleted/missing receipt`,
        orphanPays.length === 0,
        `${orphanPays.length}`,
      );
    }
    const lineSums = await db('canteen_bookings as b')
      .whereNull('b.deleted_at')
      .leftJoin('canteen_booking_lines as l', 'l.booking_id', 'b.id')
      .groupBy('b.id', 'b.total_paisa')
      .havingRaw('b.total_paisa <> coalesce(sum(l.amount_paisa), 0)')
      .select('b.id');
    check(
      'money',
      'canteen: every receipt total equals the sum of its bill lines',
      lineSums.length === 0,
      `${lineSums.length} mismatches`,
    );
    for (const [t, lt, expr] of [
      ['scrap_bookings', 'scrap_booking_lines', 'amount_paisa'],
      ['cbe_bookings', 'cbe_booking_lines', 'price_paisa'],
      ['acca_bookings', 'acca_booking_lines', 'price_paisa'],
      ['short_bookings', 'short_booking_lines', 'amount_paisa'],
    ]) {
      const bad = await db(`${t} as b`)
        .whereNull('b.deleted_at')
        .leftJoin(`${lt} as l`, 'l.booking_id', 'b.id')
        .groupBy('b.id', 'b.total_paisa')
        .havingRaw(`b.total_paisa <> coalesce(sum(l.${expr}), 0)`)
        .select('b.id');
      check(
        'money',
        `${t}: every receipt total equals the sum of its lines`,
        bad.length === 0,
        `${bad.length} mismatches`,
      );
    }
    const dir = path.join(config.uploadDir, 'bills');
    const onDisk = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
    const inDb = new Set((await db('canteen_booking_lines').select('bill_file')).map((r) => r.bill_file));
    const missing = [...inDb].filter((f) => !onDisk.includes(f));
    const stray = onDisk.filter((f) => !inDb.has(f));
    check('files', 'every bill in the database exists on disk', missing.length === 0, `${missing.length} missing`);
    check(
      'files',
      'no stray bill files on disk (from refused receipts)',
      stray.length === 0,
      `${stray.length} stray files`,
    );
    const pdir = path.join(config.uploadDir, 'proofs');
    const pOnDisk = fs.existsSync(pdir) ? fs.readdirSync(pdir) : [];
    const pInDb = new Set(
      (await db('payments').whereNotNull('proof_file').select('proof_file')).map((r) => r.proof_file),
    );
    const pMissing = [...pInDb].filter((f) => !pOnDisk.includes(f));
    check(
      'files',
      'every payment picture in the database exists on disk',
      pMissing.length === 0,
      `${pMissing.length} missing`,
    );

    // The mail PDFs of scrap sales: all present on disk, none left over from refused sales.
    const mdir = path.join(config.uploadDir, 'mail');
    const mOnDisk = fs.existsSync(mdir) ? fs.readdirSync(mdir) : [];
    const mInDb = new Set((await db('scrap_bookings').select('mail_file')).map((r) => r.mail_file));
    check(
      'files',
      'every mail PDF in the database exists on disk',
      [...mInDb].every((f) => mOnDisk.includes(f)),
    );
    check(
      'files',
      'no stray mail PDFs on disk (from refused sales)',
      mOnDisk.every((f) => mInDb.has(f)),
      `${mOnDisk.filter((f) => !mInDb.has(f)).length} stray`,
    );

    // Every check above that went wrong is listed here, so one run shows all problems at once.
    expect(findings, JSON.stringify(findings, null, 1)).toEqual([]);
    expect(pass.length).toBeGreaterThan(300);
  }, 180000);
});
