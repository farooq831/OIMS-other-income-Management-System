import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PNG, PASSWORD, login, makeContext, newOrder } from './helpers.js';

const { app, db } = makeContext();
let staff, admin, uihsAdmin, accountant;

beforeAll(async () => {
  staff = await login(app, 'zitm_staff', PASSWORD);
  admin = await login(app, 'zitm_admin', PASSWORD);
  uihsAdmin = await login(app, 'uihs_admin', PASSWORD);
  accountant = await login(app, 'accountant', PASSWORD);
});
afterAll(() => db.destroy());

const zitmId = async () => (await db('campuses').where({ code: 'ZITM' }).first('id')).id;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());

// Sends one deposit with one picture per receipt.
const send = (who, body, pictures = body.receipts?.length ?? 0) => {
  let req = who.raw('post', '/api/deposits').field('data', JSON.stringify(body));
  for (let i = 0; i < pictures; i += 1)
    req = req.attach('receipts', PNG, { filename: `r${i}.png`, contentType: 'image/png' });
  return req;
};
const dueToday = async () =>
  (await admin.get('/api/deposits/days')).body.days.find((d) => d.day === today) ?? { duePaisa: 0 };

describe('deposits: campus sales sent to the accounts office', () => {
  it('shows the days with sales, cash and transfers, and the staff behind a day', async () => {
    await staff.post('/api/orders', newOrder());
    const res = await admin.get('/api/deposits/days');
    expect(res.status).toBe(200);
    const day = res.body.days.find((d) => d.day === today);
    expect(day.salesPaisa).toBe(day.cashPaisa + day.transferPaisa);
    expect(day.duePaisa).toBe(day.salesPaisa - day.pendingPaisa - day.approvedPaisa);
    expect(res.body.duePaisa).toBeGreaterThanOrEqual(day.duePaisa);
    const orders = (await admin.get(`/api/deposits/days/${today}/orders`)).body.items;
    expect(orders.every((o) => o.orderNumber && o.studentName && o.vuId && o.takenBy)).toBe(true);
    expect(orders.map((o) => o.takenBy)).toContain('zitm staff');
    expect(orders.reduce((t, o) => t + o.amountPaisa, 0)).toBe(day.salesPaisa);
  });

  it('staff are shut out; the other campus admin sees only their own campus', async () => {
    expect((await staff.get('/api/deposits/days')).status).toBe(403);
    expect((await staff.get('/api/deposits')).status).toBe(403);
    const theirs = (await uihsAdmin.get('/api/deposits/days')).body;
    expect(theirs.campusId).not.toBe(await zitmId());
    expect((await accountant.get('/api/deposits/days')).status).toBe(400); // must name a campus
    const asAccountant = await accountant.get(`/api/deposits/days?campusId=${await zitmId()}`);
    expect(asAccountant.status).toBe(200);
    expect((await accountant.post('/api/deposits', {})).status).toBe(403);
  });

  it('the receipts must add up to the chosen days, and every receipt needs a picture', async () => {
    await staff.post('/api/orders', newOrder());
    const due = (await dueToday()).duePaisa;
    const wrong = await send(admin, { days: [today], receipts: [{ kind: 'bank_deposit', amountPaisa: due - 100 }] });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.message).toMatch(/add up to/);
    const noPicture = await send(admin, { days: [today], receipts: [{ kind: 'bank_deposit', amountPaisa: due }] }, 0);
    expect(noPicture.status).toBe(400);
    const future = await send(admin, {
      days: ['2999-01-01'],
      receipts: [{ kind: 'bank_deposit', amountPaisa: 100 }],
    });
    expect(future.status).toBe(400);
    expect((await dueToday()).duePaisa).toBe(due); // nothing was taken
  });

  it('the admin sends a day with two receipts; the accountant sees it and approves; it is then locked', async () => {
    await staff.post('/api/orders', newOrder());
    const due = (await dueToday()).duePaisa;
    const first = Math.floor(due / 2);
    const res = await send(admin, {
      days: [today],
      receipts: [
        { kind: 'bank_deposit', amountPaisa: first, reference: 'SLIP-1' },
        { kind: 'transfer', amountPaisa: due - first },
      ],
      note: 'Today',
    });
    expect(res.status).toBe(201);
    const deposit = res.body.deposit;
    expect(deposit).toMatchObject({ status: 'pending', totalPaisa: due });
    expect(deposit.receipts).toHaveLength(2);
    expect(deposit.days).toEqual([{ day: today, amountPaisa: due }]);

    // The day is no longer due, but waiting for the accountant.
    const day = (await admin.get('/api/deposits/days')).body.days.find((d) => d.day === today);
    expect(day).toMatchObject({ duePaisa: 0, pendingPaisa: due, state: 'pending' });
    // It cannot be sent twice.
    expect((await send(admin, { days: [today], receipts: [{ kind: 'transfer', amountPaisa: due }] })).status).toBe(409);

    const listed = (await accountant.get('/api/deposits?status=pending')).body.items;
    expect(listed.some((d) => d.id === deposit.id)).toBe(true);
    // Receipt pictures: the admin of the campus and the accountant, nobody else.
    const pic = deposit.receipts[0].id;
    expect((await admin.get(`/api/deposits/receipts/${pic}/picture`)).status).toBe(200);
    expect((await accountant.get(`/api/deposits/receipts/${pic}/picture`)).status).toBe(200);
    expect((await uihsAdmin.get(`/api/deposits/receipts/${pic}/picture`)).status).toBe(404);
    expect((await staff.get(`/api/deposits/receipts/${pic}/picture`)).status).toBe(403);
    expect((await uihsAdmin.get('/api/deposits?status=all')).body.items.some((d) => d.id === deposit.id)).toBe(false);

    // Only the accountant decides.
    expect((await admin.post(`/api/deposits/${deposit.id}/review`, { decision: 'approved' })).status).toBe(403);
    const approved = await accountant.post(`/api/deposits/${deposit.id}/review`, { decision: 'approved' });
    expect(approved.status).toBe(200);
    expect(approved.body.deposit.status).toBe('approved');
    expect(
      (await accountant.post(`/api/deposits/${deposit.id}/review`, { decision: 'rejected', note: 'oops' })).status,
    ).toBe(409);
    await expect(db('deposits').where({ id: deposit.id }).update({ note: 'changed' })).rejects.toThrow();
    await expect(db('deposits').where({ id: deposit.id }).del()).rejects.toThrow(/permission denied/);

    const after = (await admin.get('/api/deposits/days')).body.days.find((d) => d.day === today);
    expect(after).toMatchObject({ duePaisa: 0, approvedPaisa: due, state: 'cleared' });
    const note = await db('audit_log')
      .where({ action: 'deposit_approved', entity_id: String(deposit.id) })
      .first();
    expect(note.actor_username).toBe('accountant');
  });

  it('a new payment on a cleared day becomes due again, and a sent-back deposit makes the day due again', async () => {
    await staff.post('/api/orders', newOrder());
    const extra = (await dueToday()).duePaisa;
    expect(extra).toBeGreaterThan(0);

    const res = await send(admin, { days: [today], receipts: [{ kind: 'bank_deposit', amountPaisa: extra }] });
    expect(res.status).toBe(201);
    const id = res.body.deposit.id;
    expect((await accountant.post(`/api/deposits/${id}/review`, { decision: 'rejected' })).status).toBe(400); // reason needed
    const back = await accountant.post(`/api/deposits/${id}/review`, { decision: 'rejected', note: 'Slip is unclear' });
    expect(back.body.deposit).toMatchObject({ status: 'rejected', reviewNote: 'Slip is unclear' });
    expect((await dueToday()).duePaisa).toBe(extra);
  });

  it('an order inside a deposit cannot be deleted; after the deposit is sent back it can', async () => {
    const order = (await staff.post('/api/orders', newOrder())).body.order;
    const due = (await dueToday()).duePaisa;
    const sent = await send(admin, { days: [today], receipts: [{ kind: 'bank_deposit', amountPaisa: due }] });
    expect(sent.status).toBe(201);
    const blocked = await admin.delete(`/api/orders/${order.id}`, { reason: 'Student cancelled' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.message).toMatch(/deposit/);
    await accountant.post(`/api/deposits/${sent.body.deposit.id}/review`, {
      decision: 'rejected',
      note: 'Please redo',
    });
    expect((await admin.delete(`/api/orders/${order.id}`, { reason: 'Student cancelled' })).status).toBe(200);
    // the dues dropped by that order
    expect((await dueToday()).duePaisa).toBe(due - order.totalPaisa);
  });

  it('the accountant overview adds up both campuses', async () => {
    const s = (await accountant.get('/api/deposits/summary')).body;
    expect(s.items.map((i) => i.code).sort()).toEqual(['UIHS', 'ZITM']);
    expect(s.duePaisa).toBe(s.items.reduce((t, i) => t + i.duePaisa, 0));
    expect((await admin.get('/api/deposits/summary')).status).toBe(403);
  });
  it('shows the receipts of a day, and downloads Excel and PDF with who gives how much', async () => {
    await staff.post('/api/orders', newOrder());
    const due = (await dueToday()).duePaisa;
    const sent = await send(admin, {
      days: [today],
      receipts: [{ kind: 'bank_deposit', amountPaisa: due, reference: 'EXP-1' }],
    });
    expect(sent.status).toBe(201);
    await accountant.post(`/api/deposits/${sent.body.deposit.id}/review`, { decision: 'approved' });

    const covering = (await admin.get(`/api/deposits/days/${today}/deposits`)).body.items;
    expect(covering.length).toBeGreaterThan(0);
    const mine = covering.find((d) => d.id === sent.body.deposit.id);
    expect(mine).toMatchObject({ status: 'approved', reviewedByName: expect.any(String) });
    expect(mine.receipts[0].reference).toBe('EXP-1');
    // The other campus sees nothing of it.
    expect((await uihsAdmin.get(`/api/deposits/days/${today}/deposits`)).body.items).toEqual([]);

    for (const state of ['all', 'due', 'pending', 'cleared']) {
      const x = await admin
        .raw('get', `/api/deposits/export.xlsx?state=${state}`)
        .buffer(true)
        .parse((r, cb) => {
          const parts = [];
          r.on('data', (c) => parts.push(c));
          r.on('end', () => cb(null, Buffer.concat(parts)));
        });
      expect(x.status).toBe(200);
      expect(x.body.subarray(0, 2).toString()).toBe('PK');
      const p = await admin
        .raw('get', `/api/deposits/export.pdf?state=${state}`)
        .buffer(true)
        .parse((r, cb) => {
          const parts = [];
          r.on('data', (c) => parts.push(c));
          r.on('end', () => cb(null, Buffer.concat(parts)));
        });
      expect(p.status).toBe(200);
      expect(p.body.subarray(0, 4).toString()).toBe('%PDF');
    }
    expect((await staff.get('/api/deposits/export.pdf')).status).toBe(403);
    expect((await admin.get('/api/deposits/export.pdf?state=nonsense')).status).toBe(400);
  });
});
