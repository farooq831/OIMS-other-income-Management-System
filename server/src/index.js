import fs from 'node:fs';
import { createApp } from './app.js';
import { config } from './config.js';
import { createDb, migrationsDir } from './db/knex.js';
import { logger } from './logger.js';

const db = createDb({ role: 'app' });

async function checkDatabase() {
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.mjs'));
  let applied;
  try {
    applied = await db('knex_migrations').pluck('name');
  } catch (err) {
    if (err.code === '42P01') applied = [];
    else throw err;
  }
  const pending = files.filter((f) => !applied.includes(f));
  if (pending.length) {
    throw new Error(
      config.demo
        ? 'The practice data is not set up yet. Run "npm run seed:demo" first.'
        : `The database needs updating (${pending.length} step(s)). Run "npm run migrate" first.`,
    );
  }
}

try {
  await checkDatabase();
} catch (err) {
  logger.fatal(err.code === '28P01' ? 'Cannot sign in to the database: check DB_APP_PASSWORD in .env.' : err.message);
  await db.destroy();
  process.exit(1);
}

const server = createApp({ db }).listen(config.port, config.host, () => {
  logger.info(
    `SKANS API listening on http://${config.host}:${config.port} (database ${config.db.database}, schema ${config.db.schema}${config.demo ? ', PRACTICE DATA' : ''})`,
  );
});
server.on('error', (err) => {
  logger.fatal(
    err.code === 'EADDRINUSE' ? `Port ${config.port} is already in use. Set another PORT in .env.` : err.message,
  );
  process.exit(1);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => db.destroy().finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
