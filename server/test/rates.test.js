import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, login, makeContext, newOrder } from './helpers.js';

const { app, db } = makeContext();
let staff, admin, uihsAdmin, accountant;
beforeAll(async () => {
  staff = await login(app, 'zitm_staff', PASSWORD);
  admin = await login(app, 'zitm_admin', PASSWORD);
  uihsAdmin = await login(app, 'uihs_admin', PASSWORD);
  accountant = await login(app, 'accountant', PASSWORD);
});
afterAll(async () => {
  // Other test files expect the standard rates.
  await admin.put('/api/settings/rates', { studentRatePaisa: 200, vendorRatePaisa: 180 });
  await db.destroy();
});

describe('rates per page', () => {
  it('only a campus admin can change them', async () => {
    const body = { studentRatePaisa: 250, vendorRatePaisa: 190 };
    expect((await staff.put('/api/settings/rates', body)).status).toBe(403);
    expect((await accountant.put('/api/settings/rates', body)).status).toBe(403);
    expect((await staff.get('/api/settings/rates/history')).status).toBe(403);
  });

  it('refuses a student price below the vendor rate', async () => {
    const res = await admin.put('/api/settings/rates', { studentRatePaisa: 150, vendorRatePaisa: 180 });
    expect(res.status).toBe(400);
    expect(res.body.error.fields.studentRatePaisa).toMatch(/lower than the vendor rate/);
  });

  it('a change is used for new orders, logged, and shown to the accountant', async () => {
    const before = (await staff.post('/api/orders', newOrder())).body.order; // 15 pages at Rs 2
    const res = await admin.put('/api/settings/rates', { studentRatePaisa: 250, vendorRatePaisa: 190 });
    expect(res.status).toBe(200);

    expect((await staff.get('/api/settings/rates')).body).toEqual({ studentRatePaisa: 250 });
    expect((await accountant.get('/api/settings/rates')).body).toEqual({ studentRatePaisa: 250, vendorRatePaisa: 190 });
    const history = (await accountant.get('/api/settings/rates/history')).body.items;
    expect(history[0]).toMatchObject({
      campusCode: 'ZITM',
      before: { studentRatePaisa: 200, vendorRatePaisa: 180 },
      after: { studentRatePaisa: 250, vendorRatePaisa: 190 },
    });
    expect((await uihsAdmin.get('/api/settings/rates/history')).status).toBe(200);

    const after = (await staff.post('/api/orders', newOrder())).body.order;
    expect(after.lines[0]).toMatchObject({ studentRatePaisa: 250, amountPaisa: 3750 });
    const line = await db('order_lines').where({ id: after.lines[0].id }).first();
    expect(Number(line.vendor_rate_paisa)).toBe(190);
    // Orders taken before the change keep their price.
    expect((await staff.get(`/api/orders/${before.id}`)).body.order.totalPaisa).toBe(3000);
  });

  it('refuses to save when the screen showed an old total', async () => {
    const res = await staff.post('/api/orders', { ...newOrder(), expectedTotalPaisa: 3000 });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/Rs 2\.50/);
    expect(res.body.error.fields.rates).toBe('changed');
    expect((await staff.post('/api/orders', { ...newOrder(), expectedTotalPaisa: 4000 })).status).toBe(201);
  });
});
