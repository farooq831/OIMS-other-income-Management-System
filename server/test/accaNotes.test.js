// Module 3: ACCA Notes. The notes list belongs to one admin's team; staff sell notes and take the payment.
// (In the code a "paper" is one item of the notes list.) The student is name, father name and mobile.
import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pakistanDay } from '@skans/shared';
import { PASSWORD, PNG, binary, login, makeContext } from './helpers.js';

const { app, db } = makeContext();
const TEMP = 'Temporary-pass-2026';
const tag = () => Math.random().toString(36).slice(2, 8);
const today = pakistanDay();
let master, accountant, adminA, adminB, staffA, staffA2, staffB, otherModule;
let fr, aa;

async function newAdmin(label) {
  const campus = await db('campuses').where({ code: 'ZITM' }).first('id');
  const made = await master.post('/api/accounts', {
    role: 'campus_admin',
    campusId: campus.id,
    username: `an.${label}.${tag()}`,
    fullName: `Acca ${label}`,
    password: TEMP,
    modules: ['acca'],
  });
  expect(made.status).toBe(201);
  await db('users').where({ id: made.body.user.id }).update({ must_change_password: false });
  return login(app, made.body.user.username, TEMP);
}
async function newStaff(admin, label) {
  const made = await admin.post('/api/users', {
    username: `an.s.${label}.${tag()}`,
    fullName: `Staff ${label}`,
    password: TEMP,
  });
  expect(made.status).toBe(201);
  expect(made.body.user.modules).toEqual(['acca']);
  await db('users').where({ id: made.body.user.id }).update({ must_change_password: false });
  return login(app, made.body.user.username, TEMP);
}

const student = (over = {}) => ({
  name: 'Hira Malik',
  fatherName: 'Malik Ahmed',
  mobile: `03${crypto.randomInt(100000000, 999999999)}`,
  ...over,
});
const sale = (paperId, over = {}) => ({
  idempotencyKey: crypto.randomUUID(),
  student: student(),
  lines: [{ paperId }],
  payment: { method: 'cash' },
  ...over,
});

beforeAll(async () => {
  master = await login(app, 'master', PASSWORD);
  accountant = await login(app, 'accountant', PASSWORD);
  adminA = await newAdmin('A');
  adminB = await newAdmin('B');
  staffA = await newStaff(adminA, 'A');
  staffA2 = await newStaff(adminA, 'A2');
  staffB = await newStaff(adminB, 'B');
  otherModule = await login(app, 'zitm_staff', PASSWORD); // Book Sales only
  fr = (await adminA.post('/api/acca/papers', { name: `FR Notes ${tag()}`, pricePaisa: 250000 })).body.paper;
  aa = (await adminA.post('/api/acca/papers', { name: `AA Notes ${tag()}`, pricePaisa: 180000 })).body.paper;
});
afterAll(() => db.destroy());

