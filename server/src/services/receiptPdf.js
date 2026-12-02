// Book receipt as PDF (pdfkit): one C5 sheet with a student copy and an office copy. Black and white only.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import {
  PAYMENT_METHOD_LABELS,
  REFUND_NOTICE,
  formatDateTime,
  formatPaisa,
  fullBookPriceText,
  receiptCampus,
  receiptExtraPayments,
  receiptNumber,
  receiptTotalPaid,
} from '@skans/shared';

const MM = 72 / 25.4;
const PAGE = { width: 162 * MM, height: 229 * MM };
const MARGIN_X = 8 * MM;
const MARGIN_TOP = 7 * MM;
const MARGIN_BOTTOM = 7 * MM;
const BASE = 9;
const LOGO_WIDTH = 20 * MM;
const LOGO_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../assets/vu-logo.png');

// Draws one copy starting at `top` and returns the y position where it ended.
function drawCopy(doc, order, label, top) {
  const campus = receiptCampus(order.campus);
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
  // Header: logo, campus name and phones in the middle, copy label on the right.
  const labelWidth = 24 * MM;
  const textX = left + LOGO_WIDTH + 10;
  const textWidth = width - LOGO_WIDTH - labelWidth - 20;
  doc.image(LOGO_FILE, left, top, { width: LOGO_WIDTH });
  bold(12.5).text(`${campus.name}${campus.vuCode ? ` (${campus.vuCode})` : ''}`, textX, top + 2, {
    width: textWidth,
    align: 'center',
  });
  if (campus.phones.length)
    regular().text(`Tel: ${campus.phones.join(', ')}`, textX, doc.y + 1, { width: textWidth, align: 'center' });
  doc
    .rect(left + width - labelWidth, top, labelWidth, 14)
    .lineWidth(0.8)
    .stroke('black');
  bold(7.5).text(label.toUpperCase(), left + width - labelWidth, top + 3.5, {
    width: labelWidth,
    align: 'center',
    characterSpacing: 0.5,
  });
  let y = Math.max(doc.y, top + LOGO_WIDTH * (848 / 1255)) + 7;

  // Title banner
  line(y, 1.5);
  bold(11.5).text('BOOK’S RECEIPT', left, y + 4.5, { width, align: 'center', characterSpacing: 2.2 });
  y += 22;
  line(y, 0.5);
  y += 7;

  // Receipt number and date
  small('Receipt no.', left, y);
  small('Date', left, y, { width, align: 'right' });
  bold(16).text(receiptNumber(order.orderNumber), left, y + 8, { width });
  bold().text(formatDateTime(order.createdAt), left, y + 14, { width, align: 'right' });
  y += 31;

  // Student
  line(y, 0.5);
  y += 5;
  const colW = [width * 0.26, width * 0.46, width * 0.28];
  const cols = [
    ['VU ID', order.student.vuId],
    ['Student name', order.student.name],
    ...(order.student.phone ? [['Phone', order.student.phone]] : []),
  ];
  let x = left;
  cols.forEach(([name, value], i) => {
    small(name, x, y);
    bold().text(`${value}`, x, y + 8, { width: colW[i] - 6, lineBreak: false, ellipsis: true });
    x += colW[i];
  });
  y += 24;
  line(y, 0.5);
  y += 6;

  // Books
  small('Books', left, y);
  doc.y = y + 9;
  order.lines.forEach((l, i) => {
    const prefix = order.lines.length > 1 ? `${i + 1}. ` : '';
    regular(10).text(prefix, left, doc.y, { width, continued: true });
    bold(10).text(l.courseCode, { continued: Boolean(l.title) });
    const rest = [l.title && ` – ${l.title}`, fullBookPriceText(l) && ` ${fullBookPriceText(l)}`]
      .filter(Boolean)
      .join('');
    if (rest) regular(10).text(rest, { width });
    doc.y += 1.5;
  });

  // Payment details on the left, total in a box on the right
  const blockTop = doc.y + 6;
  const boxW = 52 * MM;
  const info = (name, value) => {
    regular().text(`${name}: `, left, doc.y, { width: width - boxW - 12, continued: true });
    bold().text(value, { width: width - boxW - 12 });
  };
  doc.y = blockTop;
  const payment = order.payments[0];
  if (payment)
    info(
      'Paid by',
      `${PAYMENT_METHOD_LABELS[payment.method]}${payment.reference ? ` (ref ${payment.reference})` : ''}`,
    );
  for (const text of receiptExtraPayments(order)) info('Also paid', text);
  info('Served by', order.staffName);
  const infoEnd = doc.y;
  const boxH = 33;
  doc
    .rect(left + width - boxW, infoEnd - boxH, boxW, boxH)
    .lineWidth(1.5)
    .stroke('black');
  small('Total paid', left + width - boxW, infoEnd - boxH + 5, { width: boxW - 8, align: 'right' });
  bold(16).text(formatPaisa(receiptTotalPaid(order)), left + width - boxW, infoEnd - boxH + 14, {
    width: boxW - 8,
    align: 'right',
  });
  doc.y = Math.max(infoEnd, blockTop + 4) + 8;

  // Footer
  line(doc.y, 0.5);
  doc.y += 5;
  bold().text(REFUND_NOTICE, left, doc.y, { width, align: 'center' });
  doc.moveDown(0.3);
  regular(7.5);
  for (const lineText of campus.addressLines) doc.text(lineText, left, doc.y, { width, align: 'center' });
  return doc.y;
}
export function receiptPdf(order) {
  const doc = new PDFDocument({
    size: [PAGE.width, PAGE.height],
    margins: { top: MARGIN_TOP, bottom: 2, left: MARGIN_X, right: MARGIN_X },
    info: { Title: `Receipt ${order.orderNumber}`, Author: receiptCampus(order.campus).name },
  });
  const cut = (y) => {
    doc
      .save()
      .moveTo(MARGIN_X, y)
      .lineTo(PAGE.width - MARGIN_X, y)
      .lineWidth(0.6)
      .dash(3, { space: 3 })
      .stroke('black')
      .undash()
      .restore();
    doc
      .font('Helvetica')
      .fontSize(6.5)
      .fillColor('black')
      .text('cut here', MARGIN_X, y + 2, {
        width: PAGE.width - 2 * MARGIN_X,
        align: 'center',
      });
  };

  const end1 = drawCopy(doc, order, 'Student copy', MARGIN_TOP);
  const height = end1 - MARGIN_TOP;
  // The office copy goes in the lower half; a very long order moves it to a second sheet.
  let y2 = Math.max(PAGE.height / 2 + 4, end1 + 16);
  if (y2 + height > PAGE.height - MARGIN_BOTTOM) {
    doc.addPage();
    y2 = MARGIN_TOP;
  } else cut(y2 - 10);
  drawCopy(doc, order, 'Office copy', y2);
  doc.end();
  return doc;
}
