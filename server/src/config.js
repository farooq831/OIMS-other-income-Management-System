import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// Values already in the environment win over .env (tests and npm scripts rely on this).
const envFile = path.join(projectRoot, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const schemaName = z.string().regex(/^[a-z_][a-z0-9_]{0,40}$/, 'DB_SCHEMA must be a simple lowercase name');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4200),
  DB_HOST: z.string().default('127.0.0.1'),
  DB_PORT: z.coerce.number().int().default(5432),
  DB_NAME: z.string().min(1),
  DB_TEST_NAME: z.string().min(1),
  DB_SCHEMA: schemaName.optional(),
  DB_APP_USER: z.string().min(1),
  DB_APP_PASSWORD: z.string().min(16),
  DB_MIGRATOR_USER: z.string().min(1),
  DB_MIGRATOR_PASSWORD: z.string().min(16),
  JWT_SECRET: z.string().min(32),
  CSRF_SECRET: z.string().min(32),
  SESSION_ABSOLUTE_HOURS: z.coerce.number().positive().max(24).default(10),
  SESSION_IDLE_MINUTES: z.coerce
    .number()
    .positive()
    .max(24 * 60)
    .default(120),
  IP_ALLOWLIST: z.string().default(''),
  TRUST_PROXY: z.string().default('loopback'),
  UPLOAD_DIR: z.string().default('./data/uploads'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  LOGIN_MAX_FAILURES: z.coerce.number().int().min(1).default(5),
  LOGIN_LOCK_MINUTES: z.coerce.number().positive().default(15),
  LOGIN_IP_MAX_FAILURES: z.coerce.number().int().min(1).default(30),
});

function load() {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Configuration problem in .env:\n${problems}\nCompare your .env with .env.example.`);
  }
  const env = parsed.data;
  const demo = process.argv.includes('--demo') || process.env.SKANS_DEMO === '1';
  const isTest = env.NODE_ENV === 'test';

  if (demo && env.NODE_ENV === 'production') throw new Error('Demo mode cannot run in production.');
  if (env.HOST === '0.0.0.0' || env.HOST === '::') {
    throw new Error('HOST must be a specific address such as 127.0.0.1, not every network card.');
  }

  // Practice data and tests never use the real database: they live in schemas of the test database.
  const useTestDb = demo || isTest;
  const database = useTestDb ? env.DB_TEST_NAME : env.DB_NAME;
  const schema = env.DB_SCHEMA ?? (demo ? 'demo' : isTest ? 'test' : 'public');
  if (useTestDb && database === env.DB_NAME) throw new Error('DB_TEST_NAME must differ from DB_NAME.');
  if (!useTestDb && schema !== 'public') throw new Error('The real database only uses the public schema.');

  return Object.freeze({
    env: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    isTest,
    demo,
    logLevel: isTest ? 'silent' : env.LOG_LEVEL,
    host: env.HOST,
    port: env.PORT,
    db: {
      host: env.DB_HOST,
      port: env.DB_PORT,
      database,
      schema,
      app: { user: env.DB_APP_USER, password: env.DB_APP_PASSWORD },
      migrator: { user: env.DB_MIGRATOR_USER, password: env.DB_MIGRATOR_PASSWORD },
    },
    jwtSecret: env.JWT_SECRET,
    csrfSecret: env.CSRF_SECRET,
    session: {
      absoluteMs: env.SESSION_ABSOLUTE_HOURS * 3600_000,
      idleMs: env.SESSION_IDLE_MINUTES * 60_000,
    },
    ipAllowlist: env.IP_ALLOWLIST.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    trustProxy: env.TRUST_PROXY,
    // Real uploads in "live"; practice and test data each keep their own folder.
    uploadDir: path.resolve(projectRoot, env.UPLOAD_DIR, useTestDb ? schema : 'live'),
    clientDist: path.join(projectRoot, 'client', 'dist'),
    bcryptRounds: env.BCRYPT_ROUNDS,
    login: {
      maxFailures: env.LOGIN_MAX_FAILURES,
      lockMs: env.LOGIN_LOCK_MINUTES * 60_000,
      ipMaxFailures: env.LOGIN_IP_MAX_FAILURES,
    },
  });
}

export const config = load();
