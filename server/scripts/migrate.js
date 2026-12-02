// npm run migrate — bring the database tables up to date (safe to run any time).
import { config } from '../src/config.js';
import { migrateLatest } from '../src/db/knex.js';
import { fail } from './lib.js';

try {
  const { files } = await migrateLatest();
  console.log(`Database ${config.db.database} (schema ${config.db.schema}):`);
  console.log(files.length ? `Applied ${files.length} update(s):\n  ${files.join('\n  ')}` : 'Already up to date.');
} catch (err) {
  fail(err);
}
