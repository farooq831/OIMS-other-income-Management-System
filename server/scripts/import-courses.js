// npm run import:courses [-- path\to\file.xlsx]
// Adds course codes for autocomplete. Safe to run again: codes already present are skipped.
import path from 'node:path';
import { config } from '../src/config.js';
import { createDb } from '../src/db/knex.js';
import { importCourseCodes } from '../src/services/courseCodes.js';
import { fail, projectRoot } from './lib.js';

const file = path.resolve(
  process.argv.slice(2).find((a) => !a.startsWith('--')) || path.join(projectRoot, 'Course codes.xlsx'),
);
const db = createDb({ role: 'migrator' });
try {
  const r = await importCourseCodes(db, file, path.basename(file));
  console.log(`Course codes from ${file} into ${config.db.database} (schema ${config.db.schema}):`);
  console.log(`  Rows read:                ${r.rowsRead}`);
  console.log(`  Imported (new):           ${r.imported}`);
  console.log(`  Skipped (already there):  ${r.alreadyThere}`);
  console.log(`  Duplicates in the file:   ${r.duplicatesInFile}`);
  console.log(
    `  Invalid (not imported):   ${r.invalid.length}${r.invalid.length ? `\n    ${r.invalid.join('\n    ')}` : ''}`,
  );
  if (r.split.length) console.log(`  Cells holding two codes (both imported):\n    ${r.split.join('\n    ')}`);
} catch (err) {
  fail(err);
} finally {
  await db.destroy();
}
