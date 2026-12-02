import ExcelJS from 'exceljs';
import { courseCodeSchema } from '@skans/shared';

const cellText = (v) => {
  if (v == null) return '';
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
    if ('text' in v) return String(v.text);
    if ('result' in v) return String(v.result ?? '');
  }
  return String(v);
};

// Reads every sheet, finds the "COURSE CODE" column under its header, and returns the codes.
// Cells like "MCM310/MCMP310" hold two codes and are split.
export async function readCourseCodes(file) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const found = [];
  for (const ws of wb.worksheets) {
    let column = null;
    ws.eachRow((row, rowNumber) => {
      if (column === null) {
        row.eachCell((cell, col) => {
          if (/^\s*course\s*code\s*$/i.test(cellText(cell.value))) column = col;
        });
        return;
      }
      const raw = cellText(row.getCell(column).value).trim();
      if (raw) found.push({ raw, sheet: ws.name, rowNumber });
    });
  }
  return found;
}

export async function importCourseCodes(db, file, source = 'Course codes.xlsx') {
  const entries = await readCourseCodes(file);
  const report = {
    rowsRead: entries.length,
    imported: 0,
    alreadyThere: 0,
    duplicatesInFile: 0,
    invalid: [],
    split: [],
  };
  const seen = new Set();
  const codes = [];
  for (const e of entries) {
    const parts = e.raw
      .split('/')
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length > 1) report.split.push(`${e.raw} -> ${parts.join(', ')}`);
    for (const part of parts) {
      const parsed = courseCodeSchema.safeParse(part);
      if (!parsed.success) {
        report.invalid.push(`${e.sheet} row ${e.rowNumber}: "${part}"`);
        continue;
      }
      if (seen.has(parsed.data)) {
        report.duplicatesInFile += 1;
        continue;
      }
      seen.add(parsed.data);
      codes.push(parsed.data);
    }
  }
  await db.transaction(async (trx) => {
    for (const code of codes) {
      const { rowCount } = await trx.raw(
        'INSERT INTO course_codes (code, source) VALUES (?, ?) ON CONFLICT (code) DO NOTHING',
        [code, source],
      );
      if (rowCount) report.imported += 1;
      else report.alreadyThere += 1;
    }
  });
  return report;
}
