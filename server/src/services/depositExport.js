// Excel and PDF downloads for the Deposits page: for every day, who has to hand over how much,
// and (for days already sent) the receipts and who approved them.
import ExcelJS from 'exceljs';
import { DEPOSIT_RECEIPT_KINDS, DEPOSIT_STATUS_LABELS, formatDate, formatDateTime, formatPaisa } from '@skans/shared';
import { createDocument, finish, heading, keyValues, table } from './pdf.js';

const dayText = (d) => formatDate(`${d}T12:00:00+05:00`);
const STATE_TEXT = { due: 'To send', pending: 'Waiting for accounts', cleared: 'Cleared' };
const TITLES = {
  due: 'Sales still to send',
  pending: 'Sales waiting for accounts',
  cleared: 'Cleared sales',
  all: 'Daily sales and deposits',
};
const money = (p) => formatPaisa(p, { symbol: false });

export function createDepositExportService(deposits) {
  async function xlsx(user, filters) {
    const r = await deposits.report(user, filters);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'SKANS';
    const fmt = '#,##0.00';

    const sum = wb.addWorksheet('Days');
    sum.columns = [
      { header: 'Day', key: 'day', width: 16 },
      { header: 'Total sales (Rs)', key: 'sales', width: 17, style: { numFmt: fmt } },
      { header: 'Already sent (Rs)', key: 'sent', width: 17, style: { numFmt: fmt } },
      { header: 'To send (Rs)', key: 'due', width: 15, style: { numFmt: fmt } },
      { header: 'Status', key: 'state', width: 22 },
    ];
    for (const d of r.days) {
      sum.addRow({
        day: dayText(d.day),
        sales: d.salesPaisa / 100,
        sent: (d.pendingPaisa + d.approvedPaisa) / 100,
        due: d.duePaisa / 100,
        state: STATE_TEXT[d.state],
      });
    }
    const t = sum.addRow({
      day: 'Total',
      sales: r.days.reduce((a, d) => a + d.salesPaisa, 0) / 100,
      sent: (r.pendingPaisa + r.approvedPaisa) / 100,
      due: r.duePaisa / 100,
    });
    t.font = { bold: true };
    sum.getRow(1).font = { bold: true };
    sum.views = [{ state: 'frozen', ySplit: 1 }];

    const who = wb.addWorksheet('Who gives how much');
    who.columns = [
      { header: 'Day', key: 'day', width: 16 },
      { header: 'Staff', key: 'staff', width: 28 },
      { header: 'Orders', key: 'orders', width: 9 },
      { header: 'Amount (Rs)', key: 'amount', width: 15, style: { numFmt: fmt } },
    ];
    for (const d of r.days) {
      for (const s of d.staff) {
        who.addRow({ day: dayText(d.day), staff: s.staffName, orders: s.orders, amount: s.amountPaisa / 100 });
      }
    }
    who.addRow({});
    who.addRow({ day: 'Total for each staff member' }).font = { bold: true };
    for (const s of r.staffTotals) {
      who.addRow({ staff: s.staffName, orders: s.orders, amount: s.amountPaisa / 100 }).font = { bold: true };
    }
    who.getRow(1).font = { bold: true };
    who.views = [{ state: 'frozen', ySplit: 1 }];

    if (r.state !== 'due') {
      const rec = wb.addWorksheet('Receipts');
      rec.columns = [
        { header: 'Day', key: 'day', width: 16 },
        { header: 'Day amount sent (Rs)', key: 'dayAmount', width: 20, style: { numFmt: fmt } },
        { header: 'Sent on', key: 'sentAt', width: 22 },
        { header: 'Sent by', key: 'sentBy', width: 22 },
        { header: 'Status', key: 'status', width: 20 },
        { header: 'Approved by', key: 'by', width: 22 },
        { header: 'Approved on', key: 'at', width: 22 },
        { header: 'Receipt', key: 'kind', width: 22 },
        { header: 'Reference', key: 'ref', width: 18 },
        { header: 'Receipt amount (Rs)', key: 'amount', width: 19, style: { numFmt: fmt } },
      ];
      for (const d of r.days) {
        for (const dep of d.deposits) {
          const mine = dep.days.find((x) => x.day === d.day);
          for (const x of dep.receipts) {
            rec.addRow({
              day: dayText(d.day),
              dayAmount: (mine?.amountPaisa ?? 0) / 100,
              sentAt: formatDateTime(dep.submittedAt),
              sentBy: dep.submittedByName,
              status: DEPOSIT_STATUS_LABELS[dep.status],
              by: dep.reviewedByName ?? '',
              at: dep.reviewedAt ? formatDateTime(dep.reviewedAt) : '',
              kind: DEPOSIT_RECEIPT_KINDS[x.kind],
              ref: x.reference ?? '',
              amount: x.amountPaisa / 100,
            });
          }
        }
      }
      rec.getRow(1).font = { bold: true };
      rec.views = [{ state: 'frozen', ySplit: 1 }];
    }
    const info = wb.addWorksheet('About');
    info.columns = [{ width: 18 }, { width: 50 }];
    info.addRows([[TITLES[r.state]], ['Campus', r.campus.name], ['Printed', formatDateTime(new Date())]]);
    info.getRow(1).font = { bold: true, size: 14 };
    return { buffer: await wb.xlsx.writeBuffer(), name: `deposits-${r.state}-${r.campus.code}.xlsx` };
  }

  async function pdf(user, filters) {
    const r = await deposits.report(user, filters);
    const doc = createDocument({
      title: `${TITLES[r.state]} — ${r.campus.name}`,
      subtitle: `Still to send ${formatPaisa(r.duePaisa)}   |   Waiting for accounts ${formatPaisa(r.pendingPaisa)}   |   Approved ${formatPaisa(r.approvedPaisa)}`,
    });

    heading(doc, 'Who gives how much (all days below)');
    table(
      doc,
      [
        { header: 'Staff', key: 'staffName', width: 3 },
        { header: 'Orders', key: 'orders', width: 1, align: 'right' },
        { header: 'Amount (Rs)', value: (s) => money(s.amountPaisa), width: 1.5, align: 'right' },
      ],
      r.staffTotals,
      {
        fontSize: 10,
        totals: {
          staffName: 'Total',
          orders: r.staffTotals.reduce((a, s) => a + s.orders, 0),
          amountPaisa: money(r.staffTotals.reduce((a, s) => a + s.amountPaisa, 0)),
        },
      },
    );

    for (const d of r.days) {
      heading(doc, `${dayText(d.day)}  ·  ${STATE_TEXT[d.state]}`);
      keyValues(doc, [
        ['Total sales', formatPaisa(d.salesPaisa)],
        ['Still to send', formatPaisa(d.duePaisa)],
      ]);
      table(
        doc,
        [
          { header: 'Staff', key: 'staffName', width: 3 },
          { header: 'Orders', key: 'orders', width: 1, align: 'right' },
          { header: 'Amount (Rs)', value: (s) => money(s.amountPaisa), width: 1.5, align: 'right' },
        ],
        d.staff,
        {
          totals: {
            staffName: 'Total',
            orders: d.staff.reduce((a, s) => a + s.orders, 0),
            amountPaisa: money(d.salesPaisa),
          },
        },
      );
      for (const dep of d.deposits) {
        const mine = dep.days.find((x) => x.day === d.day);
        doc
          .font('Helvetica')
          .fontSize(9)
          .fillColor('black')
          .text(
            `${formatPaisa(mine?.amountPaisa ?? 0)} of this day was sent on ${formatDateTime(dep.submittedAt)} by ${dep.submittedByName}. ` +
              (dep.status === 'approved'
                ? `Approved by ${dep.reviewedByName} on ${formatDateTime(dep.reviewedAt)}.`
                : 'Waiting for the accounts office.'),
            doc.page.margins.left,
            doc.y,
          );
        doc.text(
          'Receipts: ' +
            dep.receipts
              .map(
                (x) =>
                  `${DEPOSIT_RECEIPT_KINDS[x.kind]}${x.reference ? ` ${x.reference}` : ''} ${formatPaisa(x.amountPaisa)}`,
              )
              .join('; '),
          doc.page.margins.left,
          doc.y,
        );
        doc.moveDown(0.5);
      }
    }
    if (!r.days.length) doc.font('Helvetica').fontSize(11).text('Nothing to show.', doc.page.margins.left, doc.y);
    return finish(doc);
  }

  return { xlsx, pdf };
}
