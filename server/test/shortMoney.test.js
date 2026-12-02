// Short Courses money (phase B): payments carry their module; deposits, bank transfers, cash and reports are
// per module; each accountant sees only the modules they were given.
import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, PNG, login, makeContext, newOrder } from './helpers.js';

const { app, db } = makeContext();
const TEMP = 'Temporary-pass-2026';
const tag = () => Math.random().toString(36).slice(2, 8);
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());

let master, admin, staff, shortOnlyAdmin, accShort, accBooks, accBoth, course;

async function newAccount(role, extra) {
  const campus = await db('campuses').where({ code: 'ZITM' }).first('id');
  const made = await master.post('/api/accounts', {
    role,
    username: `sm.${role}.${tag()}`,
    fullName: `Money ${role}`,
    password: TEMP,
    ...(role === 'campus_admin' && { campusId: campus.id }),
    ...extra,
  });
  expect(made.status).toBe(201);
  await db('users').where({ id: made.body.user.id }).update({ must_change_password: false });
  return login(app, made.body.user.username, TEMP);
}

const student = () => ({
  name: 'Money Student',
  fatherName: 'Money Father',
  dob: '2000-01-01',
  mobile: `03${crypto.randomInt(100000000, 999999999)}`,
  address: 'Some Street, Rawalpindi',
});
const booking = (courseId, { applyDiscount, ...over } = {}) => ({
  idempotencyKey: crypto.randomUUID(),
  student: student(),
  lines: [{ courseId, applyDiscount: Boolean(applyDiscount) }],
  payment: { method: 'cash' },
  ...over,
});
const book = (who, over) => who.post('/api/short/bookings', booking(course.id, over));
const send = (who, body) => {
  let req = who.raw('post', '/api/deposits').field('data', JSON.stringify(body));
  for (let i = 0; i < body.receipts.length; i += 1)
    req = req.attach('receipts', PNG, { filename: `r${i}.png`, contentType: 'image/png' });
  return req;
};
const dayOf = async (who, module) =>
  (await who.get(`/api/deposits/days?module=${module}`)).body.days.find((d) => d.day === today) ?? {
    salesPaisa: 0,
    duePaisa: 0,
    pendingPaisa: 0,
  };

beforeAll(async () => {
  master = await login(app, 'master', PASSWORD);
  admin = await newAccount('campus_admin', { modules: ['books', 'short'] });
  shortOnlyAdmin = await newAccount('campus_admin', { modules: ['short'] });
  const made = await admin.post('/api/users', { username: `sm.s.${tag()}`, fullName: 'Money Staff', password: TEMP });
  expect(made.body.user.modules).toEqual(['books', 'short']);
  await db('users').where({ id: made.body.user.id }).update({ must_change_password: false });
  staff = await login(app, made.body.user.username, TEMP);
  accShort = await newAccount('accountant', { modules: ['short'] });
  accBooks = await newAccount('accountant', { modules: ['books'] });
  accBoth = await newAccount('accountant', { modules: ['books', 'short'] });
  course = (await admin.post('/api/short/courses', { name: `Money ${tag()}`, pricePaisa: 400000 })).body.course;
});
afterAll(() => db.destroy());

