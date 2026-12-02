import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, PNG, login, makeContext, newOrder } from './helpers.js';

const { app, db } = makeContext();
let staff, admin;
beforeAll(async () => {
  staff = await login(app, 'zitm_staff', PASSWORD);
  admin = await login(app, 'zitm_admin', PASSWORD);
});
afterAll(() => db.destroy());

describe('creating orders', () => {
  it('saves an order with merged page ranges, snapshot rates and a cash payment', async () => {
    const res = await staff.post('/api/orders', newOrder());
    expect(res.status).toBe(201);
    const o = res.body.order;
    expect(o.orderNumber).toMatch(/^ZITM-\d{6}$/);
    expect(o.lines[0]).toMatchObject({
      pageRanges: '1-15',
      pageCount: 15,
      studentRatePaisa: 200,
      amountPaisa: 3000,
      status: 'booked',
    });
    expect(o.totalPaisa).toBe(3000);
    expect(o.payments[0]).toMatchObject({ method: 'cash', amountPaisa: 3000 });
    const line = await db('order_lines').where({ id: o.lines[0].id }).first();
    expect(line).toMatchObject({ vendor_rate_paisa: 180, vendor_cost_paisa: 2700 });
  });

  it('remembers the student and fills name and phone next time', async () => {
    const order = newOrder();
    await staff.post('/api/orders', order);
    const res = await staff.get(`/api/students/${order.student.vuId.toLowerCase()}`);
    expect(res.body.student).toEqual(order.student);
  });

  it('returns the same order when the same save is sent twice', async () => {
    const order = newOrder();
    const [a, b] = await Promise.all([staff.post('/api/orders', order), staff.post('/api/orders', order)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.order.id).toBe(b.body.order.id);
  });

  it('never repeats an order number when many are saved at once', async () => {
    const results = await Promise.all(Array.from({ length: 15 }, () => staff.post('/api/orders', newOrder())));
    const numbers = results.map((r) => r.body.order.orderNumber);
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect(new Set(numbers).size).toBe(15);
  });

  it('reuses an existing book instead of making a duplicate', async () => {
    const order = newOrder({ lines: [{ courseCode: 'cs201', title: '  Intro   to Programming ', pageRanges: '1-5' }] });
    const again = newOrder({ lines: [{ courseCode: 'CS201', title: 'intro to programming', pageRanges: '6-9' }] });
    const a = await staff.post('/api/orders', order);
    const b = await staff.post('/api/orders', again);
    expect(a.body.order.lines[0].bookId).toBe(b.body.order.lines[0].bookId);
    const search = await staff.get('/api/books/search?q=cs20');
    expect(search.body.books.filter((x) => x.courseCode === 'CS201')).toHaveLength(1);
    expect(search.body.courseCodes).toContain('CS201');
    const catalog = await staff.get('/api/books/catalog');
    expect(catalog.body.books.filter((x) => x.courseCode === 'CS201')).toHaveLength(1);
    expect(catalog.body.courseCodes).toEqual(expect.arrayContaining(['CS101', 'CS201']));
  });

  it('explains what is wrong with bad input', async () => {
    const res = await staff.post(
      '/api/orders',
      newOrder({ lines: [{ courseCode: 'CS101', title: 'X', pageRanges: '10-5' }] }),
    );
    expect(res.status).toBe(400);
    expect(res.body.error.fields['lines.0.pageRanges']).toMatch(/first page/);
    const noStudent = await staff.post('/api/orders', newOrder({ student: { vuId: '', name: '', phone: '' } }));
    expect(Object.keys(noStudent.body.error.fields)).toEqual(expect.arrayContaining(['student.vuId', 'student.name']));
    expect(noStudent.body.error.fields['student.phone']).toBeUndefined(); // the phone is optional
  });

  it('saves without a phone, and an empty phone never wipes a known number', async () => {
    const vuId = `BC${crypto.randomInt(100000000, 999999999)}`;
    const noPhone = await staff.post('/api/orders', newOrder({ student: { vuId, name: 'No Phone', phone: '' } }));
    expect(noPhone.status).toBe(201);
    expect(noPhone.body.order.student.phone).toBeNull();
    await staff.post('/api/orders', newOrder({ student: { vuId, name: 'No Phone', phone: '03001231234' } }));
    const again = await staff.post('/api/orders', newOrder({ student: { vuId, name: 'No Phone', phone: '' } }));
    expect(again.body.order.student.phone).toBe('03001231234');
    expect((await staff.get(`/api/students/${vuId}`)).body.student.phone).toBe('03001231234');
  });
});

describe('price changes (campus admin only)', () => {
  const special = (amount, reason = 'Poor student, approved by admin') => {
    const o = newOrder();
    Object.assign(o.lines[0], { overrideAmountPaisa: amount, overrideReason: reason });
    return o;
  };

  it('stores original price, new price, who and why', async () => {
    const res = await admin.post('/api/orders', special(2800));
    expect(res.status).toBe(201);
    expect(res.body.order.lines[0].override).toMatchObject({
      originalPaisa: 3000,
      newPaisa: 2800,
      reason: 'Poor student, approved by admin',
    });
    expect(res.body.order.totalPaisa).toBe(3000); // Rs 28 is rounded up to a whole Rs 10
    expect(res.body.order.roundingPaisa).toBe(200);
    expect(res.body.order.hasPriceOverride).toBe(true);
  });

  it('requires a written reason', async () => {
    const res = await admin.post('/api/orders', special(2800, ''));
    expect(res.status).toBe(400);
    expect(res.body.error.fields['lines.0.overrideReason']).toBeTruthy();
  });

  it('never goes below the vendor cost, even for an admin', async () => {
    const res = await admin.post('/api/orders', special(2699));
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/cannot be lower/);
    const atFloor = await admin.post('/api/orders', special(2700));
    expect(atFloor.status).toBe(201);
  });

  it('the database itself refuses a line below vendor cost', async () => {
    const line = await db('order_lines').where({ is_reissue: false }).first();
    await expect(db('order_lines').where({ id: line.id }).update({ amount_paisa: 1 })).rejects.toThrow(
      /order_lines_price_floor|order_lines_override_complete/,
    );
  });
});

