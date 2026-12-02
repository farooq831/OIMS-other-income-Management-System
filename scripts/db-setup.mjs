// npm run db:setup — one-time creation of the SKANS database roles and databases.
//
// Run it yourself in your own terminal. It asks for the PostgreSQL admin (postgres) password with
// hidden input. That password is only used for this one connection: it is never printed, logged,
// saved or written to .env.
//
// What it does:
//   1. Read-only checks. Aborts without changing anything if .env already exists or if any of the
//      roles skans_migrator / skans_app or databases skans_booking / skans_booking_test exist.
//   2. Shows the exact SQL (passwords masked) and asks you to type YES.
//   3. Writes .env (random passwords and secrets) with restricted file permissions.
//   4. Creates the two roles and two databases, then connects ONLY to the two new databases to
//      lock down their public schema.
// It never alters or drops anything that already exists.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { projectRoot, envPath } from './lib.mjs';

const MIGRATOR = 'skans_migrator';
const APP = 'skans_app';
const DATABASES = ['skans_booking', 'skans_booking_test'];
const ROLE_OPTIONS = 'LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS';

// ---------- terminal input ----------

async function ask(question, fallback = '') {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(question)).trim();
    return answer || fallback;
  } finally {
    rl.close();
  }
}

function askHidden(question) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.resume();
    let value = '';
    const finish = (err) => {
      stdin.removeListener('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\n');
      if (err) reject(err);
      else resolve(value);
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return finish();
        if (ch === '\u0003') return finish(new Error('Cancelled. Nothing was changed.'));
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else if (ch >= ' ') value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

// ---------- secrets ----------

const randomSecret = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

// PostgreSQL accepts a pre-computed SCRAM-SHA-256 verifier in CREATE ROLE ... PASSWORD.
// Sending the verifier means the plain password never reaches the server, so it cannot end up
// in PostgreSQL's statement logs.
function scramVerifier(password, iterations = 4096) {
  const salt = crypto.randomBytes(16);
  const salted = crypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  const hmac = (key, text) => crypto.createHmac('sha256', key).update(text).digest();
  const storedKey = crypto.createHash('sha256').update(hmac(salted, 'Client Key')).digest();
  const serverKey = hmac(salted, 'Server Key');
  return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`;
}

// ---------- SQL plan ----------

function buildPlan(verifiers) {
  const pw = (role) => (verifiers ? `'${verifiers[role]}'` : "'<SCRAM-SHA-256 hash of a random password>'");
  const adminSteps = [
    `CREATE ROLE ${MIGRATOR} WITH ${ROLE_OPTIONS} CONNECTION LIMIT 10 PASSWORD ${pw(MIGRATOR)};`,
    `CREATE ROLE ${APP} WITH ${ROLE_OPTIONS} CONNECTION LIMIT 40 PASSWORD ${pw(APP)};`,
  ];
  for (const db of DATABASES) {
    adminSteps.push(
      `CREATE DATABASE ${db} WITH OWNER ${MIGRATOR} ENCODING 'UTF8' TEMPLATE template0;`,
      `REVOKE ALL ON DATABASE ${db} FROM PUBLIC;`,
      `GRANT CONNECT ON DATABASE ${db} TO ${APP};`,
    );
  }
  const perDatabaseSteps = [
    'REVOKE ALL ON SCHEMA public FROM PUBLIC;',
    `GRANT USAGE ON SCHEMA public TO ${APP};`,
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${MIGRATOR} IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${APP};`,
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${MIGRATOR} IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${APP};`,
  ];
  return { adminSteps, perDatabaseSteps };
}

function printPlan(adminDb) {
  const { adminSteps, perDatabaseSteps } = buildPlan(null);
  console.log('\nThis is the exact SQL that will run (passwords are hidden):\n');
  console.log(`-- connected to the "${adminDb}" maintenance database`);
  for (const s of adminSteps) console.log(s);
  for (const db of DATABASES) {
    console.log(`\n-- connected to the new database "${db}"`);
    for (const s of perDatabaseSteps) console.log(s);
  }
  console.log(
    `\n-- Later, the app's own migrations remove UPDATE and DELETE on audit_log from ${APP}` +
      '\n-- and add a trigger that blocks any change to audit_log rows.\n',
  );
}

// ---------- .env ----------

