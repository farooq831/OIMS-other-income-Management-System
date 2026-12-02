// CBE Unfreeze Paper receipt as PDF (pdfkit): same C5 sheet as the other receipts (student copy and office copy).
// Black and white only. Shows the ACCA registration number, student name and each paper with its next paper date.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { drawItems } from './receiptItems.js';
import { PAYMENT_METHOD_LABELS, REFUND_NOTICE, formatDate, formatDateTime, formatPaisa } from '@skans/shared';

const MM = 72 / 25.4;
const PAGE = { width: 162 * MM, height: 229 * MM };
const MARGIN_X = 8 * MM;
const MARGIN_TOP = 7 * MM;
const MARGIN_BOTTOM = 7 * MM;
const BASE = 9;
const LOGO_WIDTH = 30 * MM;
const LOGO_HEIGHT = LOGO_WIDTH * (775 / 3114);
const LOGO_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../assets/skans-logo.png');

function drawCopy(doc, booking, label, top) {
  const left = MARGIN_X;
  const width = PAGE.width - 2 * MARGIN_X;
  const line = (y, weight = 0.6) =>
    doc
      .moveTo(left, y)
      .lineTo(left + width, y)
      .lineWidth(weight)
      .stroke('black');
  const regular = (size = BASE) => doc.font('Helvetica').fontSize(size);
  const bold = (size = BASE) => doc.font('Helvetica-Bold').fontSize(size);
  const small = (text, x, y, opts = {}) => bold(6.5).text(text.toUpperCase(), x, y, { characterSpacing: 0.6, ...opts });

  doc.fillColor('black');
  const labelWidth = 24 * MM;
  const textX = left + LOGO_WIDTH + 10;
  const textWidth = width - LOGO_WIDTH - labelWidth - 20;
  doc.image(LOGO_FILE, left, top, { width: LOGO_WIDTH });
  doc
    .moveTo(textX - 5, top)
    .lineTo(textX - 5, top + LOGO_HEIGHT)
    .lineWidth(0.8)
    .stroke('black');
  bold(12.5).text(booking.campus.name, textX, top + 2, { width: textWidth, align: 'center' });
  if (booking.campus.phones.length)
    regular().text(`Tel: ${booking.campus.phones.join(', ')}`, textX, doc.y + 1, { width: textWidth, align: 'center' });
  doc
    .rect(left + width - labelWidth, top, labelWidth, 14)
    .lineWidth(0.8)
    .stroke('black');
  bold(7.5).text(label.toUpperCase(), left + width - labelWidth, top + 3.5, {
    width: labelWidth,
    align: 'center',
    characterSpacing: 0.5,
  });
  let y = Math.max(doc.y, top + LOGO_HEIGHT) + 9;

  line(y, 1.5);
  bold(11.5).text('CBE UNFREEZE PAPER RECEIPT', left, y + 4.5, { width, align: 'center', characterSpacing: 2.2 });
  y += 22;
  line(y, 0.5);
  y += 7;

  small('Receipt no.', left, y);
  small('Date', left, y, { width, align: 'right' });
  bold(16).text(booking.number, left, y + 8, { width });
  bold().text(formatDateTime(booking.createdAt), left, y + 14, { width, align: 'right' });
  y += 31;

  line(y, 0.5);
  y += 5;
  const colW = [width * 0.4, width * 0.6];
  [
    ['ACCA reg. no.', booking.student.regNo],
    ['Student name', booking.student.name],
  ].reduce((x, [name, value], i) => {
    small(name, x, y);
    bold().text(`${value}`, x, y + 8, { width: colW[i] - 6, lineBreak: false, ellipsis: true });
    return x + colW[i];
  }, left);
  y += 24;
  line(y, 0.5);
  y += 6;

  // Dates are optional: the date column appears only when at least one paper has a date.
  const withDates = booking.lines.some((l) => l.nextDate);
  drawItems(
    doc,
    { left, width, y, line, small, bold, regular, MM },
    {
      first: { title: 'Code', width: 27 * MM },
      middle: { title: 'Paper' },
      last: withDates ? { title: 'Next paper date', width: 30 * MM } : null,
      rows: booking.lines.map((l) => ({
        first: l.paperCode,
        middle: l.paperName,
        last: l.nextDate ? formatDate(`${l.nextDate}T12:00:00+05:00`) : '',
      })),
    },
  );
  const blockTop = doc.y + 6;
  const boxW = 52 * MM;
  const info = (name, value) => {
    regular().text(`${name}: `, left, doc.y, { width: width - boxW - 12, continued: true });
    bold().text(value, { width: width - boxW - 12 });
  };
  doc.y = blockTop;
  info(
    'Paid by',
    `${PAYMENT_METHOD_LABELS[booking.payment.method]}${booking.payment.reference ? ` (ref ${booking.payment.reference})` : ''}`,
  );
  info('Served by', booking.staffName);
  const infoEnd = doc.y;
  const boxH = 33;
  doc
    .rect(left + width - boxW, infoEnd - boxH, boxW, boxH)
    .lineWidth(1.5)
    .stroke('black');
  small('Total paid', left + width - boxW, infoEnd - boxH + 5, { width: boxW - 8, align: 'right' });
  bold(16).text(formatPaisa(booking.totalPaisa), left + width - boxW, infoEnd - boxH + 14, {
    width: boxW - 8,
    align: 'right',
  });
  doc.y = Math.max(infoEnd, blockTop + 4) + 8;

  line(doc.y, 0.5);
  doc.y += 5;
  bold().text(REFUND_NOTICE, left, doc.y, { width, align: 'center' });
  doc.moveDown(0.3);
  regular(7.5);
  for (const lineText of (booking.campus.address ?? '').split(/\r?\n/).filter(Boolean))
    doc.text(lineText, left, doc.y, { width, align: 'center' });
  return doc.y;
}

export function cbeReceiptPdf(booking) {
  const doc = new PDFDocument({
    size: [PAGE.width, PAGE.height],
    margins: { top: MARGIN_TOP, bottom: 2, left: MARGIN_X, right: MARGIN_X },
    info: { Title: `Receipt ${booking.number}` },
  });
  const end1 = drawCopy(doc, booking, 'Student copy', MARGIN_TOP);
  const height = end1 - MARGIN_TOP;
  const y2 = Math.max(PAGE.height / 2 + 4, end1 + 16);
  if (y2 + height > PAGE.height - MARGIN_BOTTOM) throw new Error('Receipt does not fit on the sheet');
  const cutY = y2 - 10;
  doc
    .save()
    .moveTo(MARGIN_X, cutY)
    .lineTo(PAGE.width - MARGIN_X, cutY)
    .lineWidth(0.6)
    .dash(3, { space: 3 })
    .stroke('black')
    .undash()
    .restore();
  doc
    .font('Helvetica')
    .fontSize(6.5)
    .fillColor('black')
    .text('cut here', MARGIN_X, cutY + 2, { width: PAGE.width - 2 * MARGIN_X, align: 'center' });
  drawCopy(doc, booking, 'Office copy', y2);
  doc.end();
  return doc;
}
