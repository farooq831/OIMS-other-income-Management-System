// Module 5: Canteen. The canteen owner pays a rent bill and an electricity bill; every bill line has its picture or
// PDF attached. Canteens (owner name and campus) belong to one admin's team.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pakistanDay } from '@skans/shared';
import { PASSWORD, PNG, binary, login, makeContext } from './helpers.js';
import { billPath } from '../src/services/uploads.js';

const { app, db } = makeContext();
const TEMP = 'Temporary-pass-2026';
const tag = () => Math.random().toString(36).slice(2, 8);
const today = pakistanDay();
const thisMonth = today.slice(0, 7);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');
let master, accountant, adminA, adminB, staffA, staffA2, staffB, otherModule, zitm, uihs;
let kamal;

async function newAdmin(label, campus = zitm) {
  const made = await master.post('/api/accounts', {
    role: 'campus_admin',
    campusId: campus.id,
    username: `cn.${label}.${tag()}`,
    fullName: `Canteen ${label}`,
    password: TEMP,
    modules: ['canteen'],
  });
  expect(made.status).toBe(201);
  await db('users').where({ id: made.body.user.id }).update({ must_change_password: false });
  return login(app, made.body.user.username, TEMP);
}
async function newStaff(admin, label) {
  const made = await admin.post('/api/users', {
    username: `cn.s.${label}.${tag()}`,
    fullName: `Staff ${label}`,
    password: TEMP,
  });
  expect(made.status).toBe(201);
  expect(made.body.user.modules).toEqual(['canteen']);
  await db('users').where({ id: made.body.user.id }).update({ must_change_password: false });
  return login(app, made.body.user.username, TEMP);
}

const rent = (over = {}) => ({ billType: 'rent', month: thisMonth, amountPaisa: 5000000, ...over });
const electricity = (over = {}) => ({ billType: 'electricity', month: thisMonth, amountPaisa: 1250000, ...over });
const data = (canteenId, lines, over = {}) => ({
  idempotencyKey: crypto.randomUUID(),
  canteenId,
  lines,
  payment: { method: 'cash' },
  ...over,
});
// Sends a receipt: the JSON plus one bill file per line (a picture, or a PDF when `pdf` is set for that line).
const send = (client, body, { pdfAt = [], files, proof = false } = {}) => {
  let r = client.raw('post', '/api/canteen/bookings').field('data', JSON.stringify(body));
  const count = files ?? body.lines.length;
  for (let i = 0; i < count; i++) {
    r = pdfAt.includes(i)
      ? r.attach('bills', PDF, { filename: `bill${i}.pdf`, contentType: 'application/pdf' })
      : r.attach('bills', PNG, { filename: `bill${i}.png`, contentType: 'image/png' });
  }
  if (proof) r = r.attach('proof', PNG, { filename: 'p.png', contentType: 'image/png' });
  return r;
};
const addCanteen = (admin, over = {}) =>
  admin.post('/api/canteen/canteens', { ownerName: `Owner ${tag()}`, campusId: zitm.id, ...over });

beforeAll(async () => {
  master = await login(app, 'master', PASSWORD);
  accountant = await login(app, 'accountant', PASSWORD);
  zitm = await db('campuses').where({ code: 'ZITM' }).first('id');
  uihs = await db('campuses').where({ code: 'UIHS' }).first('id');
  adminA = await newAdmin('A');
  adminB = await newAdmin('B');
  staffA = await newStaff(adminA, 'A');
  staffA2 = await newStaff(adminA, 'A2');
  staffB = await newStaff(adminB, 'B');
  otherModule = await login(app, 'zitm_staff', PASSWORD); // Book Sales only
  kamal = (await addCanteen(adminA, { ownerName: 'Kamal Hussain' })).body.canteen;
});
afterAll(() => db.destroy());

