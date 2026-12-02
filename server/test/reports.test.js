import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pakistanDay } from '@skans/shared';
import { PASSWORD, PNG, binary, login, makeContext, newOrder } from './helpers.js';

const { app, db } = makeContext();
let staff, staff2, admin, uihs, accountant;
const today = pakistanDay();

beforeAll(async () => {
  staff = await login(app, 'zitm_staff', PASSWORD);
  staff2 = await login(app, 'zitm_staff2', PASSWORD);
  admin = await login(app, 'zitm_admin', PASSWORD);
  uihs = await login(app, 'uihs_staff', PASSWORD);
  accountant = await login(app, 'accountant', PASSWORD);
  await staff.post('/api/orders', newOrder());
  await staff2.post('/api/orders', newOrder());
  await uihs.post('/api/orders', newOrder());
  await staff
    .raw('post', '/api/orders')
    .field(
      'data',
      JSON.stringify(newOrder({ payment: { method: 'bank_transfer', reference: `REP-${crypto.randomUUID()}` } })),
    )
    .attach('proof', PNG, { filename: 'p.png', contentType: 'image/png' });
});
afterAll(() => db.destroy());

const daily = async (s, qs = '') => (await s.get(`/api/reports/daily?from=${today}&to=${today}${qs}`)).body;

describe('daily report', () => {
  it('staff see only their own row', async () => {
    const r = await daily(staff);
    expect(r.onlyOwn).toBe(true);
    expect(r.staff.map((x) => x.staffName)).toEqual(['zitm staff']);
    expect(r.staff[0].transferPaisa).toBeGreaterThan(0);
    expect(r.staff[0].amountPaisa).toBe(r.staff[0].cashPaisa + r.staff[0].transferPaisa);
  });

  it('a campus admin sees all staff of their own campus, never the other campus', async () => {
    const r = await daily(admin, '&campusId=999');
    const names = r.staff.map((x) => x.staffName);
    expect(names).toEqual(expect.arrayContaining(['zitm staff', 'zitm staff2']));
    expect(r.staff.every((x) => x.campusCode === 'ZITM')).toBe(true);
  });

  it('the accountant sees both campuses, or one when chosen', async () => {
    const all = await daily(accountant);
    // (other test files may add campuses of their own at the same time)
    expect([...new Set(all.staff.map((x) => x.campusCode))]).toEqual(expect.arrayContaining(['ZITM', 'UIHS']));
    expect(all.totals.orders).toBe(all.campuses.reduce((s, c) => s + c.orders, 0));
    const uihsId = (await db('campuses').where({ code: 'UIHS' }).first('id')).id;
    const one = await daily(accountant, `&campusId=${uihsId}`);
    expect(one.staff.every((x) => x.campusCode === 'UIHS')).toBe(true);
  });

  it('exports to Excel and PDF with the same limits', async () => {
    const xlsx = await staff.get(`/api/reports/daily.xlsx?from=${today}`).buffer(true).parse(binary);
    expect(xlsx.headers['content-type']).toMatch(/spreadsheetml/);
    expect(xlsx.body.subarray(0, 2).toString()).toBe('PK');
    const pdf = await admin.get(`/api/reports/daily.pdf?from=${today}`).buffer(true);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('explains a bad date range', async () => {
    const res = await admin.get('/api/reports/daily?from=2026-10-10&to=2026-10-01');
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/end date/);
  });
});

describe('money overview (accountant only)', () => {
  it('shows what is waiting in deposits and what is owed to the vendor', async () => {
    const o = (await accountant.get('/api/reports/overview')).body;
    expect(o).not.toHaveProperty('uncheckedTransfers');
    expect(o.deposits.duePaisa).toBe(o.deposits.items.reduce((s, c) => s + c.duePaisa, 0));
    expect(o.vendor).toHaveProperty('totalPayablePaisa');
    const pdf = await accountant.get('/api/reports/overview.pdf').buffer(true);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    const xlsx = await accountant.get('/api/reports/overview.xlsx').buffer(true).parse(binary);
    expect(xlsx.body.subarray(0, 2).toString()).toBe('PK');
  });

  it('is closed to staff and campus admins', async () => {
    for (const s of [staff, admin]) {
      expect((await s.get('/api/reports/overview')).status).toBe(403);
      expect((await s.get('/api/reports/overview.xlsx')).status).toBe(403);
    }
  });
});
