import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, login, makeContext, newOrder } from './helpers.js';

const { app, db } = makeContext();
let staff, admin, uihs, accountant;
beforeAll(async () => {
  staff = await login(app, 'zitm_staff2', PASSWORD);
  admin = await login(app, 'zitm_admin', PASSWORD);
  uihs = await login(app, 'uihs_staff', PASSWORD);
  accountant = await login(app, 'accountant', PASSWORD);
});
afterAll(() => db.destroy());

const order = async (s, lines) => (await s.post('/api/orders', newOrder(lines ? { lines } : {}))).body.order;

describe('vendor pickup → delivered → handed to student', () => {
  it('runs the whole journey and keeps the facts of each step', async () => {
    const o = await order(staff, [
      { courseCode: 'CS101', title: 'Introduction to Computing', pageRanges: '1-10' },
      { courseCode: 'CS201', title: 'Intro to Programming', pageRanges: '1-20' },
    ]);
    const lineIds = o.lines.map((l) => l.id);

    const waiting = await staff.get('/api/pickups/waiting');
    expect(waiting.body.items.map((l) => l.id)).toEqual(expect.arrayContaining(lineIds));

    const created = await staff.post('/api/pickups', { vendorPerson: 'Aslam (vendor)', lineIds });
    expect(created.status).toBe(201);
    const pickup = created.body.pickup;
    expect(pickup.pickupNumber).toMatch(/^ZITM-P\d{5}$/);
    expect(pickup).toMatchObject({ lineCount: 2, pages: 30, deliveredCount: 0 });

    // The same books cannot go on a second pickup.
    expect((await staff.post('/api/pickups', { vendorPerson: 'Again', lineIds })).status).toBe(409);

    const slip = await staff.get(`/api/pickups/${pickup.id}/slip.pdf`).buffer(true);
    expect(slip.headers['content-type']).toBe('application/pdf');
    expect(slip.body.subarray(0, 5).toString()).toBe('%PDF-');

    // Only one book is back from the vendor.
    expect((await staff.post('/api/deliveries', { lineIds: [lineIds[0]] })).body.delivered).toBe(1);
    expect((await staff.post('/api/deliveries', { lineIds: [lineIds[0]] })).status).toBe(409);
    const ready = await staff.get('/api/ready-to-call');
    const entry = ready.body.items.find((x) => x.orderId === o.id);
    expect(entry).toMatchObject({ studentName: 'Test Student', studentPhone: '03001234567', stillAtVendor: 1 });
    expect(entry.lines).toHaveLength(1);

    expect((await staff.post(`/api/orders/${o.id}/hand-over`, {})).body.handedOver).toBe(1);
    const after = (await staff.get(`/api/orders/${o.id}`)).body.order;
    expect(after.lines.map((l) => l.status)).toEqual(['handed_over', 'with_vendor']);
    expect((await staff.get('/api/ready-to-call')).body.items.find((x) => x.orderId === o.id)).toBeUndefined();

    const log = await db('audit_log')
      .whereIn('action', ['pickup_created', 'lines_delivered', 'handed_to_student'])
      .pluck('action');
    expect(new Set(log)).toEqual(new Set(['pickup_created', 'lines_delivered', 'handed_to_student']));
  });

  it('marks a book changed after pickup', async () => {
    const o = await order(staff);
    await staff.post('/api/pickups', { vendorPerson: 'Vendor', lineIds: [o.lines[0].id] });
    await staff.put(`/api/orders/${o.id}`, {
      student: o.student,
      lines: [{ id: o.lines[0].id, courseCode: 'CS101', title: o.lines[0].title, pageRanges: '101-115' }],
      reason: 'Wrong pages given',
    });
    const after = (await staff.get(`/api/orders/${o.id}`)).body.order;
    expect(after.lines[0].editedAfterPickup).toBe(true);
  });

  it('keeps campuses apart', async () => {
    const o = await order(uihs);
    const lineIds = o.lines.map((l) => l.id);
    expect((await staff.post('/api/pickups', { vendorPerson: 'Vendor', lineIds })).status).toBe(409);
    expect((await staff.get('/api/pickups/waiting')).body.items.some((l) => l.id === lineIds[0])).toBe(false);
    const p = (await uihs.post('/api/pickups', { vendorPerson: 'Vendor', lineIds })).body.pickup;
    expect(p.pickupNumber).toMatch(/^UIHS-P/);
    expect((await staff.get(`/api/pickups/${p.id}`)).status).toBe(404);
    expect((await staff.get(`/api/pickups/${p.id}/slip.pdf`)).status).toBe(404);
    expect((await staff.post('/api/deliveries', { lineIds })).status).toBe(409);
    expect((await admin.get('/api/pickups')).body.items.some((x) => x.id === p.id)).toBe(false);
    expect((await accountant.get(`/api/pickups/${p.id}`)).status).toBe(200);
  });

  it('the accountant cannot run the counter steps', async () => {
    expect((await accountant.post('/api/pickups', { vendorPerson: 'X', lineIds: [1] })).status).toBe(403);
    expect((await accountant.post('/api/deliveries', { lineIds: [1] })).status).toBe(403);
    expect((await accountant.get('/api/ready-to-call')).status).toBe(403);
  });

  it('the database refuses a delivered book without delivery facts', async () => {
    const o = await order(staff);
    await expect(db('order_lines').where({ id: o.lines[0].id }).update({ line_status: 'delivered' })).rejects.toThrow(
      /order_lines_/,
    );
  });
});
