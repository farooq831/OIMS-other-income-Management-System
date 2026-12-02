// Excel and PDF download of the CBE Unfreeze Paper registrations list (same search and filters as the screen).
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

export function createCbeBookingExportService(cbe) {
  async function load(user, filters) {
    const { items, truncated } = await cbe.exportBookings(user, filters);
    const totals = items.reduce((t, b) => ({ regs: t.regs + 1, paisa: t.paisa + b.totalPaisa }), {
      regs: 0,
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
    const ws = wb.addWorksheet('Registrations');
    ws.columns = [
      { header: 'Receipt', key: 'number', width: 14 },
      { header: 'Date', key: 'date', width: 22 },
      { header: 'ACCA reg. no.', key: 'regNo', width: 16 },
      { header: 'Student', key: 'student', width: 26 },
      { header: 'Papers', key: 'papers', width: 40 },
      { header: 'Amount (Rs)', key: 'amount', width: 14, style: { numFmt: '#,##0.00' } },
      { header: 'Paid by', key: 'paidBy', width: 15 },
      { header: 'Taken by', key: 'staff', width: 22 },
      ...(user.role === ROLES.ACCOUNTANT ? [{ header: 'Campus', key: 'campus', width: 9 }] : []),
    ];
    for (const b of r.items) {
      ws.addRow({
        number: b.number,
        date: formatDateTime(b.createdAt),
        regNo: b.student.regNo,
        student: b.student.name,
        papers: b.paper.name,
        amount: b.totalPaisa / 100, // display only; the database keeps whole paisa
        paidBy: PAYMENT_METHOD_LABELS[b.payment.method] ?? '',
        staff: b.staffName,
        campus: b.campus.code,
      });
    }
    ws.addRow({ number: `Total (${r.totals.regs} registrations)`, amount: r.totals.paisa / 100 }).font = { bold: true };
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    const info = wb.addWorksheet('About');
    info.columns = [{ width: 18 }, { width: 50 }];
    info.addRows([
      ['CBE Unfreeze Paper registrations'],
      ['Who', r.scope],
      ['Dates', r.period],
      ...(r.truncated ? [['Note', 'Only the newest 10,000 registrations are included. Choose fewer dates.']] : []),
    ]);
    info.getRow(1).font = { bold: true, size: 14 };
    return { buffer: await wb.xlsx.writeBuffer(), name: fileName(filters, 'xlsx') };
  }

  async function pdf(user, filters) {
    const r = await load(user, filters);
    const doc = createDocument({
      title: `CBE Unfreeze Paper registrations — ${r.period}`,
      subtitle: r.truncated ? `${r.scope} (newest 10,000 registrations only)` : r.scope,
      landscape: true,
    });
    table(
      doc,
      [
        { header: 'Receipt', key: 'number', width: 1.2 },
        { header: 'Date', value: (b) => formatDateTime(b.createdAt), width: 1.5 },
        { header: 'Reg. no.', value: (b) => b.student.regNo, width: 1.3 },
        { header: 'Student', value: (b) => b.student.name, width: 1.8 },
        { header: 'Papers', value: (b) => b.paper.name, width: 2.6 },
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
        totals: { number: `Total (${r.totals.regs})`, amount: formatPaisa(r.totals.paisa, { symbol: false }) },
      },
    );
    return finish(doc);
  }

  return { xlsx, pdf };
}

function fileName({ from, to }, ext) {
  const range = from || to ? `-${from ?? 'start'}-to-${to ?? 'today'}` : '';
  return `cbe-registrations${range}.${ext}`;
}
