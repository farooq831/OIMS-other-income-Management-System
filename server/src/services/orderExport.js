// Excel and PDF download of the order list (same search and filters as the Orders screen).
import ExcelJS from 'exceljs';
import { PAYMENT_METHOD_LABELS, ROLES, formatDate, formatDateTime, formatPaisa } from '@skans/shared';
import { createDocument, finish, table } from './pdf.js';

const periodText = ({ from, to }) => {
  const day = (d) => formatDate(`${d}T12:00:00+05:00`);
  if (from && to) return from === to ? day(from) : `${day(from)} to ${day(to)}`;
  if (from) return `From ${day(from)}`;
  if (to) return `Up to ${day(to)}`;
  return 'All dates';
};

export function createOrderExportService(orders) {
  async function load(user, filters) {
    const { items, truncated } = await orders.exportOrders(user, filters);
    const totals = items.reduce(
      (t, o) => ({ orders: t.orders + 1, pages: t.pages + o.totalPages, paisa: t.paisa + Number(o.totalPaisa) }),
      { orders: 0, pages: 0, paisa: 0 },
    );
    const campusText =
      user.role === ROLES.ACCOUNTANT
        ? filters.campusId
          ? (items[0]?.campusName ?? 'One campus')
          : 'All campuses'
        : (user.campusName ?? '');
    // When one person is chosen, the title says whose orders these are.
    const person =
      user.role === ROLES.STAFF || filters.mine
        ? user.fullName
        : filters.staffId
          ? items.find((o) => o.staffId === filters.staffId)?.staffName
          : null;
    const scope = person ? `${person} · ${campusText}` : campusText;
    return { items, truncated, totals, scope, period: periodText(filters), withCampus: user.role === ROLES.ACCOUNTANT };
  }

  async function xlsx(user, filters) {
    const r = await load(user, filters);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'SKANS';
    const ws = wb.addWorksheet('Orders');
    const money = '#,##0.00';
    ws.columns = [
      { header: 'Order', key: 'order', width: 14 },
      { header: 'Date', key: 'date', width: 22 },
      { header: 'VU ID', key: 'vuId', width: 16 },
      { header: 'Student', key: 'student', width: 26 },
      { header: 'Phone', key: 'phone', width: 16 },
      { header: 'Books', key: 'books', width: 8 },
      { header: 'Pages', key: 'pages', width: 8 },
      { header: 'Amount (Rs)', key: 'amount', width: 14, style: { numFmt: money } },
      { header: 'Paid by', key: 'paidBy', width: 15 },
      { header: 'Taken by', key: 'staff', width: 22 },
      ...(r.withCampus ? [{ header: 'Campus', key: 'campus', width: 9 }] : []),
      { header: 'Notes', key: 'notes', width: 28 },
    ];
    for (const o of r.items) {
      ws.addRow({
        order: o.orderNumber,
        date: formatDateTime(o.createdAt),
        vuId: o.vuId,
        student: o.studentName,
        phone: o.studentPhone ?? '',
        books: o.lineCount,
        pages: o.totalPages,
        amount: Number(o.totalPaisa) / 100, // display only; the database keeps whole paisa
        paidBy: PAYMENT_METHOD_LABELS[o.paymentMethod] ?? '',
        staff: o.staffName,
        campus: o.campusCode,
        notes: [o.hasPriceOverride && 'Special price', o.editedAfterPayment && 'Changed after payment']
          .filter(Boolean)
          .join(', '),
      });
    }
    const total = ws.addRow({
      order: `Total (${r.totals.orders} orders)`,
      pages: r.totals.pages,
      amount: r.totals.paisa / 100,
    });
    total.font = { bold: true };
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    const info = wb.addWorksheet('About');
    info.columns = [{ width: 18 }, { width: 50 }];
    info.addRows([
      ['Orders'],
      ['Who', r.scope],
      ['Dates', r.period],
      ...(r.truncated ? [['Note', 'Only the newest 10,000 orders are included. Choose fewer dates.']] : []),
    ]);
    info.getRow(1).font = { bold: true, size: 14 };
    return { buffer: await wb.xlsx.writeBuffer(), name: fileName(filters, 'xlsx') };
  }

  async function pdf(user, filters) {
    const r = await load(user, filters);
    const doc = createDocument({
      title: `Orders — ${r.period}`,
      subtitle: r.truncated ? `${r.scope} (newest 10,000 orders only)` : r.scope,
      landscape: true,
    });
    table(
      doc,
      [
        { header: 'Order', key: 'orderNumber', width: 1.2 },
        { header: 'Date', value: (o) => formatDateTime(o.createdAt), width: 1.5 },
        { header: 'Student', value: (o) => `${o.studentName}\n${o.vuId}`, width: 2 },
        { header: 'Phone', value: (o) => o.studentPhone ?? '', width: 1.3 },
        { header: 'Pages', key: 'totalPages', width: 0.6, align: 'right' },
        {
          header: 'Amount',
          key: 'amount',
          value: (o) => formatPaisa(o.totalPaisa, { symbol: false }),
          width: 1,
          align: 'right',
        },
        { header: 'Paid by', value: (o) => PAYMENT_METHOD_LABELS[o.paymentMethod] ?? '', width: 1 },
        { header: 'Taken by', key: 'staffName', width: 1.4 },
      ],
      r.items,
      {
        fontSize: 8,
        totals: {
          orderNumber: `Total (${r.totals.orders})`,
          totalPages: r.totals.pages,
          amount: formatPaisa(r.totals.paisa, { symbol: false }),
        },
      },
    );
    return finish(doc);
  }

  return { xlsx, pdf };
}

function fileName({ from, to }, ext) {
  const range = from || to ? `-${from ?? 'start'}-to-${to ?? 'today'}` : '';
  return `orders${range}.${ext}`;
}
