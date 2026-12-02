// Excel and PDF download of the canteen receipts list (same search and filters as the screen).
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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthText = (month) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
const billsText = (b) => b.lines.map((l) => `${l.billLabel} (${monthText(l.month)})`).join(', ');

export function createCanteenBookingExportService(canteen) {
  async function load(user, filters) {
    const { items, truncated } = await canteen.exportBookings(user, filters);
    const totals = items.reduce((t, b) => ({ receipts: t.receipts + 1, paisa: t.paisa + b.totalPaisa }), {
      receipts: 0,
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
    const ws = wb.addWorksheet('Canteen receipts');
    ws.columns = [
      { header: 'Receipt', key: 'number', width: 14 },
      { header: 'Date', key: 'date', width: 22 },
      { header: 'Canteen owner', key: 'owner', width: 28 },
      { header: 'Canteen campus', key: 'campus', width: 16 },
      { header: 'Bills', key: 'bills', width: 48 },
      { header: 'Amount (Rs)', key: 'amount', width: 14, style: { numFmt: '#,##0.00' } },
      { header: 'Paid by', key: 'paidBy', width: 15 },
      { header: 'Taken by', key: 'staff', width: 22 },
      ...(user.role === ROLES.ACCOUNTANT ? [{ header: 'Receipt campus', key: 'receiptCampus', width: 14 }] : []),
    ];
    for (const b of r.items) {
      ws.addRow({
        number: b.number,
        date: formatDateTime(b.createdAt),
        owner: b.canteen.ownerName,
        campus: b.canteen.campusCode,
        bills: billsText(b),
        amount: b.totalPaisa / 100, // display only; the database keeps whole paisa
        paidBy: PAYMENT_METHOD_LABELS[b.payment.method] ?? '',
        staff: b.staffName,
        receiptCampus: b.campus.code,
      });
    }
    ws.addRow({ number: `Total (${r.totals.receipts} receipts)`, amount: r.totals.paisa / 100 }).font = { bold: true };
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    const info = wb.addWorksheet('About');
    info.columns = [{ width: 18 }, { width: 50 }];
    info.addRows([
      ['Canteen receipts'],
      ['Who', r.scope],
      ['Dates', r.period],
      ...(r.truncated ? [['Note', 'Only the newest 10,000 receipts are included. Choose fewer dates.']] : []),
    ]);
    info.getRow(1).font = { bold: true, size: 14 };
    return { buffer: await wb.xlsx.writeBuffer(), name: fileName(filters, 'xlsx') };
  }

  async function pdf(user, filters) {
    const r = await load(user, filters);
    const doc = createDocument({
      title: `Canteen receipts — ${r.period}`,
      subtitle: r.truncated ? `${r.scope} (newest 10,000 receipts only)` : r.scope,
      landscape: true,
    });
    table(
      doc,
      [
        { header: 'Receipt', key: 'number', width: 1.2 },
        { header: 'Date', value: (b) => formatDateTime(b.createdAt), width: 1.5 },
        { header: 'Canteen owner', value: (b) => `${b.canteen.ownerName} (${b.canteen.campusCode})`, width: 2 },
        { header: 'Bills', value: (b) => billsText(b), width: 3 },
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
        totals: { number: `Total (${r.totals.receipts})`, amount: formatPaisa(r.totals.paisa, { symbol: false }) },
      },
    );
    return finish(doc);
  }

  return { xlsx, pdf };
}

function fileName({ from, to }, ext) {
  const range = from || to ? `-${from ?? 'start'}-to-${to ?? 'today'}` : '';
  return `canteen-receipts${range}.${ext}`;
}