describe('acca notes: the notes list', () => {
  it('the admin adds notes with a fixed price; repeats and bad prices are refused', async () => {
    expect(fr).toMatchObject({ pricePaisa: 250000, active: true });
    expect(
      (await adminA.post('/api/acca/papers', { name: ` ${fr.name.toLowerCase()} `, pricePaisa: 100 })).status,
    ).toBe(409);
    expect((await adminA.post('/api/acca/papers', { name: 'Free', pricePaisa: 0 })).status).toBe(400);
    expect((await staffA.post('/api/acca/papers', { name: 'Sneaky', pricePaisa: 100 })).status).toBe(403);
    expect((await staffA.put(`/api/acca/papers/${fr.id}`, { name: 'Sneaky', pricePaisa: 100 })).status).toBe(403);
  });

  it("each admin's list is their own; hidden notes are not offered to staff", async () => {
    const mine = (await staffA.get('/api/acca/papers')).body.items.map((p) => p.id);
    expect(mine).toEqual(expect.arrayContaining([fr.id, aa.id]));
    expect((await staffB.get('/api/acca/papers')).body.items.map((p) => p.id)).not.toContain(fr.id);
    expect((await adminB.put(`/api/acca/papers/${fr.id}`, { name: 'Steal', pricePaisa: 1 })).status).toBe(404);

    const hidden = (await adminA.post('/api/acca/papers', { name: `Old ${tag()}`, pricePaisa: 1000 })).body.paper;
    await adminA.put(`/api/acca/papers/${hidden.id}`, { name: hidden.name, pricePaisa: 1000, active: false });
    expect((await staffA.get('/api/acca/papers')).body.items.map((p) => p.id)).not.toContain(hidden.id);
    expect((await adminA.get('/api/acca/papers?all=1')).body.items.map((p) => p.id)).toContain(hidden.id);
    expect((await staffA.post('/api/acca/bookings', sale(hidden.id))).status).toBe(400);
  });

  it('deleted notes (even sold ones) disappear for staff but stay in the Deleted list for audit', async () => {
    const fresh = (await adminA.post('/api/acca/papers', { name: `Temp ${tag()}`, pricePaisa: 1000 })).body.paper;
    expect((await staffA.delete(`/api/acca/papers/${fresh.id}`)).status).toBe(403);
    expect((await adminB.delete(`/api/acca/papers/${fresh.id}`)).status).toBe(404);
    expect((await adminA.delete(`/api/acca/papers/${fresh.id}`)).status).toBe(200);
    expect((await adminA.delete(`/api/acca/papers/${fresh.id}`)).status).toBe(404); // already deleted

    const used = (await adminA.post('/api/acca/papers', { name: `Used ${tag()}`, pricePaisa: 1000 })).body.paper;
    const sold = (await staffA.post('/api/acca/bookings', sale(used.id))).body.booking;
    expect((await adminA.delete(`/api/acca/papers/${used.id}`)).status).toBe(200);
    for (const gone of [fresh, used]) {
      expect((await adminA.get('/api/acca/papers?all=1')).body.items.map((p) => p.id)).not.toContain(gone.id);
      expect((await staffA.get('/api/acca/papers')).body.items.map((p) => p.id)).not.toContain(gone.id);
      expect((await adminA.put(`/api/acca/papers/${gone.id}`, { name: 'X', pricePaisa: 100 })).status).toBe(404);
    }
    expect((await staffA.post('/api/acca/bookings', sale(used.id))).status).toBe(400);
    expect((await adminA.get(`/api/acca/bookings/${sold.id}`)).body.booking.lines[0].paperName).toBe(used.name);

    const deleted = (await adminA.get('/api/acca/papers/deleted')).body.items;
    expect(deleted.map((p) => p.id)).toEqual(expect.arrayContaining([fresh.id, used.id]));
    expect(deleted.find((p) => p.id === used.id).deletedByName).toBe('Acca A');
    expect((await staffA.get('/api/acca/papers/deleted')).status).toBe(403);
    expect((await adminB.get('/api/acca/papers/deleted')).body.items.map((p) => p.id)).not.toContain(used.id);
    expect((await adminA.post('/api/acca/papers', { name: used.name, pricePaisa: 1000 })).status).toBe(201);
  });
});

