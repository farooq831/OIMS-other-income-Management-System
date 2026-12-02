// The table of items shared by the three tidy receipts (CBE papers, ACCA notes, short courses): a small header,
// then one row per item with a dotted line between rows. Black and white only.
export function drawItems(doc, tools, { first, middle, last, rows, compact = false }) {
  const { left, width, line, small, bold, regular, MM } = tools;
  let y = tools.y + 4;
  const firstW = first.width;
  const nameX = left + firstW + 4 * MM;
  const nameW = width - firstW - (last ? last.width + 8 * MM : 4 * MM);
  small(first.title, left, y);
  small(middle.title, nameX, y);
  if (last) small(last.title, left, y, { width, align: 'right' });
  y += 10;
  line(y, 0.5);
  doc.y = y + 4;
  const size = compact ? 9.5 : 10; // compact rows let more items fit on the sheet
  const gapAbove = compact ? 1.5 : 3;
  const gapBelow = compact ? 2 : 3.5;
  for (const r of rows) {
    const rowY = doc.y;
    bold(size).text(r.first, left, rowY, { width: firstW, lineBreak: false, ellipsis: true });
    regular(size).text(r.middle, nameX, rowY, { width: nameW });
    const rowEnd = doc.y;
    if (last && r.last) bold(size).text(r.last, left, rowY, { width, align: 'right' });
    doc.y = rowEnd + gapAbove;
    doc
      .save()
      .moveTo(left, doc.y)
      .lineTo(left + width, doc.y)
      .lineWidth(0.4)
      .dash(1, { space: 1.5 })
      .stroke('black')
      .undash()
      .restore();
    doc.y += gapBelow;
  }
  return doc.y;
}
