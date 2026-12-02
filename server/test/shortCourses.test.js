// Module 2: Short Courses. Courses belong to one admin's team; staff book students and take the payment.
import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pakistanDay } from '@skans/shared';
import { PASSWORD, PNG, binary, login, makeContext } from './helpers.js';

const { app, db } = makeContext();
const TEMP = 'Temporary-pass-2026';
const tag = () => Math.random().toString(36).slice(2, 8);
let master, accountant, adminA, adminB, staffA, staffA2, staffB, booksOnly;
let course, plainCourse;

async function newAdmin(label) {
  const campus = await db('campuses').where({ code: 'ZITM' }).first('id');
  const made = await master.post('/api/accounts', {
    role: 'campus_admin',
    campusId: campus.id,
    username: `sc.${label}.${tag()}`,
    fullName: `Short ${label}`,
    password: TEMP,
    modules: ['short'],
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
  expect(made.body.user.modules).toEqual(['short']);
  await db('users').where({ id: made.body.user.id }).update({ must_change_password: false });
  return login(app, made.body.user.username, TEMP);
}

const student = (over = {}) => ({
  name: 'Ayesha Khan',
  fatherName: 'Khalid Khan',
  dob: '2001-04-12',
  mobile: `03${crypto.randomInt(100000000, 999999999)}`,
  address: 'House 5, Street 2, Rawalpindi',
  ...over,
});
const booking = (courseId, { applyDiscount, ...over } = {}) => ({
  idempotencyKey: crypto.randomUUID(),
  student: student(),
  lines: [{ courseId, applyDiscount: Boolean(applyDiscount) }],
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
  booksOnly = await login(app, 'zitm_staff', PASSWORD); // has Book Sales only
  course = (
    await adminA.post('/api/short/courses', { name: 'Graphic Design', pricePaisa: 500000, discountPaisa: 50000 })
  ).body.course;
  plainCourse = (await adminA.post('/api/short/courses', { name: `Typing ${tag()}`, pricePaisa: 300000 })).body.course;
});
afterAll(() => db.destroy());

describe('short courses: the course list', () => {
  it('the admin adds courses with a price and an optional approved discount', async () => {
    expect(course).toMatchObject({ name: 'Graphic Design', pricePaisa: 500000, discountPaisa: 50000, active: true });
    expect(plainCourse.discountPaisa).toBeNull();
  });

  it('refuses a repeated name, a discount that is not below the price, and staff adding courses', async () => {
    const dup = await adminA.post('/api/short/courses', { name: ' graphic  design ', pricePaisa: 100000 });
    expect(dup.status).toBe(409);
    const bad = await adminA.post('/api/short/courses', {
      name: 'Bad Discount',
      pricePaisa: 100000,
      discountPaisa: 100000,
    });
    expect(bad.status).toBe(400);
    expect((await staffA.post('/api/short/courses', { name: 'Sneaky', pricePaisa: 100 })).status).toBe(403);
    expect((await staffA.put(`/api/short/courses/${course.id}`, { name: 'Sneaky', pricePaisa: 100 })).status).toBe(403);
  });

  it("each admin's list is their own; staff see only active courses of their admin", async () => {
    const mine = (await adminA.get('/api/short/courses')).body.items.map((c) => c.id);
    expect(mine).toEqual(expect.arrayContaining([course.id, plainCourse.id]));
    expect((await adminB.get('/api/short/courses')).body.items.map((c) => c.id)).not.toContain(course.id);
    expect((await staffB.get('/api/short/courses')).body.items.map((c) => c.id)).not.toContain(course.id);
    expect((await adminB.put(`/api/short/courses/${course.id}`, { name: 'Taken', pricePaisa: 1000 })).status).toBe(404);

    const off = (await adminA.post('/api/short/courses', { name: `Old ${tag()}`, pricePaisa: 100000 })).body.course;
    await adminA.put(`/api/short/courses/${off.id}`, { name: off.name, pricePaisa: 100000, active: false });
    expect((await staffA.get('/api/short/courses')).body.items.map((c) => c.id)).not.toContain(off.id);
    expect((await adminA.get('/api/short/courses?all=1')).body.items.map((c) => c.id)).toContain(off.id);
  });

  it('is closed to people without the module', async () => {
    expect((await booksOnly.get('/api/short/courses')).status).toBe(403);
    expect((await booksOnly.get('/api/short/bookings')).status).toBe(403);
  });
});

describe('short courses: bookings and payment', () => {
  it('books a student in cash with the approved discount and gives a numbered receipt', async () => {
    const res = await staffA.post(
      '/api/short/bookings',
      booking(course.id, { applyDiscount: true, expectedTotalPaisa: 450000 }),
    );
    expect(res.status).toBe(201);
    const b = res.body.booking;
    expect(b.number).toMatch(/^SC-\d{6}$/);
    expect(b).toMatchObject({ pricePaisa: 500000, discountPaisa: 50000, totalPaisa: 450000, staffName: 'Staff A' });
    expect(b.student).toMatchObject({ name: 'Ayesha Khan', fatherName: 'Khalid Khan', dob: '2001-04-12' });
    expect(b.course.name).toBe('Graphic Design');
    // Full price when no discount is ticked.
    const full = await staffA.post('/api/short/bookings', booking(course.id));
    expect(full.body.booking.totalPaisa).toBe(500000);
    expect(full.body.booking.number).not.toBe(b.number);
  });

  it('refuses a wrong amount, a discount the course does not have, and a course of another team', async () => {
    expect((await staffA.post('/api/short/bookings', booking(course.id, { expectedTotalPaisa: 1 }))).status).toBe(409);
    expect((await staffA.post('/api/short/bookings', booking(plainCourse.id, { applyDiscount: true }))).status).toBe(
      400,
    );
    expect((await staffB.post('/api/short/bookings', booking(course.id))).status).toBe(400);
    const missing = booking(course.id);
    delete missing.student.fatherName;
    expect((await staffA.post('/api/short/bookings', missing)).status).toBe(400);
  });

  it('one booking holds several courses on one receipt; each line has its own discount', async () => {
    const body = {
      idempotencyKey: crypto.randomUUID(),
      student: student(),
      lines: [{ courseId: course.id, applyDiscount: true }, { courseId: plainCourse.id }],
      payment: { method: 'cash' },
      expectedTotalPaisa: 450000 + 300000,
    };
    const res = await staffA.post('/api/short/bookings', body);
    expect(res.status).toBe(201);
    const b = res.body.booking;
    expect(b.lines.map((l) => [l.courseName, l.pricePaisa, l.discountPaisa, l.amountPaisa])).toEqual([
      ['Graphic Design', 500000, 50000, 450000],
      [plainCourse.name, 300000, 0, 300000],
    ]);
    expect(b).toMatchObject({ pricePaisa: 800000, discountPaisa: 50000, totalPaisa: 750000 });
    expect(b.course.name).toBe(`Graphic Design, ${plainCourse.name}`);
    // One payment for the whole receipt.
    const pays = await db('payments').where({ short_booking_id: b.id });
    expect(pays.map((p) => Number(p.amount_paisa))).toEqual([750000]);
    // It shows in the list with its lines, and the receipt PDF still works.
    const listed = (await staffA.get(`/api/short/bookings?q=${b.number}`)).body.items[0];
    expect(listed.lines).toHaveLength(2);
    const pdf = await staffA.get(`/api/short/bookings/${b.id}/receipt.pdf`).buffer(true);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    // The same course twice, a discount a course does not have, and a course of another team are refused.
    const again = (lines) =>
      staffA.post('/api/short/bookings', { ...body, idempotencyKey: crypto.randomUUID(), lines });
    expect((await again([{ courseId: course.id }, { courseId: course.id }])).status).toBe(400);
    expect((await again([{ courseId: plainCourse.id, applyDiscount: true }])).status).toBe(400);
    expect((await again([])).status).toBe(400);
    expect(
      (
        await staffB.post('/api/short/bookings', {
          ...body,
          idempotencyKey: crypto.randomUUID(),
          lines: [{ courseId: course.id }],
        })
      ).status,
    ).toBe(400);
    // A wrong total on screen is refused instead of charging another amount.
    expect(
      (
        await staffA.post('/api/short/bookings', {
          ...body,
          idempotencyKey: crypto.randomUUID(),
          expectedTotalPaisa: 1,
        })
      ).status,
    ).toBe(409);
  });

  it('pressing Save twice gives the same booking', async () => {
    const body = booking(course.id);
    const first = await staffA.post('/api/short/bookings', body);
    const second = await staffA.post('/api/short/bookings', body);
    expect(second.status).toBe(200);
    expect(second.body.booking.id).toBe(first.body.booking.id);
  });

  it('the mobile number is optional; a typed one must still look like a number', async () => {
    const without = booking(course.id, { student: student({ mobile: '' }) });
    const saved = await staffA.post('/api/short/bookings', without);
    expect(saved.status).toBe(201);
    expect(saved.body.booking.student.mobile).toBe('');
    // Left out completely is fine too.
    const noField = booking(course.id);
    delete noField.student.mobile;
    expect((await staffA.post('/api/short/bookings', noField)).status).toBe(201);
    // The receipt PDF still opens, and the sale is found by its receipt number.
    const pdf = await staffA.get(`/api/short/bookings/${saved.body.booking.id}/receipt.pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await staffA.get(`/api/short/bookings?q=${saved.body.booking.number}`)).body.items).toHaveLength(1);
    // A number that is typed must be valid.
    const bad = await staffA.post('/api/short/bookings', booking(course.id, { student: student({ mobile: 'abc' }) }));
    expect(bad.status).toBe(400);
    // Fixing the details later can also take the number away.
    const had = (await staffA.post('/api/short/bookings', booking(course.id))).body.booking;
    const fixed = await staffA.put(`/api/short/bookings/${had.id}`, { student: { ...had.student, mobile: '' } });
    expect(fixed.status).toBe(200);
    expect(fixed.body.booking.student.mobile).toBe('');
  });

  it('a bank transfer needs a picture, and a bank reference can be used only once', async () => {
    const ref = `SC-${crypto.randomUUID()}`;
    const send = (body, withPicture = true) => {
      let req = staffA.raw('post', '/api/short/bookings').field('data', JSON.stringify(body));
      if (withPicture) req = req.attach('proof', PNG, { filename: 'p.png', contentType: 'image/png' });
      return req;
    };
    const transfer = () => booking(course.id, { payment: { method: 'bank_transfer', reference: ref } });
    expect((await send(transfer(), false)).status).toBe(400);
    const ok = await send(transfer());
    expect(ok.status).toBe(201);
    expect(ok.body.booking.payment).toMatchObject({ method: 'bank_transfer', reference: ref, hasProof: true });
    expect((await send(transfer())).status).toBe(409);
    const pic = await staffA.get(`/api/short/bookings/${ok.body.booking.id}/proof`);
    expect(pic.status).toBe(200);
    expect((await staffB.get(`/api/short/bookings/${ok.body.booking.id}/proof`)).status).toBe(404);
  });
});

describe('short courses: who sees a booking', () => {
  let b;
  beforeAll(async () => {
    b = (await staffA.post('/api/short/bookings', booking(course.id))).body.booking;
  });

  it('the staff member who took it, their admin and the accountant; nobody else', async () => {
    for (const who of [staffA, adminA, accountant])
      expect((await who.get(`/api/short/bookings/${b.id}`)).status).toBe(200);
    for (const who of [staffA2, staffB, adminB])
      expect((await who.get(`/api/short/bookings/${b.id}`)).status).toBe(404);
    expect((await adminA.get(`/api/short/bookings?q=${b.number}`)).body.items.map((x) => x.id)).toEqual([b.id]);
    expect((await adminB.get(`/api/short/bookings?q=${b.number}`)).body.items).toEqual([]);
    expect((await staffA2.get(`/api/short/bookings?q=${b.number}`)).body.items).toEqual([]);
  });

  it('the booking carries the campus name, address and phones for the receipt', async () => {
    const zitm = await db('campuses').where({ code: 'ZITM' }).first();
    expect(b.campus).toMatchObject({ code: 'ZITM', name: zitm.name, address: zitm.address, phones: zitm.phones });
    expect(b.campus.address.length).toBeGreaterThan(5);
    expect(b.campus.phones.length).toBeGreaterThan(0);
  });
  it('the receipt downloads as a PDF for the same team only', async () => {
    const pdf = await staffA.get(`/api/short/bookings/${b.id}/receipt.pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await staffB.get(`/api/short/bookings/${b.id}/receipt.pdf`)).status).toBe(404);
  });
  it('a returning student is found by mobile number inside the team only', async () => {
    const found = await staffA.get(`/api/short/students/lookup?mobile=${b.student.mobile}`);
    expect(found.body.student).toMatchObject({ name: 'Ayesha Khan', fatherName: 'Khalid Khan', dob: '2001-04-12' });
    expect((await staffB.get(`/api/short/students/lookup?mobile=${b.student.mobile}`)).body.student).toBeNull();
    expect((await staffA.get('/api/short/students/lookup?mobile=abc')).status).toBe(400);
  });

  it('staff fix the details; the course and amount cannot change', async () => {
    const edit = await staffA.put(`/api/short/bookings/${b.id}`, {
      student: { ...b.student, name: 'Ayesha K. Khan', address: 'New address, Rawalpindi' },
    });
    expect(edit.status).toBe(200);
    expect(edit.body.booking.student.name).toBe('Ayesha K. Khan');
    expect(edit.body.booking.totalPaisa).toBe(b.totalPaisa);
    expect(edit.body.booking.editCount).toBe(1);
    expect((await staffA.put(`/api/short/bookings/${b.id}`, { student: edit.body.booking.student })).status).toBe(400);
    expect((await staffB.put(`/api/short/bookings/${b.id}`, { student: b.student })).status).toBe(404);
    expect((await accountant.put(`/api/short/bookings/${b.id}`, { student: b.student })).status).toBe(403);
    const log = await db('audit_log').where({ action: 'short_booking_edited', entity_id: String(b.id) });
    expect(log).toHaveLength(1);
    expect(log[0].before.name).toBe('Ayesha Khan');
  });

  it('only the admin deletes, with a reason; the booking disappears and a locked note stays', async () => {
    const own = (await staffA.post('/api/short/bookings', booking(course.id))).body.booking;
    expect((await staffA.delete(`/api/short/bookings/${own.id}`, { reason: 'Mistake made' })).status).toBe(403);
    expect((await adminB.delete(`/api/short/bookings/${own.id}`, { reason: 'Not mine' })).status).toBe(404);
    expect((await adminA.delete(`/api/short/bookings/${own.id}`, {})).status).toBe(400);
    expect((await adminA.delete(`/api/short/bookings/${own.id}`, { reason: 'Wrong course chosen' })).status).toBe(200);
    expect((await adminA.get(`/api/short/bookings/${own.id}`)).status).toBe(404);
    expect((await adminA.get(`/api/short/bookings?q=${own.number}`)).body.items).toEqual([]);
    const note = await db('audit_log')
      .where({ action: 'short_booking_deleted', entity_id: String(own.id) })
      .first();
    expect(note.details.reason).toBe('Wrong course chosen');
  });
});

describe('short courses: filters, downloads and removing a course', () => {
  const today = pakistanDay();
  const sheetNumbers = async (client, query) => {
    const res = await client.get(`/api/short/bookings/export.xlsx?${query}`).buffer(true).parse(binary);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body);
    const cells = [];
    wb.getWorksheet('Bookings').eachRow((row) => cells.push(row.getCell(1).value));
    return cells;
  };

  it('the list filters by person and dates; staff stay limited to their own', async () => {
    const mine = (await staffA.post('/api/short/bookings', booking(plainCourse.id))).body.booking;
    const other = (await staffA2.post('/api/short/bookings', booking(plainCourse.id))).body.booking;

    const takers = (await adminA.get('/api/short/takers')).body.items.map((t) => t.id);
    expect(takers).toContain(other.takenById);
    const bTakers = (await adminB.get('/api/short/takers')).body.items.map((t) => t.id);
    expect(bTakers).not.toContain(other.takenById); // another team's people never appear

    const byPerson = (await adminA.get(`/api/short/bookings?staffId=${other.takenById}&pageSize=100`)).body.items;
    expect(byPerson.map((b) => b.number)).toContain(other.number);
    expect(byPerson.map((b) => b.number)).not.toContain(mine.number);

    const onDay = (await adminA.get(`/api/short/bookings?from=${today}&to=${today}&pageSize=100`)).body.items;
    expect(onDay.map((b) => b.number)).toEqual(expect.arrayContaining([mine.number, other.number]));
    const past = (await adminA.get('/api/short/bookings?from=2020-01-01&to=2020-01-02')).body;
    expect(past.total).toBe(0);

    const own = (await staffA.get('/api/short/bookings?pageSize=100')).body.items.map((b) => b.number);
    expect(own).toContain(mine.number);
    expect(own).not.toContain(other.number);
    // Asking for someone else's bookings still returns only what the staff member may see: nothing.
    expect((await staffA.get(`/api/short/bookings?staffId=${other.takenById}`)).body.total).toBe(0);
  });

  it('Excel and PDF downloads follow the same rules as the list', async () => {
    const mine = (await staffA.post('/api/short/bookings', booking(plainCourse.id))).body.booking;
    const theirs = (await staffA2.post('/api/short/bookings', booking(plainCourse.id))).body.booking;
    const day = `from=${today}&to=${today}`;

    const staffSheet = await sheetNumbers(staffA, day);
    expect(staffSheet).toContain(mine.number);
    expect(staffSheet).not.toContain(theirs.number);
    expect(await sheetNumbers(adminA, day)).toEqual(expect.arrayContaining([mine.number, theirs.number]));
    expect(await sheetNumbers(accountant, day)).toEqual(expect.arrayContaining([mine.number, theirs.number]));
    expect(await sheetNumbers(adminB, day)).not.toContain(mine.number);

    const pdf = await adminA.get(`/api/short/bookings/export.pdf?${day}`).buffer(true).parse(binary);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
    expect((await adminA.get('/api/short/bookings/export.xlsx?from=not-a-date')).status).toBe(400);
  });

  it('a deleted course (even a booked one) disappears for staff but stays in the Deleted list; only its own admin may', async () => {
    const fresh = (await adminA.post('/api/short/courses', { name: `Temp ${tag()}`, pricePaisa: 100000 })).body.course;
    expect((await staffA.delete(`/api/short/courses/${fresh.id}`)).status).toBe(403);
    expect((await adminB.delete(`/api/short/courses/${fresh.id}`)).status).toBe(404);
    expect((await adminA.delete(`/api/short/courses/${fresh.id}`)).status).toBe(200);
    expect((await adminA.delete(`/api/short/courses/${fresh.id}`)).status).toBe(404); // already deleted

    const used = (await adminA.post('/api/short/courses', { name: `Used ${tag()}`, pricePaisa: 100000 })).body.course;
    const sold = (await staffA.post('/api/short/bookings', booking(used.id))).body.booking;
    expect((await adminA.delete(`/api/short/courses/${used.id}`)).status).toBe(200);
    for (const gone of [fresh, used]) {
      expect((await adminA.get('/api/short/courses?all=1')).body.items.map((c) => c.id)).not.toContain(gone.id);
      expect((await staffA.get('/api/short/courses')).body.items.map((c) => c.id)).not.toContain(gone.id);
      expect((await adminA.put(`/api/short/courses/${gone.id}`, { name: 'X', pricePaisa: 100 })).status).toBe(404);
    }
    expect((await staffA.post('/api/short/bookings', booking(used.id))).status).toBe(400);
    expect((await adminA.get(`/api/short/bookings/${sold.id}`)).body.booking.course.name).toBe(used.name);

    const deleted = (await adminA.get('/api/short/courses/deleted')).body.items;
    expect(deleted.map((c) => c.id)).toEqual(expect.arrayContaining([fresh.id, used.id]));
    expect(deleted.find((c) => c.id === used.id).deletedByName).toBe('Short A');
    expect((await staffA.get('/api/short/courses/deleted')).status).toBe(403);
    expect((await adminB.get('/api/short/courses/deleted')).body.items.map((c) => c.id)).not.toContain(used.id);
    // The name can be used again after a delete.
    expect((await adminA.post('/api/short/courses', { name: used.name, pricePaisa: 100000 })).status).toBe(201);
  });

  it('a deleted booking moves to the Deleted list with who, when and why', async () => {
    const doomed = (await staffA.post('/api/short/bookings', booking(plainCourse.id))).body.booking;
    expect((await adminA.delete(`/api/short/bookings/${doomed.id}`, { reason: 'Wrong course chosen' })).status).toBe(
      200,
    );
    expect((await adminA.get('/api/short/bookings?pageSize=100')).body.items.map((b) => b.id)).not.toContain(doomed.id);
    const row = (await adminA.get('/api/short/bookings/deleted?pageSize=100')).body.items.find(
      (b) => b.id === doomed.id,
    );
    expect(row).toMatchObject({ number: doomed.number, deleteReason: 'Wrong course chosen', deletedByName: 'Short A' });
    expect(row.deletedAt).toBeTruthy();
    expect((await adminA.get(`/api/short/bookings/deleted?q=${doomed.number}`)).body.total).toBe(1);
    // Staff see their own deleted sales with the reason; other teams' staff see none; the accountant sees all (read-only).
    const ownDeleted = await staffA.get('/api/short/bookings/deleted?pageSize=100');
    expect(ownDeleted.status).toBe(200);
    expect(ownDeleted.body.items.find((b) => b.id === doomed.id)).toMatchObject({
      deleteReason: expect.any(String),
      deletedByName: expect.any(String),
    });
    expect((await staffB.get('/api/short/bookings/deleted?pageSize=100')).body.items.map((b) => b.id)).not.toContain(
      doomed.id,
    );
    const seenByAccountant = await accountant.get('/api/short/bookings/deleted?pageSize=100');
    expect(seenByAccountant.status).toBe(200);
    expect(seenByAccountant.body.items.map((b) => b.id)).toContain(doomed.id);
    expect((await adminB.get('/api/short/bookings/deleted?pageSize=100')).body.items.map((b) => b.id)).not.toContain(
      doomed.id,
    );
  });
});
