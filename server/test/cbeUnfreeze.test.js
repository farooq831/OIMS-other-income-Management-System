// Module 4: CBE Unfreeze Paper. A registration: ACCA reg no, student name, papers with the next paper date.
// A paper has a code (for example FA1) and a name; the code must be different within one admin's list.
import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pakistanDay } from '@skans/shared';
import { PASSWORD, PNG, binary, login, makeContext } from './helpers.js';

const { app, db } = makeContext();
const TEMP = 'Temporary-pass-2026';
const tag = () => Math.random().toString(36).slice(2, 8);
const today = pakistanDay();
const nextMonth = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
let master, accountant, adminA, adminB, staffA, staffA2, staffB, otherModule;
let fr, aa;

async function newAdmin(label) {
  const campus = await db('campuses').where({ code: 'ZITM' }).first('id');
  const made = await master.post('/api/accounts', {
    role: 'campus_admin',
    campusId: campus.id,
    username: `cb.${label}.${tag()}`,
    fullName: `Cbe ${label}`,
    password: TEMP,
    modules: ['cbe'],
  });
  expect(made.status).toBe(201);
  await db('users').where({ id: made.body.user.id }).update({ must_change_password: false });
  return login(app, made.body.user.username, TEMP);
}
async function newStaff(admin, label) {
  const made = await admin.post('/api/users', {
    username: `cb.s.${label}.${tag()}`,
    fullName: `Staff ${label}`,
    password: TEMP,
  });
  expect(made.status).toBe(201);
  expect(made.body.user.modules).toEqual(['cbe']);
  await db('users').where({ id: made.body.user.id }).update({ must_change_password: false });
  return login(app, made.body.user.username, TEMP);
}

const label = (p) => `${p.code} - ${p.name}`;
const addPaper = (admin, over = {}) =>
  admin.post('/api/cbe/papers', { code: `P${tag()}`, name: 'A paper', pricePaisa: 100000, ...over });
const student = (over = {}) => ({ regNo: `${crypto.randomInt(1000000, 9999999)}`, name: 'Hira Malik', ...over });
const reg = (paperId, over = {}) => ({
  idempotencyKey: crypto.randomUUID(),
  student: student(),
  lines: [{ paperId, nextDate: nextMonth }],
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
  fr = (await addPaper(adminA, { code: `FR${tag()}`, name: 'Financial Reporting', pricePaisa: 400000 })).body.paper;
  aa = (await addPaper(adminA, { code: `AA${tag()}`, name: 'Audit and Assurance', pricePaisa: 350000 })).body.paper;
});
afterAll(() => db.destroy());