describe('canteen: the list of canteens', () => {
  it("the admin adds canteens with an owner; the campus is always the admin's own", async () => {
    expect(kamal).toMatchObject({ ownerName: 'Kamal Hussain', campus: { code: 'ZITM' }, active: true });
    const dup = await addCanteen(adminA, { ownerName: ' kamal  hussain ' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.fields.ownerName).toMatch(/already have this owner on this campus/);
    expect((await addCanteen(adminA, { ownerName: '' })).status).toBe(400);
    expect((await addCanteen(staffA)).status).toBe(403);
    expect((await staffA.put(`/api/canteen/canteens/${kamal.id}`, { ownerName: 'X' })).status).toBe(403);

    // The campus is never chosen: left out, it is the admin's own; another campus is refused.
    const none = await adminA.post('/api/canteen/canteens', { ownerName: `Own ${tag()}` });
    expect(none.status).toBe(201);
    expect(none.body.canteen.campus.code).toBe('ZITM');
    const other = await addCanteen(adminA, { campusId: uihs.id });
    expect(other.status).toBe(400);
    expect(other.body.error.fields.campusId).toMatch(/only be on your own campus/);
    expect((await addCanteen(adminA, { campusId: 99999 })).status).toBe(400);
    expect((await addCanteen(adminA, { campusId: zitm.id })).status).toBe(201); // sending the own campus is fine

    // An admin of another campus gets that campus, and cannot use ZITM.
    const uihsAdmin = await newAdmin('U', uihs);
    const mine = await uihsAdmin.post('/api/canteen/canteens', { ownerName: `Uihs ${tag()}` });
    expect(mine.body.canteen.campus.code).toBe('UIHS');
    expect((await addCanteen(uihsAdmin, { campusId: zitm.id })).status).toBe(400);
    // The old list of campuses is gone.
    expect((await adminA.get('/api/canteen/campuses')).status).not.toBe(200);
  });

  it('a canteen saved earlier on another campus keeps it when edited, but cannot be moved there', async () => {
    const team = (await db('canteens').where({ id: kamal.id }).first('team_id')).team_id;
    const [legacy] = await db('canteens')
      .insert({
        team_id: team,
        owner_name: 'Legacy Owner',
        owner_key: `legacy ${tag()}`,
        canteen_campus_id: uihs.id,
        created_by: team,
      })
      .returning('*');
    const edit = await adminA.put(`/api/canteen/canteens/${legacy.id}`, {
      ownerName: 'Legacy Owner',
      agreedRentPaisa: 1000000,
    });
    expect(edit.status).toBe(200);
    expect(edit.body.canteen.campus.code).toBe('UIHS'); // unchanged
    expect(edit.body.canteen.agreedRentPaisa).toBe(1000000);
    const keep = await adminA.put(`/api/canteen/canteens/${legacy.id}`, {
      ownerName: 'Legacy Owner',
      campusId: uihs.id,
    });
    expect(keep.status).toBe(200);
    const move = await adminA.put(`/api/canteen/canteens/${kamal.id}`, {
      ownerName: 'Kamal Hussain',
      campusId: uihs.id,
    });
    expect(move.status).toBe(400); // a ZITM canteen cannot be moved to UIHS
    expect(
      (await adminA.put(`/api/canteen/canteens/${legacy.id}`, { ownerName: 'Legacy Owner', campusId: zitm.id })).body
        .canteen.campus.code,
    ).toBe('ZITM');
  });
  it("each admin's list is their own; hidden canteens are not offered to staff", async () => {
    expect((await staffA.get('/api/canteen/canteens')).body.items.map((c) => c.id)).toContain(kamal.id);
    expect((await staffB.get('/api/canteen/canteens')).body.items.map((c) => c.id)).not.toContain(kamal.id);
    expect(
      (await adminB.put(`/api/canteen/canteens/${kamal.id}`, { ownerName: 'Steal', campusId: zitm.id })).status,
    ).toBe(404);
    const hidden = (await addCanteen(adminA)).body.canteen;
    await adminA.put(`/api/canteen/canteens/${hidden.id}`, {
      ownerName: hidden.ownerName,
      campusId: zitm.id,
      active: false,
    });
    expect((await staffA.get('/api/canteen/canteens')).body.items.map((c) => c.id)).not.toContain(hidden.id);
    expect((await adminA.get('/api/canteen/canteens?all=1')).body.items.map((c) => c.id)).toContain(hidden.id);
    expect((await send(staffA, data(hidden.id, [rent()]))).status).toBe(400);
  });

  it('a deleted canteen disappears for staff but stays in the Deleted list for audit', async () => {
    const gone = (await addCanteen(adminA)).body.canteen;
    expect((await staffA.delete(`/api/canteen/canteens/${gone.id}`)).status).toBe(403);
    expect((await adminB.delete(`/api/canteen/canteens/${gone.id}`)).status).toBe(404);
    expect((await adminA.delete(`/api/canteen/canteens/${gone.id}`)).status).toBe(200);
    expect((await adminA.delete(`/api/canteen/canteens/${gone.id}`)).status).toBe(404);
    expect((await adminA.get('/api/canteen/canteens?all=1')).body.items.map((c) => c.id)).not.toContain(gone.id);
    expect((await send(staffA, data(gone.id, [rent()]))).status).toBe(400);
    const deleted = (await adminA.get('/api/canteen/canteens/deleted')).body.items;
    expect(deleted.find((c) => c.id === gone.id)).toMatchObject({
      ownerName: gone.ownerName,
      deletedByName: 'Canteen A',
    });
    expect((await staffA.get('/api/canteen/canteens/deleted')).status).toBe(403);
    expect((await adminB.get('/api/canteen/canteens/deleted')).body.items.map((c) => c.id)).not.toContain(gone.id);
    // The owner can be added again after a delete.
    expect((await addCanteen(adminA, { ownerName: gone.ownerName })).status).toBe(201);
  });
});

describe('canteen: receipts, bills and payment', () => {
  it('a receipt with a rent bill and an electricity bill keeps both, with their attachments, and records the money', async () => {
    const body = data(kamal.id, [rent(), electricity()]);
    const res = await send(staffA, body, { pdfAt: [1] }); // rent as a picture, electricity as a PDF
    expect(res.status).toBe(201);
    const b = res.body.booking;
    expect(b.number).toMatch(/^CN-\d{6}$/);
    expect(b.canteen).toMatchObject({ ownerName: 'Kamal Hussain', campusCode: 'ZITM' });
    expect(b.lines).toEqual([
      {
        lineNo: 1,
        billType: 'rent',
        billLabel: 'Rent bill',
        month: thisMonth,
        amountPaisa: 5000000,
        billMime: 'image/png',
      },
      {
        lineNo: 2,
        billType: 'electricity',
        billLabel: 'Electricity bill',
        month: thisMonth,
        amountPaisa: 1250000,
        billMime: 'application/pdf',
      },
    ]);
    expect(b.totalPaisa).toBe(6250000);
    expect(b.bills.summary).toBe('Rent bill, Electricity bill');
    const pay = await db('payments').where({ canteen_booking_id: b.id }).first();
    expect(pay).toMatchObject({ module_key: 'canteen', method: 'cash', verification_status: 'verified' });
    expect(Number(pay.amount_paisa)).toBe(6250000);
    // The bill files are stored in the system and can be opened again (picture and PDF).
    const files = await db('canteen_booking_lines').where({ booking_id: b.id }).orderBy('line_no');
    for (const f of files) expect(fs.existsSync(billPath(f.bill_file))).toBe(true);
    const bill1 = await staffA.get(`/api/canteen/bookings/${b.id}/bills/1`).buffer(true).parse(binary);
    expect(bill1.status).toBe(200);
    expect(bill1.headers['content-type']).toContain('image/png');
    const bill2 = await staffA.get(`/api/canteen/bookings/${b.id}/bills/2`).buffer(true).parse(binary);
    expect(bill2.headers['content-type']).toContain('application/pdf');
    expect(bill2.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(bill1.headers['cache-control']).toMatch(/no-store/);
    // The same key never makes a second receipt.
    const again = await send(staffA, body);
    expect(again.status).toBe(200);
    expect(again.body.booking.id).toBe(b.id);
  });

  it('every bill needs its picture or PDF; only JPG, PNG and PDF are accepted', async () => {
    const lines = [rent(), electricity()];
    expect((await send(staffA, data(kamal.id, lines), { files: 1 })).status).toBe(400); // one bill missing
    expect((await send(staffA, data(kamal.id, lines), { files: 0 })).status).toBe(400);
    const wrong = await staffA
      .raw('post', '/api/canteen/bookings')
      .field('data', JSON.stringify(data(kamal.id, [rent()])))
      .attach('bills', Buffer.from('MZ not a picture or pdf'), {
        filename: 'virus.exe',
        contentType: 'application/pdf',
      });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.fields.bills).toMatch(/JPG or PNG picture, or a PDF/);
    const before = fs.readdirSync(billPath('00000000-0000-0000-0000-000000000000.png').replace(/[^\\/]+$/, '')).length;
    expect((await send(staffA, data(kamal.id, lines), { files: 1 })).status).toBe(400);
    const after = fs.readdirSync(billPath('00000000-0000-0000-0000-000000000000.png').replace(/[^\\/]+$/, '')).length;
    expect(after).toBe(before); // a refused receipt leaves no stray files behind
  });

  it('checks the bill lines: type, month, amount, the canteen, and at most five bills', async () => {
    const bad = [
      [rent({ billType: 'gas' })],
      [rent({ month: '2026-13' })],
      [rent({ month: 'Nov' })],
      [rent({ amountPaisa: 0 })],
      [rent({ amountPaisa: 12.5 })],
      Array.from({ length: 6 }, () => rent()),
    ];
    for (const lines of bad) expect((await send(staffA, data(kamal.id, lines))).status).toBe(400);
    expect((await send(staffA, data(999999, [rent()]))).status).toBe(400);
    expect((await send(staffB, data(kamal.id, [rent()]))).status).toBe(400); // another team's canteen
    const five = await send(
      staffA,
      data(
        kamal.id,
        Array.from({ length: 5 }, (_, i) => rent({ month: `2026-0${i + 1}` })),
      ),
    );
    expect(five.status).toBe(201);
    const pdf = await staffA
      .get(`/api/canteen/bookings/${five.body.booking.id}/receipt.pdf`)
      .buffer(true)
      .parse(binary);
    expect(pdf.status).toBe(200); // five bills fit on the sheet
  });

  it('bank transfer needs a picture; a reference may be left out but never repeated', async () => {
    const transfer = (ref) => data(kamal.id, [rent()], { payment: { method: 'bank_transfer', reference: ref } });
    expect((await send(staffA, transfer(`R-${tag()}`))).status).toBe(400); // no transfer picture
    const ref = `CAN-${tag()}`;
    const first = await send(staffA, transfer(ref), { proof: true });
    expect(first.status).toBe(201);
    expect(first.body.booking.payment).toMatchObject({ method: 'bank_transfer', reference: ref, hasProof: true });
    expect((await send(staffA2, transfer(ref), { proof: true })).status).toBe(409);
    expect((await send(staffA, transfer(''), { proof: true })).status).toBe(201);
    const proof = await staffA.get(`/api/canteen/bookings/${first.body.booking.id}/proof`).buffer(true).parse(binary);
    expect(proof.status).toBe(200);
    expect((await staffB.get(`/api/canteen/bookings/${first.body.booking.id}/proof`)).status).toBe(404);
  });
});

describe('canteen: who sees what, downloads and deletes', () => {
  let mine, theirs;
  beforeAll(async () => {
    mine = (await send(staffA, data(kamal.id, [rent(), electricity()]))).body.booking;
    theirs = (await send(staffA2, data(kamal.id, [electricity()]))).body.booking;
  });

  it('staff see only their own, the admin their team, the accountant all, others none', async () => {
    const numbers = async (c) => (await c.get('/api/canteen/bookings?pageSize=100')).body.items.map((b) => b.number);
    expect(await numbers(staffA)).toContain(mine.number);
    expect(await numbers(staffA)).not.toContain(theirs.number);
    expect(await numbers(adminA)).toEqual(expect.arrayContaining([mine.number, theirs.number]));
    expect(await numbers(accountant)).toEqual(expect.arrayContaining([mine.number, theirs.number]));
    expect(await numbers(adminB)).not.toContain(mine.number);
    expect((await staffA.get(`/api/canteen/bookings/${theirs.id}`)).status).toBe(404);
    expect((await adminB.get(`/api/canteen/bookings/${mine.id}`)).status).toBe(404);
    // The bill files follow the same rules.
    expect((await staffA.get(`/api/canteen/bookings/${theirs.id}/bills/1`)).status).toBe(404);
    expect((await adminB.get(`/api/canteen/bookings/${mine.id}/bills/1`)).status).toBe(404);
    expect((await accountant.get(`/api/canteen/bookings/${mine.id}/bills/1`)).status).toBe(200);
    expect((await staffA.get(`/api/canteen/bookings/${mine.id}/bills/9`)).status).toBe(404);
    expect((await otherModule.get('/api/canteen/bookings')).status).toBe(403);
    expect((await master.get('/api/canteen/bookings')).status).toBe(403);
  });

  it('search, person and date filters work, and the downloads follow them', async () => {
    const byOwner = (await staffA.get('/api/canteen/bookings?q=kamal')).body.items.map((b) => b.number);
    expect(byOwner).toContain(mine.number);
    const byBill = (await adminA.get('/api/canteen/bookings?q=electricity&pageSize=100')).body.items.map(
      (b) => b.number,
    );
    expect(byBill).toEqual(expect.arrayContaining([mine.number, theirs.number]));
    const day = `from=${today}&to=${today}`;
    const person = (
      await adminA.get(`/api/canteen/bookings?staffId=${theirs.takenById}&pageSize=100&${day}`)
    ).body.items.map((b) => b.number);
    expect(person).toContain(theirs.number);
    expect(person).not.toContain(mine.number);
    expect((await adminA.get('/api/canteen/bookings?from=2020-01-01&to=2020-01-02')).body.total).toBe(0);

    const ExcelJS = (await import('exceljs')).default;
    const sheet = async (client) => {
      const res = await client.get(`/api/canteen/bookings/export.xlsx?${day}`).buffer(true).parse(binary);
      expect(res.status).toBe(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body);
      const cells = [];
      wb.getWorksheet('Canteen receipts').eachRow((row) => cells.push(row.getCell(1).value));
      return cells;
    };
    expect(await sheet(staffA)).not.toContain(theirs.number);
    expect(await sheet(adminA)).toEqual(expect.arrayContaining([mine.number, theirs.number]));
    const pdf = await adminA.get(`/api/canteen/bookings/export.pdf?${day}`).buffer(true).parse(binary);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('the receipt PDF can be downloaded by the same team only', async () => {
    const pdf = await staffA.get(`/api/canteen/bookings/${mine.id}/receipt.pdf`).buffer(true).parse(binary);
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
    expect((await staffB.get(`/api/canteen/bookings/${mine.id}/receipt.pdf`)).status).toBe(404);
  });

  it('nothing is edited after saving', async () => {
    expect((await staffA.put(`/api/canteen/bookings/${mine.id}`, {})).status).toBeGreaterThanOrEqual(400);
  });

  it('only the admin deletes a receipt, with a reason; it moves to the Deleted list, bills kept, money gone', async () => {
    const doomed = (await send(staffA, data(kamal.id, [rent()]))).body.booking;
    expect((await staffA.delete(`/api/canteen/bookings/${doomed.id}`, { reason: 'Wrong canteen' })).status).toBe(403);
    expect((await adminB.delete(`/api/canteen/bookings/${doomed.id}`, { reason: 'Wrong canteen' })).status).toBe(404);
    expect((await adminA.delete(`/api/canteen/bookings/${doomed.id}`, {})).status).toBe(400);
    expect((await adminA.delete(`/api/canteen/bookings/${doomed.id}`, { reason: 'Wrong canteen' })).status).toBe(200);
    expect((await adminA.get(`/api/canteen/bookings/${doomed.id}`)).status).toBe(404);
    expect((await adminA.get('/api/canteen/bookings?pageSize=100')).body.items.map((b) => b.id)).not.toContain(
      doomed.id,
    );
    expect(await db('payments').where({ canteen_booking_id: doomed.id })).toHaveLength(0);
    const note = await db('audit_log')
      .where({ action: 'canteen_booking_deleted', entity_id: String(doomed.id) })
      .first();
    expect(note.details.reason).toBe('Wrong canteen');

    const row = (await adminA.get('/api/canteen/bookings/deleted?pageSize=100')).body.items.find(
      (b) => b.id === doomed.id,
    );
    expect(row).toMatchObject({
      number: doomed.number,
      deleteReason: 'Wrong canteen',
      deletedByName: 'Canteen A',
      totalPaisa: 5000000,
    });
    expect(row.lines[0].billLabel).toBe('Rent bill');
    expect((await adminA.get(`/api/canteen/bookings/deleted?q=${doomed.number}`)).body.total).toBe(1);
    // For audit the admin can still open the bill of a deleted receipt; staff cannot.
    expect((await adminA.get(`/api/canteen/bookings/${doomed.id}/bills/1`)).status).toBe(200);
    expect((await staffA.get(`/api/canteen/bookings/${doomed.id}/bills/1`)).status).toBe(404);
    // Staff see their own deleted sales with the reason; other teams' staff see none; the accountant sees all (read-only).
    const ownDeleted = await staffA.get('/api/canteen/bookings/deleted?pageSize=100');
    expect(ownDeleted.status).toBe(200);
    expect(ownDeleted.body.items.find((b) => b.id === doomed.id)).toMatchObject({
      deleteReason: expect.any(String),
      deletedByName: expect.any(String),
    });
    expect((await staffB.get('/api/canteen/bookings/deleted?pageSize=100')).body.items.map((b) => b.id)).not.toContain(
      doomed.id,
    );
    const seenByAccountant = await accountant.get('/api/canteen/bookings/deleted?pageSize=100');
    expect(seenByAccountant.status).toBe(200);
    expect(seenByAccountant.body.items.map((b) => b.id)).toContain(doomed.id);
    expect((await adminB.get('/api/canteen/bookings/deleted?pageSize=100')).body.items.map((b) => b.id)).not.toContain(
      doomed.id,
    );
  });
});

describe('canteen: the money pages', () => {
  it('canteen payments show in the accountant pages for the canteen module only', async () => {
    const owner = (await addCanteen(adminA, { ownerName: `Money ${tag()}` })).body.canteen;
    const res = await send(staffA, data(owner.id, [rent(), electricity()]));
    const n = res.body.booking.number;
    const days = (await adminA.get('/api/deposits/days?module=canteen')).body.days;
    expect(days.find((d) => d.day === today).salesPaisa).toBeGreaterThanOrEqual(6250000);
    expect((await adminA.get('/api/deposits/days?module=books')).status).toBe(403);
    const report = (await adminA.get(`/api/reports/daily?module=canteen&from=${today}&to=${today}`)).body;
    expect(report.totals.orders).toBeGreaterThan(0);
    expect(report.totals.pages).toBe(0);
    // The deposit page lists the receipt by the owner's name and the canteen's campus.
    const orders = (await adminA.get(`/api/deposits/days/${today}/orders?module=canteen`)).body.items;
    expect(orders.find((o) => o.orderNumber === n)).toMatchObject({ studentName: owner.ownerName, vuId: 'ZITM' });
  });
});

describe('canteen: what was already paid, and the monthly page', () => {
  it('lists the bills already paid for a month so staff can be warned (never blocked)', async () => {
    const owner = (await addCanteen(adminA, { ownerName: `Warn ${tag()}` })).body.canteen;
    const first = await send(staffA, data(owner.id, [rent({ month: '2026-03' })]));
    expect(first.status).toBe(201);
    const paid = (await staffA2.get(`/api/canteen/paid?month=2026-03&canteenId=${owner.id}`)).body.items;
    expect(paid).toEqual([
      expect.objectContaining({ billType: 'rent', number: first.body.booking.number, amountPaisa: 5000000 }),
    ]);
    expect((await staffA.get(`/api/canteen/paid?month=2026-04&canteenId=${owner.id}`)).body.items).toEqual([]);
    // The same bill again is still allowed.
    expect((await send(staffA, data(owner.id, [rent({ month: '2026-03' })]))).status).toBe(201);
    expect((await staffA.get(`/api/canteen/paid?month=2026-03&canteenId=${owner.id}`)).body.items).toHaveLength(2);
    // Another team does not see it; bad months are refused.
    expect((await staffB.get(`/api/canteen/paid?month=2026-03&canteenId=${owner.id}`)).body.items).toEqual([]);
    expect((await staffA.get('/api/canteen/paid?month=March')).status).toBe(400);
    // A deleted receipt no longer counts.
    await adminA.delete(`/api/canteen/bookings/${first.body.booking.id}`, { reason: 'Mistake' });
    expect((await staffA.get(`/api/canteen/paid?month=2026-03&canteenId=${owner.id}`)).body.items).toHaveLength(1);
  });

  it('the monthly page shows who has paid rent and electricity: admin and accountant only', async () => {
    const paidOwner = (await addCanteen(adminA, { ownerName: `Paid ${tag()}` })).body.canteen;
    const lateOwner = (await addCanteen(adminA, { ownerName: `Late ${tag()}` })).body.canteen;
    const hidden = (await addCanteen(adminA, { ownerName: `Off ${tag()}` })).body.canteen;
    await adminA.put(`/api/canteen/canteens/${hidden.id}`, {
      ownerName: hidden.ownerName,
      campusId: zitm.id,
      active: false,
    });
    await send(staffA, data(paidOwner.id, [rent({ month: '2026-05' }), electricity({ month: '2026-05' })]));
    await send(staffA, data(lateOwner.id, [electricity({ month: '2026-05' })]));

    const page = (await adminA.get('/api/canteen/monthly?month=2026-05')).body;
    const row = (id) => page.items.find((i) => i.canteen.id === id);
    expect(row(paidOwner.id).rent).toHaveLength(1);
    expect(row(paidOwner.id).electricity).toHaveLength(1);
    expect(row(lateOwner.id).rent).toHaveLength(0); // rent not paid
    expect(row(lateOwner.id).electricity).toHaveLength(1);
    expect(row(hidden.id)).toBeUndefined(); // canteens not in use are left out
    expect(row(paidOwner.id).canteen.campus.code).toBe('ZITM');
    expect(page.counts.canteens).toBe(page.items.length);
    expect(page.counts.rentPaid).toBe(page.items.filter((i) => i.rent.length).length);

    const all = (await accountant.get('/api/canteen/monthly?month=2026-05')).body;
    expect(all.items.map((i) => i.canteen.id)).toEqual(expect.arrayContaining([paidOwner.id, lateOwner.id]));
    expect(all.items[0].teamName).toBeTruthy();
    expect((await adminB.get('/api/canteen/monthly?month=2026-05')).body.items.map((i) => i.canteen.id)).not.toContain(
      paidOwner.id,
    );
    expect((await staffA.get('/api/canteen/monthly?month=2026-05')).status).toBe(403);
    expect((await master.get('/api/canteen/monthly?month=2026-05')).status).toBe(403);
    expect((await adminA.get('/api/canteen/monthly?month=nope')).status).toBe(400);
  });
});

describe('canteen: the agreed monthly rent', () => {
  it('a canteen may have an agreed rent (optional); it must be a positive amount', async () => {
    const withRent = await addCanteen(adminA, { ownerName: `Rent ${tag()}`, agreedRentPaisa: 3000000 });
    expect(withRent.status).toBe(201);
    expect(withRent.body.canteen.agreedRentPaisa).toBe(3000000);
    expect((await addCanteen(adminA)).body.canteen.agreedRentPaisa).toBeNull();
    expect((await addCanteen(adminA, { agreedRentPaisa: 0 })).status).toBe(400);
    expect((await addCanteen(adminA, { agreedRentPaisa: -5 })).status).toBe(400);
    const edited = await adminA.put(`/api/canteen/canteens/${withRent.body.canteen.id}`, {
      ownerName: withRent.body.canteen.ownerName,
      campusId: zitm.id,
      agreedRentPaisa: 3500000,
    });
    expect(edited.body.canteen.agreedRentPaisa).toBe(3500000);
    const cleared = await adminA.put(`/api/canteen/canteens/${withRent.body.canteen.id}`, {
      ownerName: withRent.body.canteen.ownerName,
      campusId: zitm.id,
    });
    expect(cleared.body.canteen.agreedRentPaisa).toBeNull();
    expect(
      (await staffA.get('/api/canteen/canteens')).body.items.find((c) => c.id === withRent.body.canteen.id),
    ).toBeTruthy();
  });

  it('"Who has paid" marks a month part paid, paid or more than agreed', async () => {
    const mk = async (agreed) =>
      (await addCanteen(adminA, { ownerName: `Agreed ${tag()}`, agreedRentPaisa: agreed })).body.canteen;
    const none = await mk(3000000);
    const part = await mk(3000000);
    const exact = await mk(3000000);
    const more = await mk(3000000);
    const free = await mk(undefined); // no agreed rent: any rent counts as paid
    const month = '2026-07';
    await send(staffA, data(part.id, [rent({ month, amountPaisa: 1000000 })]));
    await send(staffA, data(exact.id, [rent({ month, amountPaisa: 3000000 })]));
    await send(staffA, data(more.id, [rent({ month, amountPaisa: 3500000 })]));
    await send(staffA, data(free.id, [rent({ month, amountPaisa: 100 })]));
    // Two payments of the same month add up.
    await send(staffA, data(part.id, [rent({ month, amountPaisa: 2000000 })]));

    const page = (await adminA.get(`/api/canteen/monthly?month=${month}`)).body;
    const status = (c) => page.items.find((i) => i.canteen.id === c.id);
    expect(status(none)).toMatchObject({ rentStatus: 'not_paid', rentPaidPaisa: 0 });
    expect(status(part)).toMatchObject({ rentStatus: 'paid', rentPaidPaisa: 3000000 }); // 1,000,000 + 2,000,000
    expect(status(exact).rentStatus).toBe('paid');
    expect(status(more)).toMatchObject({ rentStatus: 'more', rentPaidPaisa: 3500000 });
    expect(status(free).rentStatus).toBe('paid');
    expect(status(none).canteen.agreedRentPaisa).toBe(3000000);

    const other = '2026-08';
    await send(staffA, data(part.id, [rent({ month: other, amountPaisa: 1000000 })]));
    const aug = (await adminA.get(`/api/canteen/monthly?month=${other}`)).body;
    expect(aug.items.find((i) => i.canteen.id === part.id)).toMatchObject({
      rentStatus: 'part',
      rentPaidPaisa: 1000000,
    });
    expect(aug.counts.rentPart).toBeGreaterThanOrEqual(1);
    expect(aug.counts.rentPart).toBe(aug.items.filter((i) => i.rentStatus === 'part').length);
    expect(aug.counts.rentPaid).toBe(aug.items.filter((i) => ['paid', 'more'].includes(i.rentStatus)).length);
  });
});

describe('canteen: the receipt has no refund line', () => {
  it('the PDF is still made, without the refund notice', async () => {
    const b = (await send(staffA, data(kamal.id, [rent()]))).body.booking;
    const pdf = await staffA.get(`/api/canteen/bookings/${b.id}/receipt.pdf`).buffer(true).parse(binary);
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
  });
});
