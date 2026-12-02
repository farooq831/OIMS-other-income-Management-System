import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, binary, login, makeContext, newOrder } from './helpers.js';

const { app, db } = makeContext();
let staff1, staff2, admin, accountant, uihsStaff;
beforeAll(async () => {
  staff1 = await login(app, 'zitm_staff', PASSWORD);
  staff2 = await login(app, 'zitm_staff2', PASSWORD);
  admin = await login(app, 'zitm_admin', PASSWORD);
  accountant = await login(app, 'accountant', PASSWORD);
  uihsStaff = await login(app, 'uihs_staff', PASSWORD);
});
afterAll(() => db.destroy());

describe('staff see only the orders they took', () => {
  it('a colleague cannot list, open, print or change another staff member’s order', async () => {
    const mine = (await staff1.post('/api/orders', newOrder())).body.order;

    // staff2 asks for everything (mine=0), or for staff1 by name: still only their own orders
    const all = (await staff2.get('/api/orders?mine=0&pageSize=100')).body;
    expect(all.items.some((o) => o.id === mine.id)).toBe(false);
    const staff1Id = (await db('users').where({ username: 'zitm_staff' }).first('id')).id;
    const byName = (await staff2.get(`/api/orders?staffId=${staff1Id}&pageSize=100`)).body;
    expect(byName.items.every((o) => o.staffName !== mine.staffName)).toBe(true);
    expect((await staff2.get(`/api/orders?q=${mine.orderNumber}`)).body.total).toBe(0);

    expect((await staff2.get(`/api/orders/${mine.id}`)).status).toBe(404);
    expect((await staff2.get(`/api/orders/${mine.id}/receipt.pdf`)).status).toBe(404);
    const edit = await staff2.put(`/api/orders/${mine.id}`, {
      student: mine.student,
      lines: [{ id: mine.lines[0].id, courseCode: 'CS101', title: mine.lines[0].title, pageRanges: '1-15' }],
      reason: 'Not my order',
      extraCashPaisa: 0,
    });
    expect(edit.status).toBe(404);

    // the owner still sees it
    expect((await staff1.get(`/api/orders/${mine.id}`)).status).toBe(200);
    expect((await staff1.get(`/api/orders?q=${mine.orderNumber}`)).body.total).toBe(1);
  });

  it('the "Taken by" list holds only the staff member themselves', async () => {
    const { items } = (await staff2.get('/api/orders/takers')).body;
    expect(items.map((t) => t.fullName)).toEqual(['zitm staff2']);
  });

  it('the campus admin sees the orders of every staff member of their campus, not the other campus', async () => {
    const a = (await staff1.post('/api/orders', newOrder())).body.order;
    const b = (await staff2.post('/api/orders', newOrder())).body.order;
    const other = (await uihsStaff.post('/api/orders', newOrder())).body.order;
    const ids = (await admin.get('/api/orders?pageSize=100')).body.items.map((o) => o.id);
    expect(ids).toEqual(expect.arrayContaining([a.id, b.id]));
    expect(ids).not.toContain(other.id);
    expect((await admin.get(`/api/orders/${a.id}`)).status).toBe(200);
    expect((await admin.get(`/api/orders/${other.id}`)).status).toBe(404);
    // the accountant sees both campuses
    const acc = (await accountant.get('/api/orders?pageSize=100')).body.items.map((o) => o.id);
    expect(acc).toEqual(expect.arrayContaining([a.id, other.id]));
  });
});

describe('Excel and PDF downloads of the order list', () => {
  const today = new Date().toISOString().slice(0, 10);

  it('download what the person is allowed to see, for the chosen dates', async () => {
    const mine = (await staff1.post('/api/orders', newOrder())).body.order;
    const theirs = (await staff2.post('/api/orders', newOrder())).body.order;

    const xlsx = await staff1.get(`/api/orders/export.xlsx?from=${today}&to=${today}`).buffer(true).parse(binary);
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    expect(xlsx.headers['content-disposition']).toContain(`orders-${today}-to-${today}.xlsx`);
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.body);
    const cells = [];
    wb.getWorksheet('Orders').eachRow((row) => cells.push(row.getCell(1).value));
    expect(cells).toContain(mine.orderNumber);
    expect(cells).not.toContain(theirs.orderNumber); // staff get only their own

    const adminXlsx = await admin.get(`/api/orders/export.xlsx?from=${today}&to=${today}`).buffer(true).parse(binary);
    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(adminXlsx.body);
    const adminCells = [];
    wb2.getWorksheet('Orders').eachRow((row) => adminCells.push(row.getCell(1).value));
    expect(adminCells).toEqual(expect.arrayContaining([mine.orderNumber, theirs.orderNumber]));

    const pdf = await admin.get(`/api/orders/export.pdf?from=${today}&to=${today}`).buffer(true).parse(binary);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('the total row adds up the rows, has no Status column, and names the chosen person', async () => {
    await staff1.post('/api/orders', newOrder());
    await staff2.post('/api/orders', newOrder());
    const staff2Id = (await db('users').where({ username: 'zitm_staff2' }).first('id')).id;
    const ExcelJS = (await import('exceljs')).default;
    const res = await admin
      .get(`/api/orders/export.xlsx?staffId=${staff2Id}&from=${today}&to=${today}`)
      .buffer(true)
      .parse(binary);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body);
    const ws = wb.getWorksheet('Orders');
    const headers = ws.getRow(1).values.filter(Boolean);
    expect(headers).not.toContain('Status');
    let pages = 0;
    let rupees = 0;
    let rows = 0;
    ws.eachRow((row, n) => {
      if (n === 1 || String(row.getCell(1).value).startsWith('Total')) return;
      rows += 1;
      pages += Number(row.getCell(headers.indexOf('Pages') + 1).value);
      rupees += Number(row.getCell(headers.indexOf('Amount (Rs)') + 1).value);
    });
    const total = ws.lastRow;
    expect(total.getCell(1).value).toBe(`Total (${rows} orders)`);
    expect(Number(total.getCell(headers.indexOf('Pages') + 1).value)).toBe(pages);
    expect(Number(total.getCell(headers.indexOf('Amount (Rs)') + 1).value)).toBeCloseTo(rupees, 2);
    // the same totals come from the database
    const db2 = await db('orders')
      .where({ created_by: staff2Id })
      .whereRaw("created_at >= (?::date)::timestamp AT TIME ZONE 'Asia/Karachi'", [today])
      .sum({ pages: 'total_pages', paisa: 'total_paisa' })
      .first();
    expect(Number(db2.pages)).toBe(pages);
    expect(Number(db2.paisa) / 100).toBeCloseTo(rupees, 2);
    // the sheet says whose orders these are
    const about = wb.getWorksheet('About');
    expect(String(about.getRow(2).getCell(2).value)).toContain('zitm staff2');
  });

  it('a date range with no orders gives an empty sheet, and a bad date is refused', async () => {
    const empty = await admin.get('/api/orders/export.xlsx?from=2001-01-01&to=2001-01-02').buffer(true).parse(binary);
    expect(empty.status).toBe(200);
    expect((await admin.get('/api/orders/export.xlsx?from=not-a-date')).status).toBe(400);
  });
});
