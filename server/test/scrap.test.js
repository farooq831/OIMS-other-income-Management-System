// Module 6: Scrap Sale. The campus sells scrap to a buyer: the buyer's name, items with a price each and the PDF of the
// mail attachment (required). Staff and admins take sales; sales belong to one admin's team.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pakistanDay } from '@skans/shared';
import { PASSWORD, PNG, binary, login, makeContext } from './helpers.js';
import { mailPath } from '../src/services/uploads.js';

const { app, db } = makeContext();
const TEMP = 'Temporary-pass-2026';
const tag = () => Math.random().toString(36).slice(2, 8);
const today = pakistanDay();
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');
let master, accountant, adminA, adminB, staffA, staffA2, staffB, otherModule;

async function newAdmin(label) {
  const campus = await db('campuses').where({ code: 'ZITM' }).first('id');
  const made = await master.post('/api/accounts', {
    role: 'campus_admin',
    campusId: campus.id,
    username: `sc.${label}.${tag()}`,
    fullName: `Scrap ${label}`,
    password: TEMP,
    modules: ['scrap'],
  });
  expect(made.status).toBe(201);
  await db('users').where({ id: made.body.user.id }).update({ must_change_password: false });
  return login(app, made.body.user.username, TEMP);
}
async function newStaff(admin, label) {
  const made = await admin.post('/api/users', {
    username: `sc.s.${label}.${tag()}`,
    fullName: `Staff ${label}`,
    password: TEMP,
  });
  expect(made.status).toBe(201);
  expect(made.body.user.modules).toEqual(['scrap']);
  await db('users').where({ id: made.body.user.id }).update({ must_change_password: false });
  return login(app, made.body.user.username, TEMP);
}

const item = (over = {}) => ({ itemName: `Old chairs ${tag()}`, amountPaisa: 1200000, ...over });
const data = (lines = [item()], over = {}) => ({
  idempotencyKey: crypto.randomUUID(),
  buyerName: 'Ghulam Rasool',
  lines,
  payment: { method: 'cash' },
  ...over,
});
// Sends a sale: the JSON, the mail PDF and optionally a transfer picture.
const send = (
  client,
  body,
  { mail = PDF, mailName = 'mail.pdf', mailType = 'application/pdf', proof = false } = {},
) => {
  let r = client.raw('post', '/api/scrap/bookings').field('data', JSON.stringify(body));
  if (mail) r = r.attach('mail', mail, { filename: mailName, contentType: mailType });
  if (proof) r = r.attach('proof', PNG, { filename: 'p.png', contentType: 'image/png' });
  return r;
};

beforeAll(async () => {
  master = await login(app, 'master', PASSWORD);
  accountant = await login(app, 'accountant', PASSWORD);
  adminA = await newAdmin('A');
  adminB = await newAdmin('B');
  staffA = await newStaff(adminA, 'A');
  staffA2 = await newStaff(adminA, 'A2');
  staffB = await newStaff(adminB, 'B');
  otherModule = await login(app, 'zitm_staff', PASSWORD); // Book Sales only
});
afterAll(() => db.destroy());

