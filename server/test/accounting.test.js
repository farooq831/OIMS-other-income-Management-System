import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, PNG, login, makeContext, newOrder } from './helpers.js';

const { app, db } = makeContext();
let staff, admin, accountant;
beforeAll(async () => {
  staff = await login(app, 'zitm_staff', PASSWORD);
  admin = await login(app, 'zitm_admin', PASSWORD);
  accountant = await login(app, 'accountant', PASSWORD);
});
afterAll(() => db.destroy());

const transfer = (s) =>
  s
    .raw('post', '/api/orders')
    .field(
      'data',
      JSON.stringify(newOrder({ payment: { method: 'bank_transfer', reference: `ACC-${crypto.randomUUID()}` } })),
    )
    .attach('proof', PNG, { filename: 'p.png', contentType: 'image/png' });

describe('who checks payments', () => {
  it('every payment is saved as checked by the person who took it', async () => {
    const t = (await transfer(staff)).body.order;
    const cash = (await staff.post('/api/orders', newOrder())).body.order;
    const staffId = (await db('users').where({ username: 'zitm_staff' }).first('id')).id;
    for (const o of [t, cash]) {
      const p = await db('payments').where({ id: o.payments[0].id }).first();
      expect(p).toMatchObject({ verification_status: 'verified', verified_by: staffId, received_by: staffId });
    }
    const [{ n }] = await db('payments').where({ verification_status: 'unverified' }).count({ n: '*' });
    expect(Number(n)).toBe(0);
  });

  it('there is no Bank transfers page: nobody can list payments or record a problem any more', async () => {
    const t = (await transfer(staff)).body.order;
    const url = `/api/accounting/payments/${t.payments[0].id}/verification`;
    expect((await accountant.get('/api/accounting/payments?status=all')).status).toBe(404);
    expect((await accountant.post(url, { decision: 'rejected', note: 'Not in the bank' })).status).toBe(404);
    for (const who of [staff, admin]) {
      expect((await who.get('/api/accounting/payments?status=all')).status).toBe(403);
      expect((await who.post(url, { decision: 'rejected', note: 'Not in the bank' })).status).toBe(403);
    }
  });

  it('only the accountant can see cash balances or record a handover', async () => {
    for (const s of [staff, admin]) {
      expect((await s.get('/api/accounting/cash/balances')).status).toBe(403);
      expect((await s.post('/api/accounting/cash/handovers', { staffId: 1, paymentIds: [1] })).status).toBe(403);
    }
  });
});

describe('cash handed over by staff', () => {
  it('shows each person’s cash not yet handed over and records a handover', async () => {
    const before = (await accountant.get('/api/accounting/cash/balances')).body.items;
    const staffId = (await db('users').where({ username: 'zitm_staff' }).first('id')).id;
    const startAmount = before.find((b) => b.staffId === staffId)?.amountPaisa ?? 0;

    await staff.post('/api/orders', newOrder()); // Rs 30.00 cash
    await staff.post('/api/orders', newOrder()); // Rs 30.00 cash
    const balances = (await accountant.get('/api/accounting/cash/balances')).body.items;
    expect(balances.find((b) => b.staffId === staffId).amountPaisa).toBe(startAmount + 6000);

    const outstanding = (await accountant.get(`/api/accounting/cash/balances/${staffId}`)).body.items;
    const ids = outstanding.map((p) => p.id);
    const res = await accountant.post('/api/accounting/cash/handovers', { staffId, paymentIds: ids, note: 'Counted' });
    expect(res.status).toBe(201);
    expect(res.body.handover.amountPaisa).toBe(startAmount + 6000);

    const after = (await accountant.get('/api/accounting/cash/balances')).body.items;
    expect(after.find((b) => b.staffId === staffId)).toBeUndefined();
    // The handover is recorded; the check stays with the person who took the cash. No second handover.
    const p = await db('payments').where({ id: ids[0] }).first();
    expect(p).toMatchObject({
      verification_status: 'verified',
      verified_by: staffId,
      cash_handover_id: res.body.handover.id,
    });
    expect((await accountant.post('/api/accounting/cash/handovers', { staffId, paymentIds: ids })).status).toBe(409);

    const list = await accountant.get('/api/accounting/cash/handovers');
    expect(list.body.items[0]).toMatchObject({ amountPaisa: startAmount + 6000, note: 'Counted' });
  });

  it('transfers cannot be handed over as cash', async () => {
    const t = (await transfer(staff)).body.order;
    const staffId = (await db('users').where({ username: 'zitm_staff' }).first('id')).id;
    expect(
      (await accountant.post('/api/accounting/cash/handovers', { staffId, paymentIds: [t.payments[0].id] })).status,
    ).toBe(409);
  });
  it('the app cannot delete payments or handovers', async () => {
    await expect(db('payments').where({ id: 1 }).del()).rejects.toThrow(/permission denied/);
    await expect(db('cash_handovers').del()).rejects.toThrow(/permission denied/);
  });
});