describe('cbe unfreeze paper: the paper list', () => {
  it('the admin adds papers with a code, a name and a fixed fee; bad fees and staff are refused', async () => {
    expect(fr).toMatchObject({ name: 'Financial Reporting', pricePaisa: 400000, active: true });
    expect(fr.code).toMatch(/^FR/);
    expect((await addPaper(adminA, { pricePaisa: 0 })).status).toBe(400);
    expect((await addPaper(adminA, { code: ' ' })).status).toBe(400);
    expect((await addPaper(adminA, { name: '' })).status).toBe(400);
    expect((await addPaper(staffA)).status).toBe(403);
    expect((await staffA.put(`/api/cbe/papers/${fr.id}`, { code: 'X', name: 'X', pricePaisa: 100 })).status).toBe(403);
  });

  it('two papers may share a name but not a code', async () => {
    const a = await addPaper(adminA, { name: 'Same Name' });
    const b = await addPaper(adminA, { name: 'Same Name' });
    expect([a.status, b.status]).toEqual([201, 201]);
    const dup = await addPaper(adminA, { code: ` ${a.body.paper.code.toLowerCase()} `, name: 'Another' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.fields.code).toMatch(/already have a paper with this code/);
  });

  it("each admin's list is their own; hidden papers are not offered to staff", async () => {
    const mine = (await staffA.get('/api/cbe/papers')).body.items.map((p) => p.id);
    expect(mine).toEqual(expect.arrayContaining([fr.id, aa.id]));
    expect((await staffB.get('/api/cbe/papers')).body.items.map((p) => p.id)).not.toContain(fr.id);
    expect((await adminB.put(`/api/cbe/papers/${fr.id}`, { code: 'S', name: 'Steal', pricePaisa: 1 })).status).toBe(
      404,
    );
    const hidden = (await addPaper(adminA)).body.paper;
    await adminA.put(`/api/cbe/papers/${hidden.id}`, { ...hidden, active: false });
    expect((await staffA.get('/api/cbe/papers')).body.items.map((p) => p.id)).not.toContain(hidden.id);
    expect((await adminA.get('/api/cbe/papers?all=1')).body.items.map((p) => p.id)).toContain(hidden.id);
    expect((await staffA.post('/api/cbe/bookings', reg(hidden.id))).status).toBe(400);
  });

  it('a deleted paper (even a used one) disappears for staff but stays in the Deleted list for audit', async () => {
    const fresh = (await addPaper(adminA)).body.paper;
    expect((await staffA.delete(`/api/cbe/papers/${fresh.id}`)).status).toBe(403);
    expect((await adminB.delete(`/api/cbe/papers/${fresh.id}`)).status).toBe(404);
    expect((await adminA.delete(`/api/cbe/papers/${fresh.id}`)).status).toBe(200);
    expect((await adminA.delete(`/api/cbe/papers/${fresh.id}`)).status).toBe(404); // already deleted

    const used = (await addPaper(adminA, { name: 'Used' })).body.paper;
    const sold = (await staffA.post('/api/cbe/bookings', reg(used.id))).body.booking;
    expect((await adminA.delete(`/api/cbe/papers/${used.id}`)).status).toBe(200);

    for (const gone of [fresh, used]) {
      expect((await staffA.get('/api/cbe/papers')).body.items.map((p) => p.id)).not.toContain(gone.id);
      expect((await adminA.get('/api/cbe/papers?all=1')).body.items.map((p) => p.id)).not.toContain(gone.id);
      expect((await adminA.put(`/api/cbe/papers/${gone.id}`, { code: 'X', name: 'X', pricePaisa: 1 })).status).toBe(
        404,
      );
    }
    expect((await staffA.post('/api/cbe/bookings', reg(used.id))).status).toBe(400);
    // The old receipt keeps the deleted paper's code and name.
    const old = (await adminA.get(`/api/cbe/bookings/${sold.id}`)).body.booking;
    expect(old.lines[0]).toMatchObject({ paperCode: used.code, paperName: 'Used' });

    const deleted = (await adminA.get('/api/cbe/papers/deleted')).body.items;
    expect(deleted.map((p) => p.id)).toEqual(expect.arrayContaining([fresh.id, used.id]));
    expect(deleted.find((p) => p.id === used.id)).toMatchObject({ code: used.code, deletedByName: 'Cbe A' });
    expect((await staffA.get('/api/cbe/papers/deleted')).status).toBe(403);
    expect((await adminB.get('/api/cbe/papers/deleted')).body.items.map((p) => p.id)).not.toContain(used.id);
    // The code can be used again after a delete.
    expect((await addPaper(adminA, { code: used.code, name: 'Used again' })).status).toBe(201);
  });
});

describe('cbe unfreeze paper: registrations and payment', () => {
  it('a cash registration keeps the reg no, name, paper and next date; the money is recorded', async () => {
    const body = reg(fr.id, { student: student({ regNo: ' 123 4567 ', name: '  Hira   Malik ' }) });
    const res = await staffA.post('/api/cbe/bookings', body);
    expect(res.status).toBe(201);
    const b = res.body.booking;
    expect(b.number).toMatch(/^CB-\d{6}$/);
    expect(b.student).toEqual({ regNo: '123 4567', name: 'Hira Malik' });
    expect(b.lines).toEqual([
      { paperId: fr.id, paperCode: fr.code, paperName: fr.name, nextDate: nextMonth, pricePaisa: 400000 },
    ]);
    expect(b.paper.name).toBe(label(fr));
    expect(b.totalPaisa).toBe(400000);
    const pay = await db('payments').where({ cbe_booking_id: b.id }).first();
    expect(pay).toMatchObject({ module_key: 'cbe', method: 'cash', verification_status: 'verified' });
    expect(Number(pay.amount_paisa)).toBe(400000);
    const again = await staffA.post('/api/cbe/bookings', body);
    expect(again.status).toBe(200); // the same key never makes a second registration
    expect(again.body.booking.id).toBe(b.id);
  });

  it('several papers on one receipt add up, each with its own date; repeats are refused', async () => {
    const res = await staffA.post(
      '/api/cbe/bookings',
      reg(fr.id, {
        lines: [
          { paperId: fr.id, nextDate: today },
          { paperId: aa.id, nextDate: nextMonth },
        ],
      }),
    );
    expect(res.status).toBe(201);
    expect(res.body.booking.totalPaisa).toBe(750000);
    expect(res.body.booking.lines.map((l) => l.nextDate)).toEqual([today, nextMonth]);
    expect(res.body.booking.paper.name).toBe(`${label(fr)}, ${label(aa)}`);
    const dup = await staffA.post(
      '/api/cbe/bookings',
      reg(fr.id, {
        lines: [
          { paperId: fr.id, nextDate: today },
          { paperId: fr.id, nextDate: nextMonth },
        ],
      }),
    );
    expect(dup.status).toBe(400);
  });

  it("needs a reg no and name, a date that is not in the past, and refuses another team's paper", async () => {
    for (const bad of [{ regNo: ' ' }, { name: '' }]) {
      expect((await staffA.post('/api/cbe/bookings', reg(fr.id, { student: student(bad) }))).status).toBe(400);
    }
    const past = reg(fr.id, { lines: [{ paperId: fr.id, nextDate: '2020-01-01' }] });
    expect((await staffA.post('/api/cbe/bookings', past)).status).toBe(400);
    expect((await staffB.post('/api/cbe/bookings', reg(fr.id))).status).toBe(400);
  });

  it('the date of the next paper is optional: with or without it the registration and its PDF work', async () => {
    const none = await staffA.post('/api/cbe/bookings', reg(fr.id, { lines: [{ paperId: fr.id }] }));
    expect(none.status).toBe(201);
    expect(none.body.booking.lines[0].nextDate).toBeNull();
    const empty = await staffA.post('/api/cbe/bookings', reg(fr.id, { lines: [{ paperId: fr.id, nextDate: null }] }));
    expect(empty.status).toBe(201);
    const mixed = await staffA.post(
      '/api/cbe/bookings',
      reg(fr.id, {
        lines: [
          { paperId: fr.id, nextDate: nextMonth },
          { paperId: aa.id }, // no date for this one
        ],
      }),
    );
    expect(mixed.status).toBe(201);
    expect(mixed.body.booking.lines.map((l) => l.nextDate)).toEqual([nextMonth, null]);
    for (const b of [none, mixed]) {
      const pdf = await staffA.get(`/api/cbe/bookings/${b.body.booking.id}/receipt.pdf`).buffer(true).parse(binary);
      expect(pdf.status).toBe(200);
      expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
    }
    // A date that is given must still be a real date, not in the past.
    expect(
      (await staffA.post('/api/cbe/bookings', reg(fr.id, { lines: [{ paperId: fr.id, nextDate: 'soon' }] }))).status,
    ).toBe(400);
  });

  it('refuses a fee that changed after the screen was opened', async () => {
    expect((await staffA.post('/api/cbe/bookings', reg(fr.id, { expectedTotalPaisa: 1 }))).status).toBe(409);
  });

  it('bank transfer needs a picture; a reference may be left out but never repeated', async () => {
    const send = (client, ref, withPicture = true) => {
      const r = client
        .raw('post', '/api/cbe/bookings')
        .field('data', JSON.stringify(reg(fr.id, { payment: { method: 'bank_transfer', reference: ref } })));
      return withPicture ? r.attach('proof', PNG, { filename: 'p.png', contentType: 'image/png' }) : r;
    };
    expect((await send(staffA, `REF-${tag()}`, false)).status).toBe(400);
    const ref = `CBE-${tag()}`;
    const first = await send(staffA, ref);
    expect(first.status).toBe(201);
    expect(first.body.booking.payment).toMatchObject({ method: 'bank_transfer', reference: ref, hasProof: true });
    expect((await send(staffA2, ref)).status).toBe(409);
    expect((await send(staffA, '')).status).toBe(201);
    const proof = await staffA.get(`/api/cbe/bookings/${first.body.booking.id}/proof`).buffer(true).parse(binary);
    expect(proof.status).toBe(200);
    expect((await staffB.get(`/api/cbe/bookings/${first.body.booking.id}/proof`)).status).toBe(404);
  });

  it('a returning student is found again by registration number', async () => {
    const regNo = `${crypto.randomInt(1000000, 9999999)}`;
    await staffA.post('/api/cbe/bookings', reg(fr.id, { student: student({ regNo, name: 'Zoya Ali' }) }));
    expect((await staffA.get(`/api/cbe/students/lookup?regNo=${regNo}`)).body.student).toEqual({
      regNo,
      name: 'Zoya Ali',
    });
    expect((await staffB.get(`/api/cbe/students/lookup?regNo=${regNo}`)).body.student).toBeNull();
  });
});

describe('cbe unfreeze paper: who sees what, changes and deletes', () => {
  let mine, theirs;
  beforeAll(async () => {
    mine = (await staffA.post('/api/cbe/bookings', reg(fr.id))).body.booking;
    theirs = (await staffA2.post('/api/cbe/bookings', reg(fr.id))).body.booking;
  });

  it('staff see only their own, the admin their team, the accountant all, others none', async () => {
    const numbers = async (c) => (await c.get('/api/cbe/bookings?pageSize=100')).body.items.map((b) => b.number);
    expect(await numbers(staffA)).toContain(mine.number);
    expect(await numbers(staffA)).not.toContain(theirs.number);
    expect(await numbers(adminA)).toEqual(expect.arrayContaining([mine.number, theirs.number]));
    expect(await numbers(accountant)).toEqual(expect.arrayContaining([mine.number, theirs.number]));
    expect(await numbers(adminB)).not.toContain(mine.number);
    expect((await staffA.get(`/api/cbe/bookings/${theirs.id}`)).status).toBe(404);
    expect((await adminB.get(`/api/cbe/bookings/${mine.id}`)).status).toBe(404);
    expect((await otherModule.get('/api/cbe/bookings')).status).toBe(403);
    expect((await master.get('/api/cbe/bookings')).status).toBe(403);
  });

  it('search (also by paper code), person and date filters work, and the downloads follow them', async () => {
    const byReg = (await staffA.get(`/api/cbe/bookings?q=${encodeURIComponent(mine.student.regNo)}`)).body.items;
    expect(byReg.map((b) => b.number)).toContain(mine.number);
    const byCode = (await staffA.get(`/api/cbe/bookings?q=${encodeURIComponent(fr.code)}`)).body.items;
    expect(byCode.map((b) => b.number)).toContain(mine.number);
    const day = `from=${today}&to=${today}`;
    const person = (
      await adminA.get(`/api/cbe/bookings?staffId=${theirs.takenById}&pageSize=100&${day}`)
    ).body.items.map((b) => b.number);
    expect(person).toContain(theirs.number);
    expect(person).not.toContain(mine.number);
    expect((await adminA.get('/api/cbe/bookings?from=2020-01-01&to=2020-01-02')).body.total).toBe(0);

    const ExcelJS = (await import('exceljs')).default;
    const sheet = async (client) => {
      const res = await client.get(`/api/cbe/bookings/export.xlsx?${day}`).buffer(true).parse(binary);
      expect(res.status).toBe(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body);
      const cells = [];
      wb.getWorksheet('Registrations').eachRow((row) => cells.push(row.getCell(1).value));
      return cells;
    };
    expect(await sheet(staffA)).not.toContain(theirs.number);
    expect(await sheet(adminA)).toEqual(expect.arrayContaining([mine.number, theirs.number]));
    const pdf = await adminA.get(`/api/cbe/bookings/export.pdf?${day}`).buffer(true).parse(binary);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('the receipt PDF can be downloaded by the same team only', async () => {
    const pdf = await staffA.get(`/api/cbe/bookings/${mine.id}/receipt.pdf`).buffer(true).parse(binary);
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
    expect((await staffB.get(`/api/cbe/bookings/${mine.id}/receipt.pdf`)).status).toBe(404);
  });

  it('staff can fix the reg no and name only; papers, dates and fee stay', async () => {
    const fix = { student: { regNo: mine.student.regNo, name: 'Hira M. Malik' } };
    const res = await staffA.put(`/api/cbe/bookings/${mine.id}`, fix);
    expect(res.status).toBe(200);
    expect(res.body.booking.student.name).toBe('Hira M. Malik');
    expect(res.body.booking.totalPaisa).toBe(mine.totalPaisa);
    expect(res.body.booking.lines).toEqual(mine.lines);
    expect((await staffA.put(`/api/cbe/bookings/${mine.id}`, fix)).status).toBe(400); // nothing changed
    expect((await staffA.put(`/api/cbe/bookings/${theirs.id}`, fix)).status).toBe(404);
    expect((await accountant.put(`/api/cbe/bookings/${mine.id}`, fix)).status).toBe(403);
    const logged = await db('audit_log').where({ action: 'cbe_booking_edited', entity_id: String(mine.id) });
    expect(logged).toHaveLength(1);
  });

  it('only the admin deletes a registration, with a reason; it moves to the Deleted list and the money goes', async () => {
    const doomed = (await staffA.post('/api/cbe/bookings', reg(fr.id))).body.booking;
    expect((await staffA.delete(`/api/cbe/bookings/${doomed.id}`, { reason: 'Wrong student' })).status).toBe(403);
    expect((await adminB.delete(`/api/cbe/bookings/${doomed.id}`, { reason: 'Wrong student' })).status).toBe(404);
    expect((await adminA.delete(`/api/cbe/bookings/${doomed.id}`, {})).status).toBe(400);
    expect((await adminA.delete(`/api/cbe/bookings/${doomed.id}`, { reason: 'Wrong student' })).status).toBe(200);
    expect((await adminA.get(`/api/cbe/bookings/${doomed.id}`)).status).toBe(404);
    expect((await adminA.get('/api/cbe/bookings?pageSize=100')).body.items.map((b) => b.id)).not.toContain(doomed.id);
    expect(await db('payments').where({ cbe_booking_id: doomed.id })).toHaveLength(0);
    const note = await db('audit_log')
      .where({ action: 'cbe_booking_deleted', entity_id: String(doomed.id) })
      .first();
    expect(note.details.reason).toBe('Wrong student');

    // Nothing vanishes: the admin finds it under "Deleted", with who, when and why.
    const deleted = (await adminA.get('/api/cbe/bookings/deleted?pageSize=100')).body;
    const row = deleted.items.find((b) => b.id === doomed.id);
    expect(row).toMatchObject({
      number: doomed.number,
      deleteReason: 'Wrong student',
      deletedByName: 'Cbe A',
      totalPaisa: 400000,
    });
    expect(row.student.regNo).toBe(doomed.student.regNo);
    expect(row.deletedAt).toBeTruthy();
    expect((await adminA.get(`/api/cbe/bookings/deleted?q=Wrong`)).body.items.map((b) => b.id)).toContain(doomed.id);
    expect((await adminA.get(`/api/cbe/bookings/deleted?q=${doomed.number}`)).body.total).toBe(1);
    // Staff see their own deleted sales with the reason; other teams' staff see none; the accountant sees all (read-only).
    const ownDeleted = await staffA.get('/api/cbe/bookings/deleted?pageSize=100');
    expect(ownDeleted.status).toBe(200);
    expect(ownDeleted.body.items.find((b) => b.id === doomed.id)).toMatchObject({
      deleteReason: expect.any(String),
      deletedByName: expect.any(String),
    });
    expect((await staffB.get('/api/cbe/bookings/deleted?pageSize=100')).body.items.map((b) => b.id)).not.toContain(
      doomed.id,
    );
    const seenByAccountant = await accountant.get('/api/cbe/bookings/deleted?pageSize=100');
    expect(seenByAccountant.status).toBe(200);
    expect(seenByAccountant.body.items.map((b) => b.id)).toContain(doomed.id);
    expect((await adminB.get('/api/cbe/bookings/deleted?pageSize=100')).body.items.map((b) => b.id)).not.toContain(
      doomed.id,
    );
  });
});

describe('cbe unfreeze paper: the money pages', () => {
  it('CBE payments show in the accountant pages for the cbe module only', async () => {
    const res = await staffA.post('/api/cbe/bookings', reg(fr.id, { student: student({ name: 'Money Check' }) }));
    const n = res.body.booking.number;
    const days = (await adminA.get('/api/deposits/days?module=cbe')).body.days;
    expect(days.find((d) => d.day === today).salesPaisa).toBeGreaterThanOrEqual(400000);
    expect((await adminA.get('/api/deposits/days?module=books')).status).toBe(403);
    const report = (await adminA.get(`/api/reports/daily?module=cbe&from=${today}&to=${today}`)).body;
    expect(report.totals.orders).toBeGreaterThan(0);
    expect(report.totals.pages).toBe(0);
    // The deposit page lists the registration by the ACCA reg no.
    const orders = (await adminA.get(`/api/deposits/days/${today}/orders?module=cbe`)).body.items;
    expect(orders.find((o) => o.orderNumber === n).vuId).toBe(res.body.booking.student.regNo);
  });
});

describe('cbe unfreeze paper: the standard paper list', () => {
  const DEFAULTS = [
    ['LW-GLOBAL/F4', 'Corporate and Business Law'],
    ['FA1', 'Recording Financial Transactions'],
    ['MA1', 'Management Information'],
    ['FA2', 'Maintaining Financial Records'],
    ['MA2', 'Managing Costs and Finance'],
    ['FBT/F1', 'Business and Technology'],
    ['FMA/F2', 'Management Accounting'],
    ['FFA/F3', 'Financial Accounting'],
    ['LW-ENG/F4', 'Corporate and Business Law'],
  ];

  it('a new CBE admin starts with the nine standard papers at Rs 2,000, and staff can use them', async () => {
    const admin = await newAdmin('Std');
    const staff = await newStaff(admin, 'Std');
    const papers = (await admin.get('/api/cbe/papers?all=1')).body.items;
    expect(papers.map((p) => [p.code, p.name]).sort()).toEqual([...DEFAULTS].sort());
    expect(papers.every((p) => p.pricePaisa === 200000 && p.active)).toBe(true);
    expect((await staff.get('/api/cbe/papers')).body.items).toHaveLength(9);

    // The admin can sell with one at once, then edit, hide, delete or add as they like.
    const fa1 = papers.find((p) => p.code === 'FA1');
    const sold = await staff.post('/api/cbe/bookings', reg(fa1.id));
    expect(sold.status).toBe(201);
    expect(sold.body.booking.totalPaisa).toBe(200000);
    const edited = await admin.put(`/api/cbe/papers/${fa1.id}`, { ...fa1, pricePaisa: 250000 });
    expect(edited.body.paper.pricePaisa).toBe(250000);
    const ma1 = papers.find((p) => p.code === 'MA1');
    expect((await admin.delete(`/api/cbe/papers/${ma1.id}`)).status).toBe(200);
    expect((await addPaper(admin, { code: 'NEW1', name: 'New Paper' })).status).toBe(201);

    // A registration with many papers still fits the printed PDF sheet.
    const many = await staff.post(
      '/api/cbe/bookings',
      reg(fa1.id, { lines: papers.slice(0, 5).map((p) => ({ paperId: p.id, nextDate: nextMonth })) }),
    );
    expect(many.status).toBe(201);
    const pdf = await staff.get(`/api/cbe/bookings/${many.body.booking.id}/receipt.pdf`).buffer(true).parse(binary);
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
    // Six papers would not fit the sheet, so the limit is five.
    const six = await staff.post(
      '/api/cbe/bookings',
      reg(fa1.id, { lines: papers.slice(0, 6).map((p) => ({ paperId: p.id, nextDate: nextMonth })) }),
    );
    expect(six.status).toBe(400);

    // Taking the module away and giving it back never duplicates or resets what the admin changed.
    const me = (await master.get('/api/accounts')).body.items.find((u) => u.fullName === 'Cbe Std');
    await master.put(`/api/accounts/${me.id}/modules`, { modules: [] });
    await master.put(`/api/accounts/${me.id}/modules`, { modules: ['cbe'] });
    const again = (await admin.get('/api/cbe/papers?all=1')).body.items;
    expect(again.filter((p) => p.code === 'FA1')).toHaveLength(1);
    expect(again.find((p) => p.code === 'FA1').pricePaisa).toBe(250000);
  });

  it('other admins and staff do not get the list', async () => {
    const campus = await db('campuses').where({ code: 'ZITM' }).first('id');
    const made = await master.post('/api/accounts', {
      role: 'campus_admin',
      campusId: campus.id,
      username: `cb.other.${tag()}`,
      fullName: 'Short Only',
      password: TEMP,
      modules: ['short'],
    });
    expect(made.status).toBe(201);
    expect(await db('cbe_papers').where({ team_id: made.body.user.id })).toHaveLength(0);
    const zitm = await db('users').where({ username: 'zitm_admin' }).first('id');
    expect(await db('cbe_papers').where({ team_id: zitm.id })).toHaveLength(0);
  });
});

describe('cbe unfreeze paper: the same paper registered again', () => {
  it('finds earlier registrations of the same reg no and paper, so staff can be warned (never blocked)', async () => {
    const regNo = `${crypto.randomInt(1000000, 9999999)}`;
    const first = (await staffA.post('/api/cbe/bookings', reg(fr.id, { student: student({ regNo }) }))).body.booking;
    const ask = (client, r, ids) => client.get(`/api/cbe/duplicates?regNo=${encodeURIComponent(r)}&paperIds=${ids}`);

    const hit = (await ask(staffA2, ` ${regNo.toLowerCase()} `, `${fr.id},${aa.id}`)).body.items;
    expect(hit).toEqual([expect.objectContaining({ paperId: fr.id, number: first.number })]); // only the paper registered
    expect((await ask(staffA, regNo, `${aa.id}`)).body.items).toEqual([]); // another paper: nothing
    expect((await ask(staffA, '9999999', `${fr.id}`)).body.items).toEqual([]); // another student: nothing
    // The same registration again is still allowed.
    expect((await staffA.post('/api/cbe/bookings', reg(fr.id, { student: student({ regNo }) }))).status).toBe(201);
    expect((await ask(staffA, regNo, `${fr.id}`)).body.items).toHaveLength(2);
    // Another team does not see it; bad input is refused.
    expect((await ask(staffB, regNo, `${fr.id}`)).body.items).toEqual([]);
    expect((await ask(staffA, regNo, 'abc')).status).toBe(400);
    expect((await ask(staffA, ' ', `${fr.id}`)).status).toBe(400);
    expect((await ask(accountant, regNo, `${fr.id}`)).status).toBe(403);
    // A deleted registration no longer counts.
    await adminA.delete(`/api/cbe/bookings/${first.id}`, { reason: 'Mistake' });
    expect((await ask(staffA, regNo, `${fr.id}`)).body.items).toHaveLength(1);
  });
});

describe('cbe unfreeze paper: no list by paper and date', () => {
  it('the page and its downloads are gone, but the next paper date is still saved on the registration', async () => {
    for (const url of ['/api/cbe/by-paper', '/api/cbe/by-paper/export.xlsx', '/api/cbe/by-paper/export.pdf']) {
      expect([403, 404], url).toContain((await adminA.get(url)).status);
    }
    const day = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
    const res = await staffA.post(
      '/api/cbe/bookings',
      reg(fr.id, { student: student({ name: 'Date Kept' }), lines: [{ paperId: fr.id, nextDate: day }] }),
    );
    expect(res.status).toBe(201);
    expect(res.body.booking.lines[0].nextDate).toBe(day);
  });
});
