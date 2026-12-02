// npm run inspect:courses [-- path\to\file.xlsx]
// Read-only look at the course codes spreadsheet: sheets, columns, row count, samples, problems.
import path from 'node:path';
import ExcelJS from 'exceljs';
import { projectRoot } from './lib.js';

const file = path.resolve(process.argv[2] || path.join(projectRoot, 'Course codes.xlsx'));

const cellText = (cell) => {
  const v = cell.value;
  if (v == null) return '';
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
    if ('text' in v) return String(v.text);
    if ('result' in v) return String(v.result ?? '');
    if (v instanceof Date) return v.toISOString();
  }
  return String(v);
};

const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(file);
console.log(`File: ${file}`);
console.log(`Sheets: ${wb.worksheets.map((w) => `"${w.name}"`).join(', ')}\n`);

for (const ws of wb.worksheets) {
  const rows = [];
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    const cells = [];
    for (let c = 1; c <= ws.columnCount; c++) cells.push(cellText(row.getCell(c)));
    rows.push({ n, cells });
  });
  console.log(`== Sheet "${ws.name}": ${ws.rowCount} rows (${rows.length} non-empty), ${ws.columnCount} columns`);
  if (!rows.length) continue;
  console.log(`Header (row ${rows[0].n}): ${JSON.stringify(rows[0].cells)}`);
  console.log('First rows:');
  for (const r of rows.slice(1, 9)) console.log(`  ${r.n}: ${JSON.stringify(r.cells)}`);
  console.log('Last rows:');
  for (const r of rows.slice(-3)) console.log(`  ${r.n}: ${JSON.stringify(r.cells)}`);

  const data = rows.slice(1);
  for (let c = 0; c < ws.columnCount; c++) {
    const values = data.map((r) => (r.cells[c] ?? '').trim());
    const blanks = values.filter((v) => !v).length;
    const norm = values.filter(Boolean).map((v) => v.toUpperCase().replace(/\s+/g, ''));
    const counts = new Map();
    for (const v of norm) counts.set(v, (counts.get(v) || 0) + 1);
    const dups = [...counts].filter(([, k]) => k > 1);
    const untrimmed = data.filter((r) => (r.cells[c] ?? '') !== (r.cells[c] ?? '').trim()).length;
    console.log(
      `Column ${c + 1} "${rows[0].cells[c]}": blanks=${blanks}, distinct=${counts.size}, duplicated values=${dups.length}` +
        (untrimmed ? `, cells with extra spaces=${untrimmed}` : '') +
        (dups.length
          ? `\n    e.g. ${dups
              .slice(0, 8)
              .map(([v, k]) => `${v} x${k}`)
              .join(', ')}`
          : ''),
    );
  }
  const shapes = new Map();
  for (const r of data) {
    const shape = (r.cells[0] ?? '')
      .trim()
      .replace(/[A-Za-z]/g, 'A')
      .replace(/\d/g, '9');
    shapes.set(shape, (shapes.get(shape) || 0) + 1);
  }
  console.log(
    `Column 1 value shapes (A=letter, 9=digit): ${[...shapes]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([s, k]) => `${s || '(blank)'} x${k}`)
      .join(', ')}\n`,
  );
}
