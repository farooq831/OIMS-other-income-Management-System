// npm run demo:clear — removes all practice data (the "demo" area of the test database and its
// uploaded practice pictures). Real data is never touched.
import fs from 'node:fs/promises';
import { config } from '../src/config.js';
import { dropSchema } from '../src/db/knex.js';
import { fail } from './lib.js';

try {
  if (!config.demo) throw new Error('Run this with: npm run demo:clear');
  await dropSchema('demo');
  await fs.rm(config.uploadDir, { recursive: true, force: true });
  console.log(`Practice data removed from ${config.db.database}. Your real data was not touched.`);
} catch (err) {
  fail(err);
}
