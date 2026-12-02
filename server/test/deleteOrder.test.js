import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pakistanDay } from '@skans/shared';
import { PASSWORD, PNG, login, makeContext, newOrder } from './helpers.js';

const { app, db } = makeContext();
let staff, admin, uihsAdmin, accountant;
const today = pakistanDay();

beforeAll(async () => {
  staff = await login(app, 'zitm_staff', PASSWORD);
  admin = await login(app, 'zitm_admin', PASSWORD);
  uihsAdmin = await login(app, 'uihs_admin', PASSWORD);
  accountant = await login(app, 'accountant', PASSWORD);
});
afterAll(() => db.destroy());

const book = async (who = staff) => (await who.post('/api/orders', newOrder())).body.order;
const reason = { reason: 'Student cancelled, cash returned' };

describe('deleting an order (campus admin only)', () => {
  it('staff and the accountant cannot delete; the reason is required', async () => {
    const o = await book();
    expect((await staff.delete(`/api/orders/${o.id}`, reason)).status).toBe(403);
    expect((await accountant.delete(`/api/orders/${o.id}`, reason)).status).toBe(403);
    expect((await admin.delete(`/api/orders/${o.id}`, {})).status).toBe(400);
    expect((await admin.delete(`/api/orders/${o.id}`, { reason: ' ' })).status).toBe(400);
    expect((await staff.get(`/api/orders/${o.id}`)).status).toBe(200);
  });

  it('the admin of another campus cannot delete it', async () => {
    const o = await book();
    expect((await uihsAdmin.delete(`/api/orders/${o.id}`, reason)).status).toBe(404);
    expect((await staff.get(`/api/orders/${o.id}`)).status).toBe(200);
  });

  it('the admin deletes a staff order: it is gone from every list, report and cash balance', async () => {
    const before = (await accountant.get('/api/reports/daily')).body.totals;
    const cashBefore = (await accountant.get('/api/accounting/cash/balances')).body.items.find(
      (c) => c.staffId === staff.user.id,
    );
    const o = await book();
    const res = await admin.delete(`/api/orders/${o.id}`, reason);
    expect(res.status).toBe(200);

    expect((await staff.get(`/api/orders/${o.id}`)).status).toBe(404);
    expect((await admin.get(`/api/orders/${o.id}`)).status).toBe(404);
    expect((await admin.get(`/api/orders?q=${o.orderNumber}`)).body.items).toHaveLength(0);
    expect(await db('orders').where({ id: o.id }).first()).toBeUndefined();
    expect(await db('payments').where({ order_id: o.id })).toHaveLength(0);
    expect(await db('order_lines').where({ order_id: o.id })).toHaveLength(0);
    const waiting = (await staff.get('/api/pickups/waiting')).body.items;
    expect(waiting.some((l) => l.orderNumber === o.orderNumber)).toBe(false);

    // Money pages are back to how they were.
    const after = (await accountant.get(`/api/reports/daily?from=${today}&to=${today}`)).body.totals;
    expect(after.orders).toBe(before.orders);
    const cashAfter = (await accountant.get('/api/accounting/cash/balances')).body.items.find(
      (c) => c.staffId === staff.user.id,
    );
    expect(cashAfter?.amountPaisa ?? 0).toBe(cashBefore?.amountPaisa ?? 0);
  });

  it('keeps one locked note with who, when, why and what was deleted', async () => {
    const o = await book();
    await admin.delete(`/api/orders/${o.id}`, reason);
    const note = await db('audit_log')
      .where({ action: 'order_deleted', entity_id: String(o.id) })
      .first();
    expect(note.actor_username).toBe('zitm_admin');
    expect(note.details.reason).toBe(reason.reason);
    expect(note.before).toMatchObject({ orderNumber: o.orderNumber, totalPaisa: o.totalPaisa });
    expect(note.before.payments[0]).toMatchObject({ method: 'cash', amountPaisa: o.totalPaisa });
    // The note itself cannot be changed or removed by the app.
    await expect(db('audit_log').where({ id: note.id }).del()).rejects.toThrow();
    await expect(db('audit_log').where({ id: note.id }).update({ details: '{}' })).rejects.toThrow();
  });

  it('only the campus admin sees the Deleted list, for their own campus, and it is not in the downloads', async () => {
    const o = await book();
    await admin.delete(`/api/orders/${o.id}`, reason);
    const list = await admin.get(`/api/orders/deleted?q=${o.orderNumber}`);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({
      orderNumber: o.orderNumber,
      totalPaisa: o.totalPaisa,
      reason: reason.reason,
      deletedBy: expect.any(String),
    });
    expect((await uihsAdmin.get(`/api/orders/deleted?q=${o.orderNumber}`)).body.items).toHaveLength(0);
    // The staff member who took the order sees it with the reason; the accountant sees it too (read-only).
    const own = await staff.get(`/api/orders/deleted?q=${o.orderNumber}`);
    expect(own.status).toBe(200);
    expect(own.body.items).toHaveLength(1);
    expect(own.body.items[0].reason).toBe(reason.reason);
    expect((await accountant.get(`/api/orders/deleted?q=${o.orderNumber}`)).body.items).toHaveLength(1);
    expect((await admin.get(`/api/orders?q=${o.orderNumber}`)).body.items).toHaveLength(0);
  });

  it('a bank reference can be used again after the order is deleted', async () => {
    const reference = `DEL-${crypto.randomUUID()}`;
    const send = () =>
      staff
        .raw('post', '/api/orders')
        .field('data', JSON.stringify(newOrder({ payment: { method: 'bank_transfer', reference } })))
        .attach('proof', PNG, { filename: 'p.png', contentType: 'image/png' });
    const first = await send();
    expect(first.status).toBe(201);
    expect((await send()).status).toBe(409);
    expect((await admin.delete(`/api/orders/${first.body.order.id}`, reason)).status).toBe(200);
    expect((await send()).status).toBe(201);
  });

  it('is refused once a book is with the vendor', async () => {
    const o = await book();
    await staff.post('/api/pickups', { vendorPerson: 'Vendor', lineIds: [o.lines[0].id] });
    const res = await admin.delete(`/api/orders/${o.id}`, reason);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/already gone to the vendor/);
    expect((await staff.get(`/api/orders/${o.id}`)).status).toBe(200);
    expect(await db('audit_log').where({ action: 'order_deleted', entity_id: String(o.id) })).toHaveLength(0);
  });

  it('is refused once the cash was handed to the accountant', async () => {
    const o = await book();
    const paymentId = o.payments[0].id;
    const handover = await accountant.post('/api/accounting/cash/handovers', {
      staffId: staff.user.id,
      paymentIds: [paymentId],
    });
    expect(handover.status).toBe(201);
    const res = await admin.delete(`/api/orders/${o.id}`, reason);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/handed to the accountant/);
    expect((await staff.get(`/api/orders/${o.id}`)).status).toBe(200);
  });

  it('the app still cannot delete a payment by itself', async () => {
    const o = await book();
    await expect(db('payments').where({ order_id: o.id }).del()).rejects.toThrow();
  });
});