describe('bank transfers', () => {
  const transfer = (reference) => newOrder({ payment: { method: 'bank_transfer', reference } });
  const send = (s, order, file = PNG, type = 'image/png') => {
    const req = s.raw('post', '/api/orders').field('data', JSON.stringify(order));
    return file ? req.attach('proof', file, { filename: 'p.png', contentType: type }) : req;
  };

  it('saves transfers without a reference (several of them), and still needs the picture', async () => {
    const a = await send(staff, transfer(''));
    const b = await send(staff, transfer(undefined));
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.order.payments[0]).toMatchObject({ method: 'bank_transfer', reference: null });
    expect((await send(staff, transfer(''), null)).status).toBe(400);
  });

  it('needs a picture of the transfer', async () => {
    const res = await send(staff, transfer(`REF-${crypto.randomUUID()}`), null);
    expect(res.status).toBe(400);
    expect(res.body.error.fields.proof).toBeTruthy();
  });

  it('accepts only real JPG or PNG pictures', async () => {
    const res = await send(
      staff,
      transfer(`REF-${crypto.randomUUID()}`),
      Buffer.from('<script>alert(1)</script>'),
      'image/png',
    );
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/JPG or PNG/);
  });

  it('rejects a reference number already used anywhere in the system', async () => {
    const ref = `ABC-${Date.now()}`;
    expect((await send(staff, transfer(ref))).status).toBe(201);
    const uihs = await login(app, 'uihs_staff', PASSWORD);
    const again = await send(uihs, transfer(ref.toLowerCase().replace('-', ' ')));
    expect(again.status).toBe(409);
    expect(again.body.error.fields['payment.reference']).toMatch(/already been used/);
  });
});

