// npm run backup — zip the project (without node_modules, .env, build output and logs) into <backup folder>\code\.
// The real uploaded files (payment pictures and canteen bills) ARE included: they belong to the records in the
// database, so a restore needs them back. Uses tar.exe, which is built into Windows 10 and later.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { projectRoot, loadEnv, backupRoot, timestamp, formatBytes } from './lib.mjs';

const EXCLUDES = ['node_modules', '.env', 'backups', 'dist', 'coverage', 'test-results', 'playwright-report', 'logs'];

// Runtime data is left out (logs, practice and test files) except the real uploads: the 'live' folder of the upload
// directory. Everything else under ./data is excluded one folder at a time.
function dataExcludes(uploadsRelative) {
  const dataDir = path.join(projectRoot, 'data');
  if (!fs.existsSync(dataDir)) return [];
  const live = path.resolve(projectRoot, uploadsRelative);
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (live === full || live.startsWith(full + path.sep)) {
        if (live !== full) walk(full); // a folder on the way to the live uploads: look inside it
        continue;
      }
      out.push('./' + path.relative(projectRoot, full).split(path.sep).join('/'));
    }
  };
  walk(dataDir);
  return out;
}
try {
  loadEnv();
  const outDir = path.join(backupRoot(), 'code');
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `${path.basename(projectRoot)}-${timestamp()}.zip`);

  const args = ['-a', '-c', '-f', outFile];
  const uploads = path.join(process.env.UPLOAD_DIR || './data/uploads', 'live');
  const hasUploads = fs.existsSync(path.resolve(projectRoot, uploads));
  for (const pattern of [...EXCLUDES, ...dataExcludes(uploads)]) args.push('--exclude', pattern);
  args.push('-C', projectRoot, '.');

  const result = spawnSync('tar', args, { stdio: ['ignore', 'inherit', 'inherit'] });
  if (result.error) throw new Error(`Could not run tar: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`tar stopped with exit code ${result.status}.`);

  console.log(`Backup saved: ${outFile} (${formatBytes(fs.statSync(outFile).size)})`);
  console.log(hasUploads ? `Includes the uploaded files from ${uploads}.` : 'No uploaded files yet.');
  console.log('Note: .env is NOT in this backup. Keep your own private copy of .env.');
} catch (err) {
  console.error(`Backup failed: ${err.message}`);
  process.exit(1);
}
