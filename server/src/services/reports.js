// Phase 6: reports. Staff see only their own work, a campus admin their own team, the accountant all.
// Days run from midnight to midnight Pakistan time.
import ExcelJS from 'exceljs';
import { ROLES, formatDate, formatDateTime, formatPaisa, pakistanDay } from '@skans/shared';
import { campusScopeOf, teamScopeOf } from '../middleware/scope.js';
import { createDepositService } from './deposits.js';
import { pickMoneyModule } from './modules.js';
import { createDocument, finish, heading, keyValues, table } from './pdf.js';
import { createVendorLedgerService } from './vendorLedger.js';

const START = "((?::date)::timestamp AT TIME ZONE 'Asia/Karachi')";
const END = "(((?::date) + 1)::timestamp AT TIME ZONE 'Asia/Karachi')";

export function createReportService(db) {
  const deposits = createDepositService(db);
  const ledger = createVendorLedgerService(db);

  // Which campus and which person a report may cover for this user.
  function scopeFor(user, { from, to, campusId, module }) {
    const today = pakistanDay();
    const range = { from: from ?? to ?? today, to: to ?? from ?? today };
    const userCampus = campusScopeOf(user);
    return {
      ...range,
      module: pickMoneyModule(user, module),
      campusId: userCampus ?? campusId ?? null,
      teamId: teamScopeOf(user),
      onlyUserId: user.role === ROLES.STAFF ? user.id : null,
    };
  }
  const inRange = (q, column, s) => q.whereRaw(`${column} >= ${START} AND ${column} < ${END}`, [s.from, s.to]);
  const limit = (q, s, campusCol, userCol) => {
    if (s.campusId) q.where(campusCol, s.campusId);
    if (s.teamId) q.where(campusCol.replace('campus_id', 'team_id'), s.teamId);
    if (s.onlyUserId && userCol) q.where(userCol, s.onlyUserId);
    return q;
  };

  async function daily(user, input) {
    const s = scopeFor(user, input);
    // Book Sales counts orders and pages; Short Courses and ACCA Notes count sales (no pages).
    const orders =
      s.module !== 'books'
        ? await limit(
            inRange(db(`${s.module}_bookings as o`).whereNull('o.deleted_at'), 'o.created_at', s),
            s,
            'o.campus_id',
            'o.created_by',
          )
            .groupBy('o.created_by', 'o.campus_id')
            .select('o.created_by as user_id', 'o.campus_id', db.raw('count(*) AS orders'), db.raw('0 AS pages'))
        : await limit(inRange(db('orders as o'), 'o.created_at', s), s, 'o.campus_id', 'o.created_by')
            .groupBy('o.created_by', 'o.campus_id')
            .select(
              'o.created_by as user_id',
              'o.campus_id',
              db.raw('count(*) AS orders'),
              db.raw('sum(o.total_pages) AS pages'),
            );
    const money = await limit(
      inRange(db('payments as p').where('p.module_key', s.module), 'p.received_at', s),
      s,
      'p.campus_id',
      'p.received_by',
    )
      .groupBy('p.received_by', 'p.campus_id')
      .select(
        'p.received_by as user_id',
        'p.campus_id',
        db.raw('sum(p.amount_paisa)::bigint AS amount'),
        db.raw("coalesce(sum(p.amount_paisa) FILTER (WHERE p.method = 'cash'), 0)::bigint AS cash"),
        db.raw("coalesce(sum(p.amount_paisa) FILTER (WHERE p.method = 'bank_transfer'), 0)::bigint AS transfer"),
      );

    const rows = new Map();
    const row = (r) => {
      const key = `${r.user_id}:${r.campus_id}`;
      if (!rows.has(key)) {
        rows.set(key, {
          userId: r.user_id,
          campusId: r.campus_id,
          orders: 0,
          pages: 0,
          amountPaisa: 0,
          cashPaisa: 0,
          transferPaisa: 0,
        });
      }
      return rows.get(key);
    };
    for (const r of orders) Object.assign(row(r), { orders: r.orders, pages: Number(r.pages) });
    for (const r of money)
      Object.assign(row(r), {
        amountPaisa: r.amount,
        cashPaisa: r.cash,
        transferPaisa: r.transfer,
      });

    const users = await db('users')
      .whereIn(
        'id',
        [...rows.values()].map((r) => r.userId),
      )
      .select('id', 'full_name');
    const campuses = await db('campuses').select('id', 'code', 'name');
    const name = new Map(users.map((u) => [u.id, u.full_name]));
    const campus = new Map(campuses.map((c) => [c.id, c]));
    const staffRows = [...rows.values()]
      .map((r) => ({ ...r, staffName: name.get(r.userId) ?? '—', campusCode: campus.get(r.campusId)?.code ?? '' }))
      .sort((a, b) => a.campusCode.localeCompare(b.campusCode) || a.staffName.localeCompare(b.staffName));

    const sumOf = (list) =>
      list.reduce(
        (t, r) => {
          for (const k of ['orders', 'pages', 'amountPaisa', 'cashPaisa', 'transferPaisa']) t[k] += r[k];
          return t;
        },
        {
          orders: 0,
          pages: 0,
          amountPaisa: 0,
          cashPaisa: 0,
          transferPaisa: 0,
        },
      );
    const campusTotals = [...new Set(staffRows.map((r) => r.campusId))].map((id) => ({
      campusId: id,
      campusCode: campus.get(id)?.code,
      campusName: campus.get(id)?.name,
      ...sumOf(staffRows.filter((r) => r.campusId === id)),
    }));

    return {
      module: s.module,
      from: s.from,
      to: s.to,
      campusId: s.campusId,
      onlyOwn: Boolean(s.onlyUserId),
      staff: staffRows,
      campuses: campusTotals,
      totals: sumOf(staffRows),
    };
  }

  // The picture behind the Reports page: totals for the chosen days, the same number of days just before (to compare),
  // one point per day for the chart, and what is still to be handed to the accounts office.
  const addDays = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  async function trend(user, input) {
    const s = scopeFor(user, input);
    const span = Math.min(366, Math.round((Date.parse(s.to) - Date.parse(s.from)) / 86400000) + 1);
    const prev = { ...s, from: addDays(s.from, -span), to: addDays(s.from, -1) };
    const cur = { ...s, from: addDays(s.to, 1 - span), to: s.to };
    const dayOf = (col) => db.raw(`(${col} AT TIME ZONE 'Asia/Karachi')::date::text AS day`);
    const sales = (r) =>
      s.module !== 'books'
        ? limit(
            inRange(db(`${s.module}_bookings as o`).whereNull('o.deleted_at'), 'o.created_at', r),
            r,
            'o.campus_id',
            'o.created_by',
          )
        : limit(inRange(db('orders as o'), 'o.created_at', r), r, 'o.campus_id', 'o.created_by');
    const pay = (r) =>
      limit(
        inRange(db('payments as p').where('p.module_key', s.module), 'p.received_at', r),
        r,
        'p.campus_id',
        'p.received_by',
      );
    const sums = [
      db.raw('coalesce(sum(p.amount_paisa), 0)::bigint AS amount'),
      db.raw("coalesce(sum(p.amount_paisa) FILTER (WHERE p.method = 'cash'), 0)::bigint AS cash"),
      db.raw("coalesce(sum(p.amount_paisa) FILTER (WHERE p.method = 'bank_transfer'), 0)::bigint AS transfer"),
    ];
    const totals = async (r) => {
      const [m] = await pay(r).select(...sums);
      const [o] = await sales(r).select(db.raw('count(*)::int AS sales'));
      return {
        amountPaisa: Number(m.amount),
        cashPaisa: Number(m.cash),
        transferPaisa: Number(m.transfer),
        sales: o.sales,
      };
    };
    const [current, previous] = [await totals(cur), await totals(prev)];
    const money = await pay(cur)
      .groupByRaw("(p.received_at AT TIME ZONE 'Asia/Karachi')::date")
      .select(dayOf('p.received_at'), ...sums);
    const counts = await sales(cur)
      .groupByRaw("(o.created_at AT TIME ZONE 'Asia/Karachi')::date")
      .select(dayOf('o.created_at'), db.raw('count(*)::int AS sales'));
    const byDay = new Map(money.map((r) => [r.day, r]));
    const salesByDay = new Map(counts.map((r) => [r.day, r.sales]));
    const days = [];
    for (let i = 0; i < span; i++) {
      const day = addDays(cur.from, i);
      const m = byDay.get(day);
      days.push({
        day,
        amountPaisa: Number(m?.amount ?? 0),
        cashPaisa: Number(m?.cash ?? 0),
        transferPaisa: Number(m?.transfer ?? 0),
        sales: salesByDay.get(day) ?? 0,
      });
    }
    // Staff do not hand money over themselves; campus admins and the accountant see what is still to be cleared.
    let toHandOver = null;
    if (user.role !== ROLES.STAFF) {
      const d =
        user.role === ROLES.ACCOUNTANT && !s.campusId
          ? await deposits.summary(user, { module: s.module })
          : await deposits.listDays(user, { module: s.module, campusId: s.campusId ?? undefined });
      toHandOver = { duePaisa: d.duePaisa ?? 0, pendingPaisa: d.pendingPaisa ?? 0 };
    }
    return {
      module: s.module,
      from: cur.from,
      to: cur.to,
      previousFrom: prev.from,
      previousTo: prev.to,
      days,
      current,
      previous,
      toHandOver,
    };
  }
  // The accountant's money overview across both campuses.
  async function overview(user, module) {
    const key = pickMoneyModule(user, module);
    const dues = await deposits.summary(user, { module: key });
    // The vendor is paid for printed books only.
    const vendor =
      key === 'books'
        ? await ledger.summary()
        : {
            totalPayablePaisa: 0,
            owedOnStatementsPaisa: 0,
            notYetOnStatement: { totalPaisa: 0 },
          };
    return {
      module: key,
      // Campus sales not yet cleared by the accounts office (see Deposits).
      deposits: dues,
      vendor: {
        totalPayablePaisa: vendor.totalPayablePaisa,
        owedOnStatementsPaisa: vendor.owedOnStatementsPaisa,
        notYetOnStatement: vendor.notYetOnStatement,
      },
    };
  }

  // ---------- exports ----------

  const period = (r) =>
    r.from === r.to
      ? formatDate(`${r.from}T12:00:00+05:00`)
      : `${formatDate(`${r.from}T12:00:00+05:00`)} to ${formatDate(`${r.to}T12:00:00+05:00`)}`;
  const staffColumns = [
    { header: 'Campus', key: 'campusCode', width: 0.8 },
    { header: 'Staff', key: 'staffName', width: 1.8 },
    { header: 'Orders', key: 'orders', width: 0.7, align: 'right' },
    { header: 'Pages', key: 'pages', width: 0.7, align: 'right' },
    { header: 'Amount', key: 'amountPaisa', money: true, width: 1.1, align: 'right' },
    { header: 'Cash', key: 'cashPaisa', money: true, width: 1.1, align: 'right' },
    { header: 'Transfer', key: 'transferPaisa', money: true, width: 1.1, align: 'right' },
  ];
  const pdfValue = (c) => (r) => (c.money ? formatPaisa(r[c.key], { symbol: false }) : r[c.key]);

  async function dailyPdf(user, input) {
    const r = await daily(user, input);
    const doc = createDocument({
      title: `Daily report — ${period(r)}`,
      subtitle: r.onlyOwn
        ? `My orders (${user.fullName})`
        : r.campusId
          ? (user.campusName ?? 'One campus')
          : 'All campuses',
      landscape: true,
    });
    const totals = Object.fromEntries(
      staffColumns.map((c) => [c.key, c.money ? formatPaisa(r.totals[c.key], { symbol: false }) : r.totals[c.key]]),
    );
    totals.campusCode = 'Total';
    totals.staffName = '';
    table(
      doc,
      staffColumns.map((c) => ({ ...c, value: pdfValue(c) })),
      r.staff,
      { totals },
    );
    if (r.campuses.length > 1) {
      heading(doc, 'Per campus');
      table(
        doc,
        staffColumns.filter((c) => c.key !== 'staffName').map((c) => ({ ...c, value: pdfValue(c) })),
        r.campuses,
      );
    }
    return finish(doc);
  }

  function sheet(wb, title, columns, rows) {
    const ws = wb.addWorksheet(title);
    ws.columns = columns.map((c) => ({
      header: c.header,
      key: c.key,
      width: c.xw ?? 16,
      style: c.money ? { numFmt: '#,##0.00' } : {},
    }));
    for (const row of rows) {
      ws.addRow(
        Object.fromEntries(
          columns.map((c) => [c.key, c.value ? c.value(row) : c.money ? row[c.key] / 100 : row[c.key]]),
        ),
      );
    }
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    return ws;
  }

  async function dailyXlsx(user, input) {
    const r = await daily(user, input);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'SKANS';
    const money = (key, header) => ({ key, header: `${header} (Rs)`, money: true, xw: 14 });
    const staffCols = staffColumns.map((c) =>
      c.money ? money(c.key, c.header) : { key: c.key, header: c.header, xw: c.key === 'staffName' ? 24 : 12 },
    );
    const ws = sheet(wb, 'Per staff', staffCols, [...r.staff, { campusCode: 'Total', staffName: '', ...r.totals }]);
    ws.getRow(ws.rowCount).font = { bold: true };
    if (r.campuses.length)
      sheet(
        wb,
        'Per campus',
        staffCols.filter((c) => c.key !== 'staffName'),
        r.campuses,
      );
    return {
      buffer: await wb.xlsx.writeBuffer(),
      name: `daily-report-${r.from}${r.to !== r.from ? `-to-${r.to}` : ''}.xlsx`,
    };
  }

  async function overviewPdf(user, module) {
    const o = await overview(user, module);
    const doc = createDocument({ title: 'Money overview', subtitle: `All campuses — ${formatDateTime(new Date())}` });
    keyValues(doc, [
      ['Sales not yet sent to accounts', formatPaisa(o.deposits.duePaisa)],
      ['Sent, waiting for your check', formatPaisa(o.deposits.pendingPaisa)],
      ['Owed to the vendor now', formatPaisa(o.vendor.totalPayablePaisa)],
    ]);
    heading(doc, 'Campus sales and deposits');
    table(
      doc,
      [
        { header: 'Campus', key: 'code', width: 0.7 },
        { header: 'Not yet sent', value: (c) => formatPaisa(c.duePaisa, { symbol: false }), align: 'right' },
        { header: 'Waiting for check', value: (c) => formatPaisa(c.pendingPaisa, { symbol: false }), align: 'right' },
        { header: 'Approved', value: (c) => formatPaisa(c.approvedPaisa, { symbol: false }), align: 'right' },
      ],
      o.deposits.items,
    );
    heading(doc, 'Vendor');
    keyValues(doc, [
      ['Owed on statements', formatPaisa(o.vendor.owedOnStatementsPaisa)],
      ['Received, not yet on a statement', formatPaisa(o.vendor.notYetOnStatement.totalPaisa)],
      ['Total owed now', formatPaisa(o.vendor.totalPayablePaisa)],
    ]);
    return finish(doc);
  }

  async function overviewXlsx(user, module) {
    const o = await overview(user, module);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'SKANS';
    const money = (key, header) => ({ key, header: `${header} (Rs)`, money: true, xw: 14 });
    const s = wb.addWorksheet('Summary');
    s.columns = [{ width: 40 }, { width: 18 }];
    s.addRows([
      ['Money overview', formatDateTime(new Date())],
      [],
      ['Sales not yet sent to accounts (Rs)', o.deposits.duePaisa / 100],
      ['Sent, waiting for check (Rs)', o.deposits.pendingPaisa / 100],
      ['Owed to the vendor now (Rs)', o.vendor.totalPayablePaisa / 100],
    ]);
    s.getRow(1).font = { bold: true, size: 14 };
    for (const r of [3, 4, 5]) s.getCell(`B${r}`).numFmt = '#,##0.00';
    sheet(
      wb,
      'Campus deposits',
      [
        { key: 'code', header: 'Campus' },
        money('duePaisa', 'Not yet sent'),
        money('pendingPaisa', 'Waiting for check'),
        money('approvedPaisa', 'Approved'),
      ],
      o.deposits.items,
    );
    return { buffer: await wb.xlsx.writeBuffer(), name: `money-overview-${pakistanDay()}.xlsx` };
  }

  return { daily, trend, overview, dailyPdf, dailyXlsx, overviewPdf, overviewXlsx };
}
