// Excel and PDF download of the ACCA Notes sales list (same search and filters as the screen).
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

export function createAccaBookingExportService(acca) {
  async function load(user, filters) {
    const { items, truncated } = await acca.exportBookings(user, filters);
    const totals = items.reduce((t, b) => ({ sales: t.sales + 1, paisa: t.paisa + b.totalPaisa }), {
      sales: 0,
      paisa: 0,
    });
    const everyone = user.role === ROLES.ACCOUNTANT ? 'All teams' : (user.campusName ?? '');
    const person =
      user.role === ROLES.STAFF || filters.mine
        ? user.fullName
        : filters.staffId
          ? items.find((b) => b.takenById === filters.staffId)?.staffName
          : null;
    return {
      items,
      truncated,
      totals,
      scope: person ? `${person} · ${everyone}` : everyone,
      period: periodText(filters),
    };
  }

  async function xlsx(user, filters) {
    const r = await load(user, filters);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'SKANS';
    const ws = wb.addWorksheet('Sales');
    ws.columns = [
      { header: 'Receipt', key: 'number', width: 14 },
      { header: 'Date', key: 'date', width: 22 },
      { header: 'Student', key: 'student', width: 26 },
      { header: 'Father name', key: 'father', width: 26 },
      { header: 'Mobile', key: 'mobile', width: 16 },
      { header: 'Notes', key: 'papers', width: 40 },
      { header: 'Amount (Rs)', key: 'amount', width: 14, style: { numFmt: '#,##0.00' } },
      { header: 'Paid by', key: 'paidBy', width: 15 },
      { header: 'Taken by', key: 'staff', width: 22 },
      ...(user.role === ROLES.ACCOUNTANT ? [{ header: 'Campus', key: 'campus', width: 9 }] : []),
    ];
    for (const b of r.items) {
      ws.addRow({
        number: b.number,
        date: formatDateTime(b.createdAt),
        student: b.student.name,
        father: b.student.fatherName,
        mobile: b.student.mobile,
        papers: b.paper.name,
        amount: b.totalPaisa / 100, // display only; the database keeps whole paisa
        paidBy: PAYMENT_METHOD_LABELS[b.payment.method] ?? '',
        staff: b.staffName,
        campus: b.campus.code,
      });
    }
    ws.addRow({ number: `Total (${r.totals.sales} sales)`, amount: r.totals.paisa / 100 }).font = { bold: true };
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    const info = wb.addWorksheet('About');
    info.columns = [{ width: 18 }, { width: 50 }];
    info.addRows([
      ['ACCA Notes sales'],
      ['Who', r.scope],
      ['Dates', r.period],
      ...(r.truncated ? [['Note', 'Only the newest 10,000 sales are included. Choose fewer dates.']] : []),
    ]);
    info.getRow(1).font = { bold: true, size: 14 };
    return { buffer: await wb.xlsx.writeBuffer(), name: fileName(filters, 'xlsx') };
  }

  async function pdf(user, filters) {
    const r = await load(user, filters);
    const doc = createDocument({
      title: `ACCA Notes sales — ${r.period}`,
      subtitle: r.truncated ? `${r.scope} (newest 10,000 sales only)` : r.scope,
      landscape: true,
    });
    table(
      doc,
      [
        { header: 'Receipt', key: 'number', width: 1.2 },
        { header: 'Date', value: (b) => formatDateTime(b.createdAt), width: 1.5 },
        { header: 'Student', value: (b) => b.student.name, width: 1.8 },
        { header: 'Mobile', value: (b) => b.student.mobile, width: 1.3 },
        { header: 'Notes', value: (b) => b.paper.name, width: 2.6 },
        {
          header: 'Amount',
          key: 'amount',
          value: (b) => formatPaisa(b.totalPaisa, { symbol: false }),
          width: 1,
          align: 'right',
        },
        { header: 'Paid by', value: (b) => PAYMENT_METHOD_LABELS[b.payment.method] ?? '', width: 1 },
        { header: 'Taken by', key: 'staffName', width: 1.4 },
      ],
      r.items,
      {
        fontSize: 8,
        totals: { number: `Total (${r.totals.sales})`, amount: formatPaisa(r.totals.paisa, { symbol: false }) },
      },
    );
    return finish(doc);
  }

  return { xlsx, pdf };
}

function fileName({ from, to }, ext) {
  const range = from || to ? `-${from ?? 'start'}-to-${to ?? 'today'}` : '';
  return `acca-sales${range}.${ext}`;
}
