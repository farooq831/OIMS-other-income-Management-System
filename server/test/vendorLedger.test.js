import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '../src/db/knex.js';
import { PASSWORD, binary, login, makeContext, newOrder } from './helpers.js';

const { app, db } = makeContext();
const owner = createDb({ role: 'migrator' });
let staff, admin, accountant;
beforeAll(async () => {
  staff = await login(app, 'zitm_staff2', PASSWORD);
  admin = await login(app, 'zitm_admin', PASSWORD);
  accountant = await login(app, 'accountant', PASSWORD);
});
afterAll(async () => {
  await db.destroy();
  await owner.destroy();
});

// Order -> pickup -> delivered, as the counter does it.
async function deliveredOrder(pages = '1-100') {
  const o = (
    await staff.post(
      '/api/orders',
      newOrder({ lines: [{ courseCode: 'CS101', title: 'Introduction to Computing', pageRanges: pages }] }),
    )
  ).body.order;
  const lineIds = o.lines.map((l) => l.id);
  await staff.post('/api/pickups', { vendorPerson: 'Vendor', lineIds });
  await staff.post('/api/deliveries', { lineIds });
  return o;
}

const previousMonth = () => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

describe('books received from the vendor', () => {
  it('lists each received book with who received it and a total per person; accountant only', async () => {
    const o = await deliveredOrder('1-20'); // 20 x Rs 1.80 = Rs 36.00
    const staffId = (await db('users').where({ username: 'zitm_staff2' }).first('id')).id;
    const r = (await accountant.get(`/api/vendor-account/received?staffId=${staffId}`)).body;
    expect(r.items[0]).toMatchObject({
      orderNumber: o.orderNumber,
      receivedByName: 'zitm staff2',
      pageCount: 20,
      vendorCostPaisa: 3600,
      statementMonth: null,
    });
    expect(r.items.every((l) => l.receivedByName === 'zitm staff2')).toBe(true);
    const me = r.people.find((p) => p.staffId === staffId);
    expect(me).toMatchObject({ fullName: 'zitm staff2', campusCode: 'ZITM' });
    expect(me.books).toBeGreaterThan(0);
    const uihsId = (await db('campuses').where({ code: 'UIHS' }).first('id')).id;
    const uihs = (await accountant.get(`/api/vendor-account/received?campusId=${uihsId}`)).body;
    expect(uihs.items.some((l) => l.orderNumber === o.orderNumber)).toBe(false);
    for (const s of [staff, admin]) expect((await s.get('/api/vendor-account/received')).status).toBe(403);
  });
});

describe('vendor account (accountant)', () => {
  it('counts only delivered books at the saved vendor rate', async () => {
    const before = (await accountant.get('/api/vendor-account/summary')).body;
    await deliveredOrder('1-100'); // Rs 180.00 owed
    await staff.post('/api/orders', newOrder()); // booked only: not owed
    // A later rate change never changes what is owed for books already ordered.
    await owner('settings').where({ id: 1 }).update({ vendor_rate_paisa: 250 });
    await owner('settings').where({ id: 1 }).update({ vendor_rate_paisa: 180 });
    const after = (await accountant.get('/api/vendor-account/summary')).body;
    expect(after.notYetOnStatement.grossPaisa - before.notYetOnStatement.grossPaisa).toBe(18000);
    expect(after.totalPayablePaisa - before.totalPayablePaisa).toBe(18000);
  });

  it('makes a monthly statement once, exports it, and records payments up to the amount owed', async () => {
    const month = previousMonth();
    // Move everything delivered so far into last month.
    await owner('order_lines')
      .whereNotNull('delivered_at')
      .update({ delivered_at: owner.raw("date_trunc('month', now()) - interval '2 days'") });

    const preview = (await accountant.get(`/api/vendor-account/preview?month=${month}`)).body;
    expect(preview.lineCount).toBeGreaterThan(0);
    expect(preview.totalPaisa).toBe(preview.grossPaisa - preview.creditsPaisa);

    const created = await accountant.post('/api/vendor-account/statements', { month });
    expect(created.status).toBe(201);
    const s = created.body.statement;
    expect(s).toMatchObject({ month, lineCount: preview.lineCount, totalPaisa: preview.totalPaisa, paidPaisa: 0 });
    expect((await accountant.post('/api/vendor-account/statements', { month })).status).toBe(409);
    expect((await accountant.post('/api/vendor-account/statements', { month: '2099-01' })).status).toBe(409);

    const summary = (await accountant.get('/api/vendor-account/summary')).body;
    expect(summary.notYetOnStatement.lineCount).toBe(0);
    expect(summary.owedOnStatementsPaisa).toBe(s.totalPaisa);

    const pdf = await accountant.get(`/api/vendor-account/statements/${s.id}/statement.pdf`).buffer(true);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    const xlsx = await accountant
      .get(`/api/vendor-account/statements/${s.id}/statement.xlsx`)
      .buffer(true)
      .parse(binary);
    expect(xlsx.headers['content-type']).toMatch(/spreadsheetml/);
    expect(xlsx.body.subarray(0, 2).toString()).toBe('PK');

    const tooMuch = await accountant.post(`/api/vendor-account/statements/${s.id}/payments`, {
      amountPaisa: s.totalPaisa + 1,
      method: 'cash',
    });
    expect(tooMuch.status).toBe(409);
    const part = await accountant.post(`/api/vendor-account/statements/${s.id}/payments`, {
      amountPaisa: 1000,
      method: 'cheque',
      reference: 'CHQ-1',
    });
    expect(part.body.statement).toMatchObject({ paidPaisa: 1000, balancePaisa: s.totalPaisa - 1000 });
  });

  it('only the accountant can use the vendor account, and its history cannot be changed', async () => {
    for (const s of [staff, admin]) {
      expect((await s.get('/api/vendor-account/summary')).status).toBe(403);
      expect((await s.post('/api/vendor-account/statements', { month: '2026-01' })).status).toBe(403);
    }
    await expect(db('vendor_statements').update({ total_paisa: 1 })).rejects.toThrow(/permission denied/);
    await expect(db('vendor_payments').del()).rejects.toThrow(/permission denied/);
  });
});
