// A ZITM user must never read or change UIHS data (and the other way round).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, PNG, login, makeContext, newOrder } from './helpers.js';

const { app, db } = makeContext();
let zitmStaff, zitmAdmin, uihsStaff, accountant, uihsOrder, uihsPaymentId;

beforeAll(async () => {
  zitmStaff = await login(app, 'zitm_staff', PASSWORD);
  zitmAdmin = await login(app, 'zitm_admin', PASSWORD);
  uihsStaff = await login(app, 'uihs_staff', PASSWORD);
  accountant = await login(app, 'accountant', PASSWORD);
  const order = newOrder({ payment: { method: 'bank_transfer', reference: `SCOPE-${Date.now()}` } });
  const res = await uihsStaff
    .raw('post', '/api/orders')
    .field('data', JSON.stringify(order))
    .attach('proof', PNG, { filename: 'proof.png', contentType: 'image/png' });
  expect(res.status).toBe(201);
  uihsOrder = res.body.order;
  uihsPaymentId = uihsOrder.payments[0].id;
});
afterAll(() => db.destroy());

describe('campus scoping', () => {
  it('the UIHS order belongs to UIHS', () => {
    expect(uihsOrder.orderNumber).toMatch(/^UIHS-\d{6}$/);
  });

  it('ZITM staff cannot open, edit, print or see the payment picture of a UIHS order', async () => {
    const get = await zitmStaff.get(`/api/orders/${uihsOrder.id}`);
    expect(get.status).toBe(404);
    expect(JSON.stringify(get.body)).not.toContain(uihsOrder.student.name);
    expect((await zitmStaff.get(`/api/orders/${uihsOrder.id}/receipt.pdf`)).status).toBe(404);
    expect((await zitmStaff.get(`/api/payments/${uihsPaymentId}/proof`)).status).toBe(404);
    const edit = await zitmStaff.put(`/api/orders/${uihsOrder.id}`, {
      student: { name: 'Hacked', phone: '03000000000' },
      lines: uihsOrder.lines.map((l) => ({
        id: l.id,
        courseCode: l.courseCode,
        title: l.title,
        pageRanges: l.pageRanges,
      })),
      reason: 'test',
    });
    expect(edit.status).toBe(404);
  });

  it('ZITM admin cannot see UIHS orders either', async () => {
    expect((await zitmAdmin.get(`/api/orders/${uihsOrder.id}`)).status).toBe(404);
  });

  it('UIHS orders never appear in ZITM lists or searches', async () => {
    const list = await zitmStaff.get('/api/orders?pageSize=100');
    expect(list.body.items.some((o) => o.id === uihsOrder.id)).toBe(false);
    for (const q of [uihsOrder.orderNumber, uihsOrder.student.vuId, uihsOrder.student.name]) {
      const res = await zitmStaff.get(`/api/orders?q=${encodeURIComponent(q)}`);
      expect(
        res.body.items.some((o) => o.id === uihsOrder.id),
        q,
      ).toBe(false);
    }
  });

  it('ZITM admin cannot see or manage UIHS staff', async () => {
    const list = await zitmAdmin.get('/api/users');
    expect(list.body.items.every((u) => !u.username.startsWith('uihs'))).toBe(true);
    const uihsStaffRow = await db('users').where({ username: 'uihs_staff' }).first('id');
    for (const action of ['deactivate', 'force-logout']) {
      expect((await zitmAdmin.post(`/api/users/${uihsStaffRow.id}/${action}`)).status).toBe(404);
    }
    expect(
      (await zitmAdmin.post(`/api/users/${uihsStaffRow.id}/reset-password`, { newPassword: 'Takeover-pass-99' }))
        .status,
    ).toBe(404);
  });

  it('ZITM users only see their own campus in the campus list', async () => {
    const res = await zitmStaff.get('/api/campuses');
    expect(res.body.items.map((c) => c.code)).toEqual(['ZITM']);
  });

  it('a new order is always filed under the user’s own campus', async () => {
    const res = await zitmStaff.post('/api/orders', { ...newOrder(), campusId: 999 });
    expect(res.status).toBe(201);
    expect(res.body.order.orderNumber).toMatch(/^ZITM-/);
  });

  it('the accountant can see both campuses', async () => {
    expect((await accountant.get(`/api/orders/${uihsOrder.id}`)).status).toBe(200);
    expect((await accountant.get(`/api/payments/${uihsPaymentId}/proof`)).status).toBe(200);
  });

  it('the UIHS user can see their own order and its payment picture', async () => {
    const proof = await uihsStaff.get(`/api/payments/${uihsPaymentId}/proof`);
    expect(proof.status).toBe(200);
    expect(proof.headers['content-type']).toBe('image/png');
  });
});