describe('short course money: one admin, two modules', () => {
  it('a short-course sale counts only in the Short Courses days, never in Book Sales', async () => {
    const booksBefore = await dayOf(admin, 'books');
    const shortBefore = await dayOf(admin, 'short');
    expect((await book(staff)).status).toBe(201);
    const booksAfter = await dayOf(admin, 'books');
    const shortAfter = await dayOf(admin, 'short');
    expect(booksAfter.salesPaisa).toBe(booksBefore.salesPaisa);
    expect(shortAfter.salesPaisa).toBe(shortBefore.salesPaisa + 400000);
    expect(shortAfter.cashPaisa).toBe((shortBefore.cashPaisa ?? 0) + 400000);

    // And the other way round: a book order never lands in the short days.
    await staff.post('/api/orders', newOrder());
    expect((await dayOf(admin, 'short')).salesPaisa).toBe(shortAfter.salesPaisa);
    expect((await dayOf(admin, 'books')).salesPaisa).toBeGreaterThan(booksAfter.salesPaisa);
  });

  it('the day detail lists short-course sales with the mobile number', async () => {
    const orders = (await admin.get(`/api/deposits/days/${today}/orders?module=short`)).body.items;
    expect(orders.length).toBeGreaterThan(0);
    expect(orders.every((o) => /^SC-\d{6}$/.test(o.orderNumber))).toBe(true);
    expect(orders.every((o) => /^03\d+$/.test(o.vuId))).toBe(true);
    const books = (await admin.get(`/api/deposits/days/${today}/orders?module=books`)).body.items;
    expect(books.some((o) => /^SC-/.test(o.orderNumber))).toBe(false);
  });

  it('a person can only ask for a module they have', async () => {
    expect((await shortOnlyAdmin.get('/api/deposits/days?module=books')).status).toBe(403);
    expect((await shortOnlyAdmin.get('/api/deposits/days')).body.days).toBeDefined(); // defaults to short
    expect((await accBooks.get(`/api/deposits/days?module=short&campusId=1`)).status).toBe(403);
  });

  it('deposits are sent per module; the other module stays untouched', async () => {
    const short = await dayOf(admin, 'short');
    const booksBefore = await dayOf(admin, 'books');
    expect(short.duePaisa).toBeGreaterThan(0);
    const wrong = await send(admin, {
      module: 'short',
      days: [today],
      receipts: [{ kind: 'bank_deposit', amountPaisa: 100 }],
    });
    expect(wrong.status).toBe(400);
    const sent = await send(admin, {
      module: 'short',
      days: [today],
      receipts: [{ kind: 'bank_deposit', amountPaisa: short.duePaisa }],
    });
    expect(sent.status).toBe(201);
    expect(sent.body.deposit.module).toBe('short');
    expect((await dayOf(admin, 'short')).duePaisa).toBe(0);
    expect((await dayOf(admin, 'books')).duePaisa).toBe(booksBefore.duePaisa);

    // Only an accountant who has Short Courses can see or decide it.
    const depositId = sent.body.deposit.id;
    const seen = (who, module) => who.get(`/api/deposits?module=${module}&status=all&pageSize=100`);
    expect((await seen(accShort, 'short')).body.items.map((d) => d.id)).toContain(depositId);
    expect((await seen(accBoth, 'short')).body.items.map((d) => d.id)).toContain(depositId);
    expect((await seen(accBooks, 'short')).status).toBe(403);
    expect((await seen(accBoth, 'books')).body.items.map((d) => d.id)).not.toContain(depositId);
    expect((await accBooks.post(`/api/deposits/${depositId}/review`, { decision: 'approved' })).status).toBe(404);
    const pic = sent.body.deposit.receipts[0].id;
    expect((await accBooks.get(`/api/deposits/receipts/${pic}/picture`)).status).toBe(404);
    expect((await accShort.get(`/api/deposits/receipts/${pic}/picture`)).status).toBe(200);
    expect((await accShort.post(`/api/deposits/${depositId}/review`, { decision: 'approved' })).status).toBe(200);

    // The accountant's own summary is per module too.
    const campus = await db('campuses').where({ code: 'ZITM' }).first('id');
    const summary = (await accShort.get('/api/deposits/summary?module=short')).body;
    expect(summary.module).toBe('short');
    const days = (await accShort.get(`/api/deposits/days?module=short&campusId=${campus.id}`)).body;
    expect(days.days.find((d) => d.day === today).approvedPaisa).toBeGreaterThan(0);
  });

  it('a booking already inside a deposit cannot be deleted; an untouched one can', async () => {
    const b = (await book(staff)).body.booking;
    const before = await dayOf(admin, 'short');
    expect((await admin.delete(`/api/short/bookings/${b.id}`, { reason: 'Wrong student entered' })).status).toBe(200);
    expect((await dayOf(admin, 'short')).salesPaisa).toBe(before.salesPaisa - 400000);
    expect(await db('payments').where({ short_booking_id: b.id })).toEqual([]);

    const keep = (await book(staff)).body.booking;
    const due = (await dayOf(admin, 'short')).duePaisa;
    expect(
      (await send(admin, { module: 'short', days: [today], receipts: [{ kind: 'bank_deposit', amountPaisa: due }] }))
        .status,
    ).toBe(201);
    const refused = await admin.delete(`/api/short/bookings/${keep.id}`, { reason: 'Changed my mind' });
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toMatch(/deposit/);
  });
});

