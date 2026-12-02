// Nightly job (run by Task Scheduler): database dump + copy of uploaded files + tidy old dumps.
// Safe to run by hand too: node scripts/nightly-backup.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadEnv, backupRoot } from './lib.mjs';

const KEEP_DAYS = 30;
const KEEP_AT_LEAST = 7;
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const stamp = () => new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Karachi' });

function copyNew(from, to) {
  let copied = 0;
  if (!fs.existsSync(from)) return copied;
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) copied += copyNew(src, dst);
    else if (!fs.existsSync(dst)) {
      fs.copyFileSync(src, dst);
      copied += 1;
    }
  }
  return copied;
}

try {
  loadEnv({ required: true });
  console.log(`==== ${stamp()} nightly backup started`);

  const dump = spawnSync(process.execPath, [path.join(here, 'db-backup.mjs')], { stdio: 'inherit', cwd: root });
  if (dump.status !== 0) throw new Error('The database backup failed.');

  // Uploaded files are only ever added, never changed, so copying new files is enough.
  const uploadsFrom = path.resolve(root, process.env.UPLOAD_DIR || './data/uploads', 'live');
  const copied = copyNew(uploadsFrom, path.join(backupRoot(), 'uploads', 'live'));
  console.log(`Uploaded files: ${copied} new file(s) copied.`);

  const dbDir = path.join(backupRoot(), 'db');
  const dumps = fs
    .readdirSync(dbDir)
    .filter((f) => f.endsWith('.dump'))
    .map((f) => ({ f, t: fs.statSync(path.join(dbDir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  const cutoff = Date.now() - KEEP_DAYS * 86400_000;
  let removed = 0;
  for (const d of dumps.slice(KEEP_AT_LEAST)) {
    if (d.t < cutoff) {
      fs.rmSync(path.join(dbDir, d.f));
      removed += 1;
    }
  }
  console.log(`Old database backups removed: ${removed} (kept ${dumps.length - removed}).`);
  console.log(`==== ${stamp()} nightly backup finished OK`);
} catch (err) {
  console.error(`==== ${stamp()} nightly backup FAILED: ${err.message}`);
  process.exit(1);
}
