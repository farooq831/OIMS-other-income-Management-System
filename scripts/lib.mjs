// Small helpers shared by the maintenance scripts (backup, db:backup, db:setup).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const envPath = path.join(projectRoot, '.env');

export function loadEnv({ required = false } = {}) {
  if (!fs.existsSync(envPath)) {
    if (required) {
      throw new Error('The .env file is missing. Run "npm run db:setup" first, or restore your private copy of .env.');
    }
    return;
  }
  process.loadEnvFile(envPath);
}

// Backups must live outside the project so a restore never overwrites them.
export function backupRoot() {
  const configured = process.env.BACKUP_DIR?.trim();
  const dir = configured
    ? path.resolve(projectRoot, configured)
    : path.join(path.dirname(projectRoot), `${path.basename(projectRoot)}_backups`);
  const rel = path.relative(projectRoot, dir);
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
    throw new Error(`BACKUP_DIR (${dir}) is inside the project folder. Choose a folder outside it.`);
  }
  return dir;
}

export function timestamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