describe('editing orders', () => {
  it('lets staff fix the book and pages (same page count) and records the change', async () => {
    const created = (await staff.post('/api/orders', newOrder())).body.order;
    const line = created.lines[0];
    const res = await staff.put(`/api/orders/${created.id}`, {
      student: { name: 'Corrected Name', phone: '03111111111' },
      lines: [{ id: line.id, courseCode: 'CS201', title: 'Introduction to Programming', pageRanges: '21-35' }],
      reason: 'Student asked for the other book',
    });
    expect(res.status).toBe(200);
    expect(res.body.order).toMatchObject({
      editedAfterPayment: true,
      editCount: 1,
      student: { name: 'Corrected Name' },
    });
    expect(res.body.order.lines[0]).toMatchObject({ courseCode: 'CS201', pageRanges: '21-35', amountPaisa: 3000 });
    const log = await db('audit_log')
      .where({ action: 'order_edited', entity_id: String(created.id) })
      .first();
    expect(log.before.studentName).toBe('Test Student');
    expect(log.after.studentName).toBe('Corrected Name');
    expect(log.details.reason).toBe('Student asked for the other book');
  });

  const changePages = (s, order, pageRanges, extra = {}) =>
    s.put(`/api/orders/${order.id}`, {
      student: order.student,
      lines: [{ id: order.lines[0].id, courseCode: 'CS101', title: order.lines[0].title, pageRanges }],
      reason: 'Student wants more pages',
      ...extra,
    });

  it('adds pages after payment when the extra is taken in cash', async () => {
    const created = (await staff.post('/api/orders', newOrder())).body.order; // 15 pages, Rs 30
    const unpaid = await changePages(staff, created, '1-20');
    expect(unpaid.status).toBe(400);
    expect(unpaid.body.error.fields.extraCashPaisa).toMatch(/Rs 10\.00/);

    const res = await changePages(staff, created, '1-20', { extraCashPaisa: 1000 });
    expect(res.status).toBe(200);
    const o = res.body.order;
    expect(o).toMatchObject({ totalPages: 20, totalPaisa: 4000, editedAfterPayment: true });
    expect(o.lines[0]).toMatchObject({ pageCount: 20, amountPaisa: 4000, standardAmountPaisa: 4000 });
    expect(o.payments).toHaveLength(2);
    expect(o.payments[1]).toMatchObject({ method: 'cash', amountPaisa: 1000, purpose: 'extra_pages' });
    const line = await db('order_lines').where({ id: o.lines[0].id }).first();
    expect(Number(line.vendor_cost_paisa)).toBe(3600); // still the vendor rate saved on the order
    const order = await db('orders').where({ id: o.id }).first();
    expect(Number(order.vendor_cost_paisa)).toBe(3600);
  });

  it('never allows fewer pages after payment (no refunds)', async () => {
    const created = (await staff.post('/api/orders', newOrder())).body.order;
    const res = await changePages(staff, created, '1-10');
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/cannot be given back|refund/);
    const moved = await changePages(staff, created, '101-115');
    expect(moved.status).toBe(200);
    expect(moved.body.order.payments).toHaveLength(1);
  });

  it('keeps a special-price book at its page count', async () => {
    const o = newOrder();
    Object.assign(o.lines[0], { overrideAmountPaisa: 2800, overrideReason: 'Approved discount' });
    const created = (await admin.post('/api/orders', o)).body.order;
    const res = await changePages(admin, created, '1-20', { extraCashPaisa: 1000 });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/special price/);
  });

  it('cannot change a delivered order', async () => {
    const created = (await staff.post('/api/orders', newOrder())).body.order;
    const lineIds = created.lines.map((l) => l.id);
    expect((await staff.post('/api/pickups', { vendorPerson: 'Vendor', lineIds })).status).toBe(201);
    expect((await staff.post('/api/deliveries', { lineIds })).status).toBe(200);
    const res = await staff.put(`/api/orders/${created.id}`, {
      student: { name: 'Late Change', phone: '03000000001' },
      lines: created.lines.map((l) => ({
        id: l.id,
        courseCode: l.courseCode,
        title: l.title,
        pageRanges: l.pageRanges,
      })),
      reason: 'Too late',
    });
    expect(res.status).toBe(409);
  });
});