describe('scrap sale: taking a sale', () => {
  it('a cash sale keeps the buyer, every item with its price and the mail PDF; the money is recorded', async () => {
    const body = data(
      [
        { itemName: '  Old   chairs ', amountPaisa: 1200000 },
        { itemName: 'Broken fans', amountPaisa: 350000 },
        { itemName: 'Iron scrap', amountPaisa: 5000000 },
      ],
      { buyerName: '  Ghulam   Rasool ' },
    );
    const res = await send(staffA, body);
    expect(res.status).toBe(201);
    const b = res.body.booking;
    expect(b.number).toMatch(/^SS-\d{6}$/);
    expect(b.buyer).toEqual({ name: 'Ghulam Rasool' });
    expect(b.lines).toEqual([
      { lineNo: 1, itemName: 'Old chairs', amountPaisa: 1200000 },
      { lineNo: 2, itemName: 'Broken fans', amountPaisa: 350000 },
      { lineNo: 3, itemName: 'Iron scrap', amountPaisa: 5000000 },
    ]);
    expect(b.totalPaisa).toBe(6550000);
    expect(b.items.summary).toBe('Old chairs, Broken fans, Iron scrap');
    const pay = await db('payments').where({ scrap_booking_id: b.id }).first();
    expect(pay).toMatchObject({ module_key: 'scrap', method: 'cash', verification_status: 'verified' });
    expect(Number(pay.amount_paisa)).toBe(6550000);
    // The mail PDF is kept in the system and opens again as a PDF.
    const file = (await db('scrap_bookings').where({ id: b.id }).first('mail_file')).mail_file;
    expect(fs.existsSync(mailPath(file))).toBe(true);
    const mail = await staffA.get(`/api/scrap/bookings/${b.id}/mail`).buffer(true).parse(binary);
    expect(mail.status).toBe(200);
    expect(mail.headers['content-type']).toContain('application/pdf');
    expect(mail.headers['cache-control']).toMatch(/no-store/);
    expect(mail.headers['x-content-type-options']).toBe('nosniff');
    expect(mail.body.subarray(0, 5).toString()).toBe('%PDF-');
    // The same key never makes a second sale.
    const again = await send(staffA, body);
    expect(again.status).toBe(200);
    expect(again.body.booking.id).toBe(b.id);
  });

  it('the admin can take a sale too; the accountant and the master cannot', async () => {
    expect((await send(adminA, data())).status).toBe(201);
    expect((await send(accountant, data())).status).toBe(403);
    expect((await send(master, data())).status).toBe(403);
    expect((await send(otherModule, data())).status).toBe(403);
  });

  it('the mail attachment is required and must really be a PDF', async () => {
    expect((await send(staffA, data(), { mail: null })).status).toBe(400);
    const wrong = await send(staffA, data(), { mail: PNG, mailName: 'mail.pdf', mailType: 'application/pdf' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.fields.mail).toMatch(/must be a PDF/);
    expect(
      (await send(staffA, data(), { mail: Buffer.from('<html><script>1</script></html>'), mailName: 'x.pdf' })).status,
    ).toBe(400);
    expect((await send(staffA, data(), { mail: Buffer.alloc(0), mailName: 'x.pdf' })).status).toBe(400);
    expect((await send(staffA, data(), { mail: Buffer.concat([PDF, Buffer.alloc(9 * 1024 * 1024)]) })).status).toBe(
      400,
    ); // over 8 MB
    // Two mail files are refused.
    const two = await staffA
      .raw('post', '/api/scrap/bookings')
      .field('data', JSON.stringify(data()))
      .attach('mail', PDF, { filename: 'a.pdf', contentType: 'application/pdf' })
      .attach('mail', PDF, { filename: 'b.pdf', contentType: 'application/pdf' });
    expect(two.status).toBe(400);
    const dir = mailPath('00000000-0000-0000-0000-000000000000.pdf').replace(/[^\\/]+$/, '');
    const before = fs.readdirSync(dir).length;
    expect((await send(staffA, data([item({ amountPaisa: 0 })]))).status).toBe(400);
    expect(
      (await send(staffA, data([item()], { payment: { method: 'bank_transfer', reference: 'ABC-1' } }))).status,
    ).toBe(400);
    expect(fs.readdirSync(dir).length).toBe(before); // refused sales leave no stray file behind
  });

  it('checks the buyer and the items: names, prices, and at most 6 items', async () => {
    const bad = [
      data([item()], { buyerName: ' ' }),
      data([item({ itemName: '' })]),
      data([item({ amountPaisa: 0 })]),
      data([item({ amountPaisa: -100 })]),
      data([item({ amountPaisa: 12.5 })]),
      data([]),
      data(Array.from({ length: 7 }, () => item())),
      data([item({ itemName: 'x'.repeat(51) })]), // a name longer than 50 characters would not fit one line
    ];
    for (const body of bad) expect((await send(staffA, body)).status).toBe(400);
    const six = await send(
      staffA,
      data(
        Array.from({ length: 6 }, (_, i) =>
          item({ itemName: `Item number ${i + 1} with a rather long descriptive name` }),
        ),
      ),
    );
    expect(six.status).toBe(201);
    const pdf = await staffA.get(`/api/scrap/bookings/${six.body.booking.id}/receipt.pdf`).buffer(true).parse(binary);
    expect(pdf.status).toBe(200); // six items fit on the sheet
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('bank transfer needs a picture; a reference may be left out but never repeated', async () => {
    const transfer = (ref) => data([item()], { payment: { method: 'bank_transfer', reference: ref } });
    const ref = `SCR-${tag()}`;
    const first = await send(staffA, transfer(ref), { proof: true });
    expect(first.status).toBe(201);
    expect(first.body.booking.payment).toMatchObject({ method: 'bank_transfer', reference: ref, hasProof: true });
    expect((await send(staffA2, transfer(ref), { proof: true })).status).toBe(409);
    expect((await send(staffA, transfer(''), { proof: true })).status).toBe(201);
    const proof = await staffA.get(`/api/scrap/bookings/${first.body.booking.id}/proof`).buffer(true).parse(binary);
    expect(proof.status).toBe(200);
    expect((await staffB.get(`/api/scrap/bookings/${first.body.booking.id}/proof`)).status).toBe(404);
  });

  it('a bank reference cannot be reused by writing it differently (case, spaces, dashes, invisible or odd characters)', async () => {
    const transfer = (ref) => data([item()], { payment: { method: 'bank_transfer', reference: ref } });
    const base = `Qr${tag()}9`;
    expect((await send(staffA, transfer(base), { proof: true })).status).toBe(201);
    const twin = [
      base.toUpperCase(),
      base.toLowerCase(),
      ` ${base} `,
      `${base.slice(0, 3)} ${base.slice(3)}`,
      `${base.slice(0, 3)}-${base.slice(3)}`,
    ];
    for (const ref of twin) expect((await send(staffA2, transfer(ref), { proof: true })).status, ref).toBe(409);
    // Invisible and look-alike characters are refused outright.
    const zeroWidth = String.fromCharCode(0x200b);
    const noBreak = String.fromCharCode(0xa0, 0x200d);
    const cyrillicC = String.fromCharCode(0x421);
    const fullWidth = String.fromCharCode(0xff21, 0xff22, 0xff23, 0xff11, 0xff12, 0xff13);
    for (const ref of [`${base}${zeroWidth}`, `${base}${noBreak}`, base.replace('Q', cyrillicC), fullWidth]) {
      expect((await send(staffA2, transfer(ref), { proof: true })).status, JSON.stringify(ref)).toBe(400);
    }
  });

  it('suggests the item names the team used before (own team only, deleted sales left out)', async () => {
    const unique = `Zinc sheets ${tag()}`;
    const a = (await send(staffA, data([item({ itemName: unique })]))).body.booking;
    await send(staffA2, data([item({ itemName: unique }), item({ itemName: 'Zinc pipes' })]));
    const hits = (await staffA.get(`/api/scrap/items?q=${encodeURIComponent('zinc')}`)).body.items;
    expect(hits).toContain(unique);
    expect(hits).toContain('Zinc pipes');
    expect(hits[0]).toBe(unique); // used the most
    expect((await staffB.get(`/api/scrap/items?q=zinc`)).body.items).toEqual([]);
    expect(
      (await staffA.get(`/api/scrap/items?q=${encodeURIComponent("'; DROP TABLE users; --")}`)).body.items,
    ).toEqual([]);
    expect((await accountant.get('/api/scrap/items')).status).toBe(403);
    await adminA.delete(`/api/scrap/bookings/${a.id}`, { reason: 'Mistake' });
    const after = (await staffA.get(`/api/scrap/items?q=${encodeURIComponent(unique)}`)).body.items;
    expect(after).toEqual([unique]); // still used by the other sale
  });
});

describe('scrap sale: who sees what, downloads and deletes', () => {
  let mine, theirs;
  beforeAll(async () => {
    mine = (await send(staffA, data([item({ itemName: 'Mine items' })], { buyerName: 'Buyer Mine' }))).body.booking;
    theirs = (await send(staffA2, data([item({ itemName: 'Their items' })], { buyerName: 'Buyer Theirs' }))).body
      .booking;
  });

  it('staff see only their own, the admin their team, the accountant all, others none', async () => {
    const numbers = async (c) => (await c.get('/api/scrap/bookings?pageSize=100')).body.items.map((b) => b.number);
    expect(await numbers(staffA)).toContain(mine.number);
    expect(await numbers(staffA)).not.toContain(theirs.number);
    expect(await numbers(adminA)).toEqual(expect.arrayContaining([mine.number, theirs.number]));
    expect(await numbers(accountant)).toEqual(expect.arrayContaining([mine.number, theirs.number]));
    expect(await numbers(adminB)).not.toContain(mine.number);
    expect((await staffA.get(`/api/scrap/bookings/${theirs.id}`)).status).toBe(404);
    expect((await adminB.get(`/api/scrap/bookings/${mine.id}`)).status).toBe(404);
    expect((await staffA.get(`/api/scrap/bookings/${theirs.id}/mail`)).status).toBe(404);
    expect((await adminB.get(`/api/scrap/bookings/${mine.id}/mail`)).status).toBe(404);
    expect((await accountant.get(`/api/scrap/bookings/${mine.id}/mail`)).status).toBe(200);
    expect((await otherModule.get('/api/scrap/bookings')).status).toBe(403);
    expect((await master.get('/api/scrap/bookings')).status).toBe(403);
  });

  it('search (buyer, items, number), person and date filters work, and the downloads follow them', async () => {
    for (const q of ['Buyer Mine', 'Mine items', mine.number]) {
      const found = (await staffA.get(`/api/scrap/bookings?q=${encodeURIComponent(q)}`)).body.items.map(
        (b) => b.number,
      );
      expect(found, q).toContain(mine.number);
    }
    const day = `from=${today}&to=${today}`;
    const person = (
      await adminA.get(`/api/scrap/bookings?staffId=${theirs.takenById}&pageSize=100&${day}`)
    ).body.items.map((b) => b.number);
    expect(person).toContain(theirs.number);
    expect(person).not.toContain(mine.number);
    expect((await adminA.get('/api/scrap/bookings?from=2020-01-01&to=2020-01-02')).body.total).toBe(0);

    const ExcelJS = (await import('exceljs')).default;
    const sheet = async (client) => {
      const res = await client.get(`/api/scrap/bookings/export.xlsx?${day}`).buffer(true).parse(binary);
      expect(res.status).toBe(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body);
      const cells = [];
      wb.getWorksheet('Scrap sales').eachRow((row) => cells.push(row.getCell(1).value));
      return cells;
    };
    expect(await sheet(staffA)).not.toContain(theirs.number);
    expect(await sheet(adminA)).toEqual(expect.arrayContaining([mine.number, theirs.number]));
    const pdf = await adminA.get(`/api/scrap/bookings/export.pdf?${day}`).buffer(true).parse(binary);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('the receipt PDF can be downloaded by the same team only', async () => {
    const pdf = await staffA.get(`/api/scrap/bookings/${mine.id}/receipt.pdf`).buffer(true).parse(binary);
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
    expect((await staffB.get(`/api/scrap/bookings/${mine.id}/receipt.pdf`)).status).toBe(404);
  });

  it('nothing is edited after saving', async () => {
    expect((await staffA.put(`/api/scrap/bookings/${mine.id}`, {})).status).toBeGreaterThanOrEqual(400);
  });

  it('only the admin deletes a sale, with a reason; it moves to Deleted (PDF kept) and the money goes', async () => {
    const doomed = (await send(staffA, data([item({ itemName: 'To delete' })]))).body.booking;
    expect((await staffA.delete(`/api/scrap/bookings/${doomed.id}`, { reason: 'Wrong buyer' })).status).toBe(403);
    expect((await adminB.delete(`/api/scrap/bookings/${doomed.id}`, { reason: 'Wrong buyer' })).status).toBe(404);
    expect((await adminA.delete(`/api/scrap/bookings/${doomed.id}`, {})).status).toBe(400);
    expect((await adminA.delete(`/api/scrap/bookings/${doomed.id}`, { reason: 'Wrong buyer' })).status).toBe(200);
    expect((await adminA.get(`/api/scrap/bookings/${doomed.id}`)).status).toBe(404);
    expect((await adminA.get('/api/scrap/bookings?pageSize=100')).body.items.map((b) => b.id)).not.toContain(doomed.id);
    expect(await db('payments').where({ scrap_booking_id: doomed.id })).toHaveLength(0);
    const note = await db('audit_log')
      .where({ action: 'scrap_booking_deleted', entity_id: String(doomed.id) })
      .first();
    expect(note.details.reason).toBe('Wrong buyer');

    const row = (await adminA.get('/api/scrap/bookings/deleted?pageSize=100')).body.items.find(
      (b) => b.id === doomed.id,
    );
    expect(row).toMatchObject({
      number: doomed.number,
      deleteReason: 'Wrong buyer',
      deletedByName: 'Scrap A',
      totalPaisa: 1200000,
    });
    expect(row.lines[0].itemName).toBe('To delete');
    expect((await adminA.get(`/api/scrap/bookings/deleted?q=${doomed.number}`)).body.total).toBe(1);
    // For audit the admin can still open the PDF of a deleted sale; staff cannot.
    expect((await adminA.get(`/api/scrap/bookings/${doomed.id}/mail`)).status).toBe(200);
    expect((await staffA.get(`/api/scrap/bookings/${doomed.id}/mail`)).status).toBe(404);
    // Staff see their own deleted sales with the reason; other teams' staff see none; the accountant sees all (read-only).
    const ownDeleted = await staffA.get('/api/scrap/bookings/deleted?pageSize=100');
    expect(ownDeleted.status).toBe(200);
    expect(ownDeleted.body.items.find((b) => b.id === doomed.id)).toMatchObject({
      deleteReason: expect.any(String),
      deletedByName: expect.any(String),
    });
    expect((await staffB.get('/api/scrap/bookings/deleted?pageSize=100')).body.items.map((b) => b.id)).not.toContain(
      doomed.id,
    );
    const seenByAccountant = await accountant.get('/api/scrap/bookings/deleted?pageSize=100');
    expect(seenByAccountant.status).toBe(200);
    expect(seenByAccountant.body.items.map((b) => b.id)).toContain(doomed.id);
    expect((await adminB.get('/api/scrap/bookings/deleted?pageSize=100')).body.items.map((b) => b.id)).not.toContain(
      doomed.id,
    );
  });
});

describe('scrap sale: the accountant narrows the list to one campus', () => {
  it('Campus filter on the list, the downloads and the Deleted list; takers carry their campus', async () => {
    const zitm = await db('campuses').where({ code: 'ZITM' }).first('id');
    const uihs = await db('campuses').where({ code: 'UIHS' }).first('id');
    const made = await master.post('/api/accounts', {
      role: 'campus_admin',
      campusId: uihs.id,
      username: `sc.u.${tag()}`,
      fullName: 'Scrap UIHS',
      password: TEMP,
      modules: ['scrap'],
    });
    expect(made.status).toBe(201);
    await db('users').where({ id: made.body.user.id }).update({ must_change_password: false });
    const adminU = await login(app, made.body.user.username, TEMP);

    const zitmSale = (await send(staffA, data([item({ itemName: 'Zitm only' })]))).body.booking;
    const uihsSale = (await send(adminU, data([item({ itemName: 'Uihs only' })]))).body.booking;

    const ids = async (query) =>
      (await accountant.get(`/api/scrap/bookings?pageSize=100${query}`)).body.items.map((b) => b.id);
    const all = await ids('');
    expect(all).toEqual(expect.arrayContaining([zitmSale.id, uihsSale.id]));
    const onlyZitm = await ids(`&campusId=${zitm.id}`);
    expect(onlyZitm).toContain(zitmSale.id);
    expect(onlyZitm).not.toContain(uihsSale.id);
    const onlyUihs = await ids(`&campusId=${uihs.id}`);
    expect(onlyUihs).toContain(uihsSale.id);
    expect(onlyUihs).not.toContain(zitmSale.id);

    // The Excel download uses the same filter.
    const xlsx = await accountant.get(`/api/scrap/bookings/export.xlsx?campusId=${uihs.id}`).buffer(true).parse(binary);
    expect(xlsx.status).toBe(200);

    // The people to pick from know their campus.
    const takers = (await accountant.get('/api/scrap/takers')).body.items;
    expect(takers.find((t) => t.fullName === 'Scrap UIHS')).toMatchObject({ campusId: uihs.id, campusCode: 'UIHS' });

    // Deleted sales can be narrowed too.
    expect((await adminU.delete(`/api/scrap/bookings/${uihsSale.id}`, { reason: 'Test campus filter' })).status).toBe(
      200,
    );
    const deletedUihs = (await accountant.get(`/api/scrap/bookings/deleted?pageSize=100&campusId=${uihs.id}`)).body
      .items;
    const deletedZitm = (await accountant.get(`/api/scrap/bookings/deleted?pageSize=100&campusId=${zitm.id}`)).body
      .items;
    expect(deletedUihs.map((b) => b.id)).toContain(uihsSale.id);
    expect(deletedZitm.map((b) => b.id)).not.toContain(uihsSale.id);
  });
});

describe('scrap sale: the money pages', () => {
  it('scrap payments show in the accountant pages for the scrap module only', async () => {
    const res = await send(staffA, data([item({ amountPaisa: 777700 })], { buyerName: `Money ${tag()}` }));
    const b = res.body.booking;
    const days = (await adminA.get('/api/deposits/days?module=scrap')).body.days;
    expect(days.find((d) => d.day === today).salesPaisa).toBeGreaterThanOrEqual(777700);
    expect((await adminA.get('/api/deposits/days?module=books')).status).toBe(403);
    const report = (await adminA.get(`/api/reports/daily?module=scrap&from=${today}&to=${today}`)).body;
    expect(report.totals.orders).toBeGreaterThan(0);
    expect(report.totals.pages).toBe(0);
    // The deposit page lists the sale by the buyer's name, and the items.
    const orders = (await adminA.get(`/api/deposits/days/${today}/orders?module=scrap`)).body.items;
    expect(orders.find((o) => o.orderNumber === b.number)).toMatchObject({ studentName: b.buyer.name });

    // The accountant sees the same day with a link to the mail PDF of each sale, and can open it.
    const zitm = await db('campuses').where({ code: 'ZITM' }).first('id');
    const forAccountant = (
      await accountant.get(`/api/deposits/days/${today}/orders?module=scrap&campusId=${zitm.id}`)
    ).body.items.find((o) => o.orderNumber === b.number);
    expect(forAccountant).toMatchObject({ scrapId: b.id });
    expect((await accountant.get(`/api/scrap/bookings/${forAccountant.scrapId}/mail`)).status).toBe(200);
    expect(orders.find((o) => o.orderNumber === b.number).scrapId).toBe(b.id);
  });
});
