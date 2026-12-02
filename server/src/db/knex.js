import path from 'node:path';
import { fileURLToPath } from 'node:url';
import knexFactory from 'knex';
import pg from 'pg';
import { config } from '../config.js';

// BIGINT (paisa amounts, counts) comes back from pg as text. Amounts here always fit in a JS
// safe integer, so convert them, and fail loudly if one ever does not.
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new RangeError(`Number too large: ${value}`);
  return n;
});

// DATE columns (e.g. statement months) stay plain "YYYY-MM-DD" text, so the server's time zone
// can never move them to another day.
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

export const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

// role 'app' = the running app (least privilege). role 'migrator' = owner, for migrations and seeds.
export function createDb({ role = 'app', schema = config.db.schema, pool } = {}) {
  const creds = config.db[role];
  return knexFactory({
    client: 'pg',
    connection: {
      host: config.db.host,
      port: config.db.port,
      database: config.db.database,
      user: creds.user,
      password: creds.password,
      application_name: `skans-${role}`,
    },
    searchPath: [schema],
    pool: pool ?? { min: 0, max: role === 'app' ? 10 : 3 },
    migrations: {
      directory: migrationsDir,
      loadExtensions: ['.mjs'],
      schemaName: schema,
      tableName: 'knex_migrations',
    },
  });
}

// Creates the schema (for test/demo schemas) and runs all migrations, as the owner role.
export async function migrateLatest(schema = config.db.schema) {
  const db = createDb({ role: 'migrator', schema });
  try {
    if (schema !== 'public') {
      const app = config.db.app.user;
      await db.raw('CREATE SCHEMA IF NOT EXISTS ??', [schema]);
      await db.raw('GRANT USAGE ON SCHEMA ?? TO ??', [schema, app]);
      await db.raw('ALTER DEFAULT PRIVILEGES IN SCHEMA ?? GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ??', [
        schema,
        app,
      ]);
      await db.raw('ALTER DEFAULT PRIVILEGES IN SCHEMA ?? GRANT USAGE, SELECT ON SEQUENCES TO ??', [schema, app]);
    }
    const [batch, files] = await db.migrate.latest();
    return { batch, files };
  } finally {
    await db.destroy();
  }
}

// Removes a whole practice/test schema. Refuses to touch the real data.
export async function dropSchema(schema) {
  if (schema === 'public') throw new Error('Refusing to drop the public schema.');
  if (config.db.database !== process.env.DB_TEST_NAME)
    throw new Error('Schemas can only be dropped in the test database.');
  const db = createDb({ role: 'migrator', schema });
  try {
    await db.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema]);
  } finally {
    await db.destroy();
  }
}
