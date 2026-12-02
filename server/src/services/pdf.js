// Small helpers for printable A4 documents (pickup slips, vendor statements, reports) with pdfkit.
import PDFDocument from 'pdfkit';
import { formatDateTime } from '@skans/shared';

export const A4 = { width: 595.28, height: 841.89, margin: 40 };

export function createDocument({ title, subtitle, landscape = false }) {
  const doc = new PDFDocument({
    size: 'A4',
    layout: landscape ? 'landscape' : 'portrait',
    margin: A4.margin,
    bufferPages: true,
    info: { Title: title, Author: 'SKANS' },
  });
  doc.font('Helvetica-Bold').fontSize(16).fillColor('black').text(title);
  if (subtitle) doc.font('Helvetica').fontSize(10).text(subtitle);
  doc.moveDown(0.8);
  return doc;
}

const usableWidth = (doc) => doc.page.width - doc.page.margins.left - doc.page.margins.right;
const bottom = (doc) => doc.page.height - doc.page.margins.bottom;

export function heading(doc, text) {
  if (doc.y > bottom(doc) - 60) doc.addPage();
  doc.moveDown(0.4).font('Helvetica-Bold').fontSize(12).text(text, doc.page.margins.left);
  doc.moveDown(0.3);
}

export function keyValues(doc, pairs) {
  for (const [label, value] of pairs) {
    doc.font('Helvetica').fontSize(10).text(`${label}: `, doc.page.margins.left, doc.y, { continued: true });
    doc.font('Helvetica-Bold').text(String(value ?? ''));
  }
  doc.moveDown(0.4);
}

// columns: [{ header, key | value(row), width (share), align }]. Repeats the header on new pages.
export function table(doc, columns, rows, { fontSize = 9, totals } = {}) {
  const left = doc.page.margins.left;
  const full = usableWidth(doc);
  const shares = columns.reduce((s, c) => s + (c.width ?? 1), 0);
  const widths = columns.map((c) => ((c.width ?? 1) / shares) * full);
  const pad = 3;

  const rowHeight = (cells, bold) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
    return Math.max(...cells.map((t, i) => doc.heightOfString(t, { width: widths[i] - 2 * pad }))) + 2 * pad;
  };
  const drawRow = (cells, { bold = false, fill } = {}) => {
    const h = rowHeight(cells, bold);
    if (doc.y + h > bottom(doc)) {
      doc.addPage();
      drawHeader();
    }
    const y = doc.y;
    if (fill) doc.save().rect(left, y, full, h).fill(fill).restore();
    let x = left;
    cells.forEach((t, i) => {
      doc
        .fillColor('black')
        .font(bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(fontSize)
        .text(t, x + pad, y + pad, { width: widths[i] - 2 * pad, align: columns[i].align ?? 'left' });
      x += widths[i];
    });
    doc
      .moveTo(left, y + h)
      .lineTo(left + full, y + h)
      .lineWidth(0.3)
      .stroke('#999999');
    doc.y = y + h;
  };
  const drawHeader = () =>
    drawRow(
      columns.map((c) => c.header),
      { bold: true, fill: '#e5e7eb' },
    );

  drawHeader();
  if (!rows.length) drawRow(columns.map((_, i) => (i === 0 ? 'Nothing to show.' : '')));
  for (const row of rows) {
    drawRow(columns.map((c) => String((c.value ? c.value(row) : row[c.key]) ?? '')));
  }
  if (totals)
    drawRow(
      columns.map((c, i) => String(totals[c.key] ?? (i === 0 ? 'Total' : ''))),
      { bold: true },
    );
  doc.x = left;
  doc.moveDown(0.6);
}

export function signatureLines(doc, labels) {
  if (doc.y > bottom(doc) - 90) doc.addPage();
  doc.moveDown(2.5);
  const left = doc.page.margins.left;
  const gap = 30;
  const w = (usableWidth(doc) - gap * (labels.length - 1)) / labels.length;
  const y = doc.y;
  labels.forEach((label, i) => {
    const x = left + i * (w + gap);
    doc
      .moveTo(x, y)
      .lineTo(x + w, y)
      .lineWidth(0.6)
      .stroke('black');
    doc
      .font('Helvetica')
      .fontSize(9)
      .text(label, x, y + 4, { width: w });
  });
  doc.x = left;
}

// Page numbers and print time at the bottom of every page.
export function finish(doc) {
  const range = doc.bufferedPageRange();
  const printed = `Printed ${formatDateTime(new Date())}`;
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const margin = doc.page.margins.bottom;
    const y = doc.page.height - margin + 12;
    doc.page.margins.bottom = 0; // writing inside the bottom margin would otherwise start a new page
    doc.font('Helvetica').fontSize(8).fillColor('#444444');
    doc.text(printed, doc.page.margins.left, y, { lineBreak: false });
    doc.text(`Page ${i + 1} of ${range.count}`, doc.page.margins.left, y, {
      width: usableWidth(doc),
      align: 'right',
      lineBreak: false,
    });
    doc.page.margins.bottom = margin;
  }
  doc.end();
  return doc;
}