describe('acca notes: sales and payment', () => {
  it('a cash sale keeps the name, father name, mobile and notes; the money is recorded', async () => {
    const body = sale(fr.id, {
      student: student({ name: '  Hira   Malik ', fatherName: ' Malik  Ahmed ', mobile: '0300 1234567' }),
    });
    const res = await staffA.post('/api/acca/bookings', body);
    expect(res.status).toBe(201);
    const b = res.body.booking;
    expect(b.number).toMatch(/^AN-\d{6}$/);
    expect(b.student).toEqual({ name: 'Hira Malik', fatherName: 'Malik Ahmed', mobile: '03001234567' });
    expect(b.lines).toEqual([{ paperId: fr.id, paperName: fr.name, pricePaisa: 250000 }]);
    expect(b.totalPaisa).toBe(250000);
    const pay = await db('payments').where({ acca_booking_id: b.id }).first();
    expect(pay).toMatchObject({ module_key: 'acca', method: 'cash', verification_status: 'verified' });
    expect(Number(pay.amount_paisa)).toBe(250000);
    const again = await staffA.post('/api/acca/bookings', body);
    expect(again.status).toBe(200); // the same key never makes a second sale
    expect(again.body.booking.id).toBe(b.id);
  });

  it('several notes on one receipt add up; the same notes twice is refused', async () => {
    const res = await staffA.post(
      '/api/acca/bookings',
      sale(fr.id, { lines: [{ paperId: fr.id }, { paperId: aa.id }] }),
    );
    expect(res.status).toBe(201);
    expect(res.body.booking.totalPaisa).toBe(430000);
    expect(res.body.booking.paper.name).toBe(`${fr.name}, ${aa.name}`);
    const dup = await staffA.post(
      '/api/acca/bookings',
      sale(fr.id, { lines: [{ paperId: fr.id }, { paperId: fr.id }] }),
    );
    expect(dup.status).toBe(400);
  });

  it("needs the student's name and father name; a mobile is optional but must be valid when typed; refuses another team's notes", async () => {
    for (const bad of [{ name: ' ' }, { fatherName: '' }, { mobile: 'abc' }]) {
      expect((await staffA.post('/api/acca/bookings', sale(fr.id, { student: student(bad) }))).status).toBe(400);
    }
    // No mobile number is fine (empty or left out); the receipt PDF still opens and the sale is found by its number.
    const noMobile = await staffA.post('/api/acca/bookings', sale(fr.id, { student: student({ mobile: '' }) }));
    expect(noMobile.status).toBe(201);
    expect(noMobile.body.booking.student.mobile).toBe('');
    const left = sale(fr.id);
    delete left.student.mobile;
    expect((await staffA.post('/api/acca/bookings', left)).status).toBe(201);
    const pdf = await staffA.get(`/api/acca/bookings/${noMobile.body.booking.id}/receipt.pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await staffA.get(`/api/acca/bookings?q=${noMobile.body.booking.number}`)).body.items).toHaveLength(1);
    // Staff can also take the number away later.
    const had = (await staffA.post('/api/acca/bookings', sale(fr.id))).body.booking;
    const fixed = await staffA.put(`/api/acca/bookings/${had.id}`, { student: { ...had.student, mobile: '' } });
    expect(fixed.status).toBe(200);
    expect(fixed.body.booking.student.mobile).toBe('');
    expect((await staffA.post('/api/acca/bookings', sale(fr.id, { lines: [{}] }))).status).toBe(400);
    expect((await staffB.post('/api/acca/bookings', sale(fr.id))).status).toBe(400);
  });

  it('there is no registration number and no date any more', async () => {
    const res = await staffA.post('/api/acca/bookings', sale(fr.id));
    expect(res.body.booking.student).not.toHaveProperty('regNo');
    expect(res.body.booking.lines[0]).not.toHaveProperty('nextDate');
    const columns = Object.keys(await db('acca_bookings').first());
    expect(columns).not.toContain('reg_no');
    expect(Object.keys(await db('acca_booking_lines').first())).not.toContain('next_date');
  });

  it('refuses a price that changed after the screen was opened', async () => {
    const res = await staffA.post('/api/acca/bookings', sale(fr.id, { expectedTotalPaisa: 1 }));
    expect(res.status).toBe(409);
  });

  it('bank transfer needs a picture; a reference may be left out but never repeated', async () => {
    const send = (client, ref, withPicture = true) => {
      const r = client
        .raw('post', '/api/acca/bookings')
        .field('data', JSON.stringify(sale(fr.id, { payment: { method: 'bank_transfer', reference: ref } })));
      return withPicture ? r.attach('proof', PNG, { filename: 'p.png', contentType: 'image/png' }) : r;
    };
    expect((await send(staffA, `REF-${tag()}`, false)).status).toBe(400);
    const ref = `ACCA-${tag()}`;
    const first = await send(staffA, ref);
    expect(first.status).toBe(201);
    expect(first.body.booking.payment).toMatchObject({ method: 'bank_transfer', reference: ref, hasProof: true });
    expect((await send(staffA2, ref)).status).toBe(409);
    expect((await send(staffA, '')).status).toBe(201);
    const proof = await staffA.get(`/api/acca/bookings/${first.body.booking.id}/proof`).buffer(true).parse(binary);
    expect(proof.status).toBe(200);
    expect((await staffB.get(`/api/acca/bookings/${first.body.booking.id}/proof`)).status).toBe(404);
  });

  it('a returning student is found again by mobile number', async () => {
    const mobile = `03${crypto.randomInt(100000000, 999999999)}`;
    await staffA.post(
      '/api/acca/bookings',
      sale(fr.id, { student: student({ name: 'Zoya Ali', fatherName: 'Ali Raza', mobile }) }),
    );
    const found = (await staffA.get(`/api/acca/students/lookup?mobile=${mobile}`)).body.student;
    expect(found).toEqual({ name: 'Zoya Ali', fatherName: 'Ali Raza', mobile });
    expect((await staffB.get(`/api/acca/students/lookup?mobile=${mobile}`)).body.student).toBeNull();
  });
});

describe('acca notes: who sees what, changes and deletes', () => {
  let mine, theirs;
  beforeAll(async () => {
    mine = (await staffA.post('/api/acca/bookings', sale(fr.id))).body.booking;
    theirs = (await staffA2.post('/api/acca/bookings', sale(fr.id))).body.booking;
  });

  it('staff see only their own sales, the admin their team, the accountant all, others none', async () => {
    const own = (await staffA.get('/api/acca/bookings?pageSize=100')).body.items.map((b) => b.number);
    expect(own).toContain(mine.number);
    expect(own).not.toContain(theirs.number);
    const team = (await adminA.get('/api/acca/bookings?pageSize=100')).body.items.map((b) => b.number);
    expect(team).toEqual(expect.arrayContaining([mine.number, theirs.number]));
    const all = (await accountant.get('/api/acca/bookings?pageSize=100')).body.items.map((b) => b.number);
    expect(all).toEqual(expect.arrayContaining([mine.number, theirs.number]));
    expect((await adminB.get('/api/acca/bookings?pageSize=100')).body.items.map((b) => b.number)).not.toContain(
      mine.number,
    );
    expect((await staffA.get(`/api/acca/bookings/${theirs.id}`)).status).toBe(404);
    expect((await adminB.get(`/api/acca/bookings/${mine.id}`)).status).toBe(404);
    expect((await otherModule.get('/api/acca/bookings')).status).toBe(403);
    expect((await master.get('/api/acca/bookings')).status).toBe(403);
  });

  it('search, person and date filters work, and the downloads follow them', async () => {
    const byMobile = (await staffA.get(`/api/acca/bookings?q=${encodeURIComponent(mine.student.mobile)}`)).body.items;
    expect(byMobile.map((b) => b.number)).toContain(mine.number);
    const byFather = (await staffA.get('/api/acca/bookings?q=Malik%20Ahmed')).body.items;
    expect(byFather.map((b) => b.number)).toContain(mine.number);
    const day = `from=${today}&to=${today}`;
    const person = (
      await adminA.get(`/api/acca/bookings?staffId=${theirs.takenById}&pageSize=100&${day}`)
    ).body.items.map((b) => b.number);
    expect(person).toContain(theirs.number);
    expect(person).not.toContain(mine.number);
    expect((await adminA.get('/api/acca/bookings?from=2020-01-01&to=2020-01-02')).body.total).toBe(0);

    const ExcelJS = (await import('exceljs')).default;
    const sheet = async (client) => {
      const res = await client.get(`/api/acca/bookings/export.xlsx?${day}`).buffer(true).parse(binary);
      expect(res.status).toBe(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body);
      const cells = [];
      wb.getWorksheet('Sales').eachRow((row) => cells.push(row.getCell(1).value));
      return cells;
    };
    expect(await sheet(staffA)).not.toContain(theirs.number);
    expect(await sheet(adminA)).toEqual(expect.arrayContaining([mine.number, theirs.number]));
    const pdf = await adminA.get(`/api/acca/bookings/export.pdf?${day}`).buffer(true).parse(binary);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('the receipt PDF can be downloaded by the same team only', async () => {
    const pdf = await staffA.get(`/api/acca/bookings/${mine.id}/receipt.pdf`).buffer(true).parse(binary);
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
    expect((await staffB.get(`/api/acca/bookings/${mine.id}/receipt.pdf`)).status).toBe(404);
  });

  it('staff can fix the student details only; the notes and amount stay', async () => {
    const fix = { student: { name: 'Hira M. Malik', fatherName: 'Malik Ahmed', mobile: '03001112222' } };
    const res = await staffA.put(`/api/acca/bookings/${mine.id}`, fix);
    expect(res.status).toBe(200);
    expect(res.body.booking.student).toMatchObject({ name: 'Hira M. Malik', mobile: '03001112222' });
    expect(res.body.booking.totalPaisa).toBe(mine.totalPaisa);
    expect(res.body.booking.lines).toEqual(mine.lines);
    expect((await staffA.put(`/api/acca/bookings/${mine.id}`, fix)).status).toBe(400); // nothing changed
    expect((await staffA.put(`/api/acca/bookings/${theirs.id}`, fix)).status).toBe(404);
    expect((await accountant.put(`/api/acca/bookings/${mine.id}`, fix)).status).toBe(403);
    const logged = await db('audit_log').where({ action: 'acca_booking_edited', entity_id: String(mine.id) });
    expect(logged).toHaveLength(1);
  });

  it('only the admin deletes a sale, with a reason; the money goes with it', async () => {
    const doomed = (await staffA.post('/api/acca/bookings', sale(fr.id))).body.booking;
    expect((await staffA.delete(`/api/acca/bookings/${doomed.id}`, { reason: 'Wrong student' })).status).toBe(403);
    expect((await adminB.delete(`/api/acca/bookings/${doomed.id}`, { reason: 'Wrong student' })).status).toBe(404);
    expect((await adminA.delete(`/api/acca/bookings/${doomed.id}`, {})).status).toBe(400);
    expect((await adminA.delete(`/api/acca/bookings/${doomed.id}`, { reason: 'Wrong student' })).status).toBe(200);
    expect((await adminA.get(`/api/acca/bookings/${doomed.id}`)).status).toBe(404);
    expect(await db('payments').where({ acca_booking_id: doomed.id })).toHaveLength(0);
    const note = await db('audit_log')
      .where({ action: 'acca_booking_deleted', entity_id: String(doomed.id) })
      .first();
    expect(note.details.reason).toBe('Wrong student');

    // Nothing vanishes: the admin finds it under "Deleted", with who, when and why.
    expect((await adminA.get('/api/acca/bookings?pageSize=100')).body.items.map((b) => b.id)).not.toContain(doomed.id);
    const row = (await adminA.get('/api/acca/bookings/deleted?pageSize=100')).body.items.find(
      (b) => b.id === doomed.id,
    );
    expect(row).toMatchObject({ number: doomed.number, deleteReason: 'Wrong student', deletedByName: 'Acca A' });
    expect(row.deletedAt).toBeTruthy();
    expect((await adminA.get(`/api/acca/bookings/deleted?q=${doomed.number}`)).body.total).toBe(1);
    // Staff see their own deleted sales with the reason; other teams' staff see none; the accountant sees all (read-only).
    const ownDeleted = await staffA.get('/api/acca/bookings/deleted?pageSize=100');
    expect(ownDeleted.status).toBe(200);
    expect(ownDeleted.body.items.find((b) => b.id === doomed.id)).toMatchObject({
      deleteReason: expect.any(String),
      deletedByName: expect.any(String),
    });
    expect((await staffB.get('/api/acca/bookings/deleted?pageSize=100')).body.items.map((b) => b.id)).not.toContain(
      doomed.id,
    );
    const seenByAccountant = await accountant.get('/api/acca/bookings/deleted?pageSize=100');
    expect(seenByAccountant.status).toBe(200);
    expect(seenByAccountant.body.items.map((b) => b.id)).toContain(doomed.id);
    expect((await adminB.get('/api/acca/bookings/deleted?pageSize=100')).body.items.map((b) => b.id)).not.toContain(
      doomed.id,
    );
  });
});

describe('acca notes: the money pages', () => {
  it('ACCA payments show in the accountant pages for the acca module only', async () => {
    const res = await staffA.post('/api/acca/bookings', sale(fr.id, { student: student({ name: 'Money Check' }) }));
    const n = res.body.booking.number;
    const days = (await adminA.get('/api/deposits/days?module=acca')).body.days;
    expect(days.find((d) => d.day === today).salesPaisa).toBeGreaterThanOrEqual(250000);
    expect((await adminA.get('/api/deposits/days?module=books')).status).toBe(403); // admin A has no Book Sales
    const report = (await adminA.get(`/api/reports/daily?module=acca&from=${today}&to=${today}`)).body;
    expect(report.totals.orders).toBeGreaterThan(0);
    expect(report.totals.pages).toBe(0);
    // The deposit page lists the sale by the student's mobile number, like Short Courses.
    const orders = (await adminA.get(`/api/deposits/days/${today}/orders?module=acca`)).body.items;
    expect(orders.find((o) => o.orderNumber === n).vuId).toBe(res.body.booking.student.mobile);
  });
});