describe('short course money: bank transfers and cash', () => {
  it('a short-course bank transfer picture opens for the short accountant only, and a reference is unique across modules', async () => {
    const ref = `SM-${crypto.randomUUID()}`;
    const transfer = (who, body) =>
      who
        .raw('post', '/api/short/bookings')
        .field('data', JSON.stringify(body))
        .attach('proof', PNG, { filename: 'p.png', contentType: 'image/png' });
    const made = await transfer(staff, booking(course.id, { payment: { method: 'bank_transfer', reference: ref } }));
    expect(made.status).toBe(201);
    // The picture of the transfer opens inside the sale for the short-course accountant only.
    const proofOf = (who) => who.get(`/api/short/bookings/${made.body.booking.id}/proof`);
    expect((await proofOf(accShort)).status).toBe(200);
    expect((await proofOf(accBoth)).status).toBe(200);
    expect((await proofOf(accBooks)).status).toBe(403);
    // The same reference in Book Sales is refused (and the other way round).
    const dup = await staff
      .raw('post', '/api/orders')
      .field('data', JSON.stringify(newOrder({ payment: { method: 'bank_transfer', reference: ref } })))
      .attach('proof', PNG, { filename: 'p.png', contentType: 'image/png' });
    expect(dup.status).toBe(409);
    const bookRef = `SM-${crypto.randomUUID()}`;
    const bookOrder = await staff
      .raw('post', '/api/orders')
      .field('data', JSON.stringify(newOrder({ payment: { method: 'bank_transfer', reference: bookRef } })))
      .attach('proof', PNG, { filename: 'p.png', contentType: 'image/png' });
    expect(bookOrder.status).toBe(201);
    expect(
      (await transfer(staff, booking(course.id, { payment: { method: 'bank_transfer', reference: bookRef } }))).status,
    ).toBe(409);
  });

  it('cash: one total per staff member with a split per module; each accountant takes only their modules', async () => {
    await staff.post('/api/orders', newOrder());
    await book(staff);
    const balance = async (who, module = '') =>
      (await who.get(`/api/accounting/cash/balances${module ? `?module=${module}` : ''}`)).body.items.find(
        (s) => s.fullName === 'Money Staff',
      );
    const both = await balance(accBoth);
    expect(Object.keys(both.byModule).sort()).toEqual(['books', 'short']);
    expect(both.amountPaisa).toBe(both.byModule.books.amountPaisa + both.byModule.short.amountPaisa);
    const onlyShort = await balance(accShort);
    expect(Object.keys(onlyShort.byModule)).toEqual(['short']);
    expect(onlyShort.amountPaisa).toBe(both.byModule.short.amountPaisa);
    expect(await balance(accBooks, '')).toMatchObject({ byModule: { books: expect.any(Object) } });

    // The short accountant cannot take the staff member's book cash.
    const staffId = (await db('users').where({ full_name: 'Money Staff' }).first('id')).id;
    const bookPayments = (await accBoth.get(`/api/accounting/cash/balances/${staffId}?module=books`)).body.items;
    const refused = await accShort.post('/api/accounting/cash/handovers', {
      staffId,
      paymentIds: bookPayments.map((p) => p.id),
    });
    expect(refused.status).toBe(409);

    const shortPayments = (await accShort.get(`/api/accounting/cash/balances/${staffId}`)).body.items;
    expect(shortPayments.every((p) => p.module === 'short')).toBe(true);
    const done = await accShort.post('/api/accounting/cash/handovers', {
      staffId,
      paymentIds: shortPayments.map((p) => p.id),
    });
    expect(done.status).toBe(201);
    expect((await balance(accShort))?.byModule?.short).toBeUndefined();
    expect((await balance(accBoth)).byModule.books).toBeDefined();
  });

  it('a booking whose cash was handed over cannot be deleted', async () => {
    const b = (await book(staff)).body.booking;
    const staffId = (await db('users').where({ full_name: 'Money Staff' }).first('id')).id;
    const pays = (await accShort.get(`/api/accounting/cash/balances/${staffId}`)).body.items;
    expect(pays.length).toBeGreaterThan(0);
    await accShort.post('/api/accounting/cash/handovers', { staffId, paymentIds: pays.map((p) => p.id) });
    const refused = await admin.delete(`/api/short/bookings/${b.id}`, { reason: 'Cash already given' });
    expect(refused.status).toBe(409);
  });
});

describe('short course money: reports', () => {
  it('the daily report is per module and counts bookings for short courses', async () => {
    const short = (await staff.get(`/api/reports/daily?module=short&from=${today}&to=${today}`)).body;
    expect(short.module).toBe('short');
    expect(short.staff.length).toBe(1);
    expect(short.staff[0].orders).toBeGreaterThan(0);
    expect(short.staff[0].pages).toBe(0);
    expect(short.staff[0].amountPaisa).toBeGreaterThan(0);
    const books = (await staff.get(`/api/reports/daily?module=books&from=${today}&to=${today}`)).body;
    expect(books.staff[0].pages).toBeGreaterThan(0);
    expect(books.staff[0].amountPaisa).not.toBe(short.staff[0].amountPaisa);
    expect((await shortOnlyAdmin.get(`/api/reports/daily?module=books&from=${today}`)).status).toBe(403);
    expect((await accShort.get(`/api/reports/overview?module=short`)).body.module).toBe('short');
    expect((await accShort.get('/api/reports/overview?module=books')).status).toBe(403);
    const pdf = await accShort.get('/api/reports/overview.pdf?module=short').buffer(true);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