function writeEnv(secrets) {
  const templatePath = path.join(projectRoot, '.env.example');
  const lines = fs.readFileSync(templatePath, 'utf8').split(/\r?\n/);
  const filled = lines.map((line) => {
    const m = /^([A-Z0-9_]+)=<generated>$/.exec(line);
    if (!m) return line;
    if (!(m[1] in secrets)) throw new Error(`.env.example asks for an unknown secret: ${m[1]}`);
    return `${m[1]}=${secrets[m[1]]}`;
  });
  fs.writeFileSync(envPath, filled.join('\n'), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  restrictPermissions(envPath);
}

function restrictPermissions(file) {
  if (process.platform !== 'win32') {
    fs.chmodSync(file, 0o600);
    return;
  }
  // Remove inherited permissions; allow only the current user, SYSTEM and Administrators.
  const user = process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}` : process.env.USERNAME;
  try {
    execFileSync(
      'icacls',
      [file, '/inheritance:r', '/grant:r', `${user}:F`, '/grant:r', '*S-1-5-18:F', '/grant:r', '*S-1-5-32-544:F'],
      { stdio: 'ignore' },
    );
  } catch {
    console.warn('Warning: could not restrict permissions on .env. Please check who can read it.');
  }
}

// ---------- main ----------

async function connect(config, database) {
  const client = new pg.Client({ ...config, database, application_name: 'skans-db-setup' });
  await client.connect();
  return client;
}

async function main() {
  console.log('SKANS Booking — database setup (one time only)\n');

  if (!process.stdin.isTTY) {
    throw new Error('Please run this in your own terminal window (it needs to ask for a hidden password).');
  }
  if (fs.existsSync(envPath)) {
    throw new Error('.env already exists, so setup has probably run before. Nothing was changed.');
  }

  const host = await ask('PostgreSQL host [127.0.0.1]: ', '127.0.0.1');
  const port = Number(await ask('PostgreSQL port [5432]: ', '5432'));
  const adminUser = await ask('PostgreSQL admin user [postgres]: ', 'postgres');
  const adminDb = 'postgres';
  const adminPassword = await askHidden(`Password for ${adminUser} (hidden): `);
  if (!adminPassword) throw new Error('No password entered. Nothing was changed.');
  const adminConfig = { host, port, user: adminUser, password: adminPassword };

  let admin;
  try {
    admin = await connect(adminConfig, adminDb);
  } catch (err) {
    throw new Error(
      `Could not sign in to PostgreSQL (${err.code || 'error'}). Check the user and password. Nothing was changed.`,
      { cause: err },
    );
  }

  try {
    // ---- read-only checks (only our own names are queried) ----
    const {
      rows: [me],
    } = await admin.query(
      'SELECT rolsuper, rolcreaterole, rolcreatedb, current_setting($1) AS version FROM pg_roles WHERE rolname = current_user',
      ['server_version'],
    );
    console.log(`\nConnected to PostgreSQL ${me.version} as ${adminUser}.`);
    if (!me.rolsuper && !(me.rolcreaterole && me.rolcreatedb)) {
      throw new Error(`${adminUser} is not allowed to create roles and databases. Nothing was changed.`);
    }
    const { rows: roles } = await admin.query('SELECT rolname FROM pg_roles WHERE rolname = ANY($1)', [
      [MIGRATOR, APP],
    ]);
    const { rows: dbs } = await admin.query('SELECT datname FROM pg_database WHERE datname = ANY($1)', [DATABASES]);
    const existing = [...roles.map((r) => `role ${r.rolname}`), ...dbs.map((d) => `database ${d.datname}`)];
    if (existing.length) {
      throw new Error(`These already exist: ${existing.join(', ')}. Setup will not touch them. Nothing was changed.`);
    }
    console.log('Checks passed: none of the SKANS roles or databases exist yet.');

    printPlan(adminDb);
    const confirm = await ask('Type YES to run this SQL, or anything else to cancel: ');
    if (confirm !== 'YES') {
      console.log('Cancelled. Nothing was changed.');
      return;
    }

    // ---- secrets first, so a role is never created with a password that was not saved ----
    const secrets = {
      DB_MIGRATOR_PASSWORD: randomSecret(),
      DB_APP_PASSWORD: randomSecret(),
      JWT_SECRET: randomSecret(48),
      CSRF_SECRET: randomSecret(48),
    };
    writeEnv(secrets);
    console.log(`\nSaved new passwords and secrets to ${envPath} (only you, SYSTEM and Administrators can read it).`);

    const { adminSteps, perDatabaseSteps } = buildPlan({
      [MIGRATOR]: scramVerifier(secrets.DB_MIGRATOR_PASSWORD),
      [APP]: scramVerifier(secrets.DB_APP_PASSWORD),
    });
    const done = [];
    try {
      for (const sql of adminSteps) {
        await admin.query(sql);
        done.push(sql.replace(/PASSWORD '.*'/, "PASSWORD '***'"));
      }
      for (const db of DATABASES) {
        const client = await connect(adminConfig, db);
        try {
          for (const sql of perDatabaseSteps) {
            await client.query(sql);
            done.push(`[${db}] ${sql}`);
          }
        } finally {
          await client.end();
        }
      }
    } catch (err) {
      console.error(`\nSetup stopped part-way: ${err.message}`);
      console.error('These steps had already finished:');
      for (const s of done) console.error(`  ${s}`);
      console.error(
        'Nothing that existed before was changed. .env was kept because it holds the passwords of anything created above.',
      );
      process.exitCode = 1;
      return;
    }

    // ---- verify the new roles can sign in with the saved passwords ----
    for (const [user, password] of [
      [MIGRATOR, secrets.DB_MIGRATOR_PASSWORD],
      [APP, secrets.DB_APP_PASSWORD],
    ]) {
      const client = await connect({ host, port, user, password }, DATABASES[0]);
      await client.end();
    }

    console.log(
      '\nDone. Created roles skans_migrator and skans_app, and databases skans_booking and skans_booking_test.',
    );
    console.log('Both new roles signed in successfully with the saved passwords.');
    console.log(
      '\nIMPORTANT: keep a private copy of .env somewhere safe (for example a USB drive or password manager).',
    );
    console.log('The backup script leaves .env out on purpose. Without it, the app cannot reach its database.');
    console.log('The postgres admin password is not needed by SKANS again.');
  } finally {
    await admin.end();
  }
}

main().catch((err) => {
  console.error(`\n${err.message}`);
  process.exitCode = 1;
});
