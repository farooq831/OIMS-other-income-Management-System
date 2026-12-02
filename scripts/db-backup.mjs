// npm run db:backup — pg_dump of the skans_booking database (custom format) into <backup folder>\db\.
// Runs as the owner role from .env; the password goes to pg_dump through PGPASSWORD, never the command line.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadEnv, backupRoot, timestamp, formatBytes } from './lib.mjs';

function findPgDump() {
  const exe = process.platform === 'win32' ? 'pg_dump.exe' : 'pg_dump';
  const configured = process.env.PG_BIN_DIR?.trim();
  if (configured) {
    const candidate = path.join(configured, exe);
    if (!fs.existsSync(candidate)) throw new Error(`pg_dump was not found in PG_BIN_DIR (${configured}).`);
    return candidate;
  }
  const base = 'C:\\Program Files\\PostgreSQL';
  const versions = fs.existsSync(base)
    ? fs
        .readdirSync(base)
        .filter((v) => /^\d+(\.\d+)?$/.test(v) && fs.existsSync(path.join(base, v, 'bin', exe)))
        .sort((a, b) => parseFloat(b) - parseFloat(a))
    : [];
  if (versions.length === 0) {
    throw new Error('pg_dump was not found. Set PG_BIN_DIR in .env to the folder that contains pg_dump.exe.');
  }
  return path.join(base, versions[0], 'bin', exe);
}

try {
  loadEnv({ required: true });
  const { DB_HOST, DB_PORT, DB_NAME, DB_MIGRATOR_USER, DB_MIGRATOR_PASSWORD } = process.env;
  if (!DB_NAME || !DB_MIGRATOR_USER || !DB_MIGRATOR_PASSWORD) {
    throw new Error('DB_NAME, DB_MIGRATOR_USER and DB_MIGRATOR_PASSWORD must be set in .env.');
  }

  const pgDump = findPgDump();
  const outDir = path.join(backupRoot(), 'db');
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `${DB_NAME}-${timestamp()}.dump`);

  const args = [
    '--host',
    DB_HOST || '127.0.0.1',
    '--port',
    DB_PORT || '5432',
    '--username',
    DB_MIGRATOR_USER,
    '--dbname',
    DB_NAME,
    '--format',
    'custom',
    '--no-password',
    '--file',
    outFile,
  ];
  const result = spawnSync(pgDump, args, {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, PGPASSWORD: DB_MIGRATOR_PASSWORD },
  });
  if (result.error) throw new Error(`Could not run pg_dump: ${result.error.message}`);
  if (result.status !== 0) {
    if (fs.existsSync(outFile)) fs.rmSync(outFile);
    throw new Error(`pg_dump stopped with exit code ${result.status}.`);
  }

  console.log(`Database backup saved: ${outFile} (${formatBytes(fs.statSync(outFile).size)})`);
  console.log(`Made with: ${pgDump}`);
} catch (err) {
  console.error(`Database backup failed: ${err.message}`);
  process.exit(1);
}
