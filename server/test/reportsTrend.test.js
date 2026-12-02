import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, login, makeContext, newOrder } from './helpers.js';
import { pakistanDay } from '@skans/shared';

const { app, db } = makeContext();
afterAll(() => db.destroy());
let staff, admin, accountant;
beforeAll(async () => {
  staff = await login(app, 'zitm_staff', PASSWORD);
  admin = await login(app, 'zitm_admin', PASSWORD);
  accountant = await login(app, 'accountant', PASSWORD);
  await staff.post('/api/orders', newOrder());
});

describe('reports: trend (the picture on the Reports page)', () => {
  const today = pakistanDay();
  it('gives totals, the days for the chart, the days before to compare, and what is left to hand over', async () => {
    const res = await admin.get(`/api/reports/trend?from=${today}&to=${today}`);
    expect(res.status).toBe(200);
    expect(res.body.days).toHaveLength(1);
    expect(res.body.days[0].day).toBe(today);
    expect(res.body.current.amountPaisa).toBeGreaterThan(0);
    expect(res.body.current.cashPaisa + res.body.current.transferPaisa).toBe(res.body.current.amountPaisa);
    expect(res.body.current.sales).toBeGreaterThan(0);
    expect(res.body.previousTo < today).toBe(true);
    expect(res.body.toHandOver.duePaisa).toBeGreaterThanOrEqual(0);
    expect(res.body.days[0].amountPaisa).toBe(res.body.current.amountPaisa);
  });
  it('a longer period has one point per day and a same-length period before it', async () => {
    const res = await admin.get(
      `/api/reports/trend?from=${today}&to=${today}`
        .replace(`from=${today}`, 'from=2020-01-01')
        .replace(`to=${today}`, 'to=2020-01-10'),
    );
    expect(res.body.days).toHaveLength(10);
    expect(res.body.previousFrom).toBe('2019-12-22');
    expect(res.body.previousTo).toBe('2019-12-31');
    expect(res.body.current.amountPaisa).toBe(0);
  });
  it('staff see only their own work and no hand-over; the accountant sees every campus', async () => {
    const mine = await staff.get(`/api/reports/trend?from=${today}&to=${today}`);
    expect(mine.status).toBe(200);
    expect(mine.body.toHandOver).toBeNull();
    const all = await accountant.get(`/api/reports/trend?from=${today}&to=${today}`);
    expect(all.status).toBe(200);
    expect(all.body.current.amountPaisa).toBeGreaterThanOrEqual(mine.body.current.amountPaisa);
    // Another person sees only what they themselves took, whatever others did today.
    const other = await login(app, 'uihs_staff', PASSWORD);
    const theirs = await other.get(`/api/reports/trend?from=${today}&to=${today}`);
    const [row] = await db('payments')
      .where({ received_by: other.user.id, module_key: 'books' })
      .whereRaw("(received_at AT TIME ZONE 'Asia/Karachi')::date = ?::date", [today])
      .sum({ total: 'amount_paisa' });
    expect(theirs.body.current.amountPaisa).toBe(Number(row.total ?? 0));
  });
  it('refuses a bad range and a module the person does not have', async () => {
    expect((await admin.get('/api/reports/trend?from=2026-02-01&to=2026-01-01')).status).toBe(400);
    expect((await admin.get(`/api/reports/trend?module=canteen`)).status).toBeGreaterThanOrEqual(400);
  });
});