describe('lists and receipts', () => {
  it('finds orders by order number, VU ID, name and phone', async () => {
    const order = newOrder({ student: { vuId: 'MC987654321', name: 'Zubair Findme', phone: '03219876543' } });
    const created = (await staff.post('/api/orders', order)).body.order;
    for (const q of [created.orderNumber, created.orderNumber.toLowerCase(), 'MC98765', 'findme', '9876543']) {
      const res = await staff.get(`/api/orders?q=${encodeURIComponent(q)}`);
      expect(
        res.body.items.some((o) => o.id === created.id),
        q,
      ).toBe(true);
    }
    // Campus and "taken by" filters narrow the list, and can never open another campus.
    const accountant = await login(app, 'accountant', PASSWORD);
    const campuses = (await accountant.get('/api/campuses')).body.items;
    const uihs = campuses.find((c) => c.code === 'UIHS');
    const zitm = campuses.find((c) => c.code === 'ZITM');
    const onlyZitm = await accountant.get(`/api/orders?campusId=${zitm.id}&pageSize=100`);
    expect(onlyZitm.body.items.every((o) => o.orderNumber.startsWith('ZITM-'))).toBe(true);
    expect((await staff.get(`/api/orders?campusId=${uihs.id}`)).body.total).toBe(0);
    const takers = (await accountant.get('/api/orders/takers')).body.items;
    expect(new Set(takers.map((t) => t.campusCode))).toEqual(new Set(['ZITM', 'UIHS']));
    expect((await staff.get('/api/orders/takers')).body.items.every((t) => t.campusCode === 'ZITM')).toBe(true);
    const byStaff = await accountant.get(`/api/orders?staffId=${staff.user.id}&pageSize=100`);
    expect(byStaff.body.total).toBeGreaterThan(0);
    expect(byStaff.body.items.every((o) => o.staffName === staff.user.fullName)).toBe(true);
    const uihsStaff = takers.find((t) => t.campusCode === 'UIHS');
    expect((await staff.get(`/api/orders?staffId=${uihsStaff.id}`)).body.total).toBe(0);

    // Date filter: whole Pakistan days.
    const { pakistanDay } = await import('@skans/shared');
    const today = pakistanDay();
    const todays = await staff.get(`/api/orders?from=${today}&to=${today}`);
    expect(todays.body.items.some((o) => o.id === created.id)).toBe(true);
    expect((await staff.get('/api/orders?from=2020-01-01&to=2020-01-31')).body.total).toBe(0);
    expect((await staff.get('/api/orders?from=not-a-date')).status).toBe(400);

    const mine = await staff.get('/api/orders?mine=1&pageSize=5');
    expect(mine.body.items.length).toBeLessThanOrEqual(5);
    expect(mine.body.total).toBeGreaterThan(5);
  });

  it('makes a PDF receipt (one C5 sheet, student copy and office copy)', async () => {
    const created = (await staff.post('/api/orders', newOrder())).body.order;
    const res = await staff.get(`/api/orders/${created.id}/receipt.pdf`).buffer(true);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.body.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('there is no receipt size setting any more', async () => {
    expect((await admin.put('/api/campuses/current/receipt-size', { receiptSize: 'A5' })).status).toBe(404);
  });
});

describe('whole Rs 10 payments (round off)', () => {
  const pages = (n) => newOrder({ lines: [{ courseCode: 'CS101', title: 'Round off book', pageRanges: `1-${n}` }] });

  it('rounds the total up to the next Rs 10 and takes exactly that much', async () => {
    // 13 pages = Rs 26 -> Rs 30; 23 pages = Rs 46 -> Rs 50; 10 pages = Rs 20 stays Rs 20
    for (const [n, total, rounding] of [
      [13, 3000, 400],
      [23, 5000, 400],
      [10, 2000, 0],
      [5, 1000, 0],
      [6, 2000, 800],
    ]) {
      const res = await staff.post('/api/orders', pages(n));
      expect(res.status).toBe(201);
      expect(res.body.order).toMatchObject({ totalPaisa: total, roundingPaisa: rounding });
      expect(res.body.order.payments[0].amountPaisa).toBe(total);
      expect(total % 1000).toBe(0);
    }
  });

  it('keeps the vendor cost exact (the vendor is not paid for the round off)', async () => {
    const o = (await staff.post('/api/orders', pages(13))).body.order; // Rs 26 -> Rs 30
    expect(Number((await db('orders').where({ id: o.id }).first()).vendor_cost_paisa)).toBe(2340);
  });

  it('extra pages use up the round off first, then ask for cash in whole Rs 10 steps', async () => {
    const o = (await staff.post('/api/orders', pages(13))).body.order; // Rs 26, paid Rs 30
    const change = (range, extra) =>
      staff.put(`/api/orders/${o.id}`, {
        student: o.student,
        lines: [{ id: o.lines[0].id, courseCode: 'CS101', title: o.lines[0].title, pageRanges: range }],
        reason: 'More pages',
        extraCashPaisa: extra,
      });
    // 15 pages = Rs 30: already covered by the Rs 30 paid
    const covered = await change('1-15', 0);
    expect(covered.status).toBe(200);
    expect(covered.body.order).toMatchObject({ totalPaisa: 3000, roundingPaisa: 0, totalPages: 15 });
    expect(covered.body.order.payments).toHaveLength(1);
    // 16 pages = Rs 32 -> Rs 40: Rs 10 more in cash
    expect((await change('1-16', 0)).status).toBe(400);
    const more = await change('1-16', 1000);
    expect(more.status).toBe(200);
    expect(more.body.order).toMatchObject({ totalPaisa: 4000, roundingPaisa: 800 });
    expect(more.body.order.payments[1].amountPaisa).toBe(1000);
  });
});
