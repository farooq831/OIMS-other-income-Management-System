// npm run seed — one-time creation of the two campuses, one campus admin per campus and the
// accountant, in the REAL database. Everyone must choose a new password at first sign-in.
//
// Details come from environment variables when set, otherwise you are asked:
//   SEED_ZITM_NAME, SEED_UIHS_NAME                     campus names printed on receipts
//   SEED_ZITM_ADMIN_USERNAME / _NAME / _PASSWORD       campus admin of ZITM
//   SEED_UIHS_ADMIN_USERNAME / _NAME / _PASSWORD       campus admin of UIHS
//   SEED_ACCOUNTANT_USERNAME / _NAME / _PASSWORD       the accountant
//   SEED_MASTER_USERNAME / _NAME / _PASSWORD           the master (accounts of admins and accountant only)
// Running it again skips anything that already exists.
import { ROLES, createStaffSchema } from '@skans/shared';
import { config } from '../src/config.js';
import { createDb, migrateLatest } from '../src/db/knex.js';
import { audit } from '../src/services/audit.js';
import { hashPassword } from '../src/services/auth.js';
import { passwordProblem } from '../src/services/passwordPolicy.js';
import { ask, askHidden, fail } from './lib.js';

const interactive = process.stdin.isTTY;
const env = (key) => process.env[key]?.trim() || '';

async function value(key, question, fallback = '') {
  if (env(key)) return env(key);
  if (!interactive) {
    if (fallback) return fallback;
    throw new Error(`Set ${key} or run "npm run seed" in your own terminal.`);
  }
  return ask(question, fallback);
}

async function password(key, label, context) {
  for (;;) {
    let pw = env(key);
    if (!pw) {
      if (!interactive) throw new Error(`Set ${key} or run "npm run seed" in your own terminal.`);
      pw = await askHidden(`Temporary password for ${label} (hidden, min 8 characters): `);
      const again = await askHidden('Type it again: ');
      if (pw !== again) {
        console.log('The two passwords are different. Please try again.');
        continue;
      }
    }
    const problem =
      createStaffSchema.shape.password.safeParse(pw).error?.issues[0]?.message ?? passwordProblem(pw, context);
    if (!problem) return pw;
    if (env(key)) throw new Error(`${key}: ${problem}`);
    console.log(problem);
  }
}

async function account(db, { role, campus, prefix, label }) {
  const where = { role, ...(campus ? { campus_id: campus.id } : {}) };
  const existing = await db('users').where(where).first('username');
  if (existing) {
    console.log(`- ${label}: already exists (${existing.username}), skipped.`);
    return;
  }
  console.log(`\n${label}`);
  for (;;) {
    const username = (await value(`${prefix}_USERNAME`, '  Username: ')).toLowerCase();
    const fullName = await value(`${prefix}_NAME`, '  Full name: ');
    const parsed = createStaffSchema.pick({ username: true, fullName: true }).safeParse({ username, fullName });
    if (!parsed.success) {
      const message = parsed.error.issues[0].message;
      if (env(`${prefix}_USERNAME`)) throw new Error(`${prefix}: ${message}`);
      console.log(`  ${message}`);
      continue;
    }
    if (await db('users').where({ username: parsed.data.username }).first('id')) {
      if (env(`${prefix}_USERNAME`)) throw new Error(`${prefix}_USERNAME: "${username}" is already taken.`);
      console.log('  That username is already taken.');
      continue;
    }
    const pw = await password(`${prefix}_PASSWORD`, label, parsed.data);
    await db.transaction(async (trx) => {
      const [user] = await trx('users')
        .insert({
          username: parsed.data.username,
          full_name: parsed.data.fullName,
          role,
          campus_id: campus?.id ?? null,
          password_hash: await hashPassword(pw),
          must_change_password: true,
        })
        .returning(['id', 'username']);
      // Book Sales is module 1. The master (role "master") works with accounts only, never a module.
      if (role !== 'master') await trx('user_modules').insert({ user_id: user.id, module_key: 'books' });
      await audit(trx, {
        actor: { username: 'seed-script' },
        campusId: campus?.id ?? null,
        action: 'user_seeded',
        entityType: 'user',
        entityId: user.id,
        after: { username: user.username, role },
      });
    });
    console.log(`  Created ${parsed.data.username}. They must choose a new password when they first sign in.`);
    return;
  }
}

const db = createDb({ role: 'migrator' });
try {
  if (config.demo) throw new Error('Use "npm run seed:demo" for practice data.');
  console.log(`Setting up first accounts in database ${config.db.database}.`);
  await migrateLatest();

  const campuses = {};
  for (const code of ['ZITM', 'UIHS']) {
    let campus = await db('campuses').where({ code }).first();
    if (!campus) {
      const name = await value(
        `SEED_${code}_NAME`,
        `Name of campus ${code} as printed on receipts [${code} Campus]: `,
        `${code} Campus`,
      );
      [campus] = await db('campuses').insert({ code, name }).returning('*');
      await audit(db, {
        actor: { username: 'seed-script' },
        campusId: campus.id,
        action: 'campus_seeded',
        entityType: 'campus',
        entityId: campus.id,
        after: { code, name },
      });
      console.log(`- Campus ${code} created ("${name}").`);
    } else {
      console.log(`- Campus ${code}: already exists, skipped.`);
    }
    campuses[code] = campus;
  }

  await account(db, {
    role: ROLES.CAMPUS_ADMIN,
    campus: campuses.ZITM,
    prefix: 'SEED_ZITM_ADMIN',
    label: 'Campus admin for ZITM',
  });
  await account(db, {
    role: ROLES.CAMPUS_ADMIN,
    campus: campuses.UIHS,
    prefix: 'SEED_UIHS_ADMIN',
    label: 'Campus admin for UIHS',
  });
  await account(db, { role: ROLES.ACCOUNTANT, campus: null, prefix: 'SEED_ACCOUNTANT', label: 'Accountant' });
  await account(db, {
    role: ROLES.MASTER,
    campus: null,
    prefix: 'SEED_MASTER',
    label: 'Master (manages the admin and accountant accounts)',
  });
  console.log('\nDone.');
} catch (err) {
  fail(err);
} finally {
  await db.destroy();
}
