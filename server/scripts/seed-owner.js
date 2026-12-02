// npm run seed:owner — one-time creation of the Owner account (sees and manages accounts only).
// Details come from SEED_OWNER_USERNAME / SEED_OWNER_NAME / SEED_OWNER_PASSWORD, otherwise you are asked.
// The owner must choose a new password at the first sign-in. Running it again skips an existing owner.
import { ROLES, createStaffSchema } from '@skans/shared';
import { config } from '../src/config.js';
import { createDb, migrateLatest } from '../src/db/knex.js';
import { audit } from '../src/services/audit.js';
import { hashPassword } from '../src/services/auth.js';
import { passwordProblem } from '../src/services/passwordPolicy.js';
import { ask, askHidden, fail } from './lib.js';

const env = (k) => process.env[k]?.trim() || '';
const interactive = process.stdin.isTTY;

const db = createDb({ role: 'migrator' });
try {
  if (config.demo) throw new Error('Run this against the real database, not demo mode.');
  await migrateLatest();
  const existing = await db('users').where({ role: ROLES.OWNER }).first('username');
  if (existing) {
    console.log(`An owner account already exists (${existing.username}). Nothing changed.`);
  } else {
    const username = (env('SEED_OWNER_USERNAME') || (interactive ? await ask('Username: ') : '')).toLowerCase();
    const fullName = env('SEED_OWNER_NAME') || (interactive ? await ask('Full name: ') : '');
    const parsed = createStaffSchema.pick({ username: true, fullName: true }).safeParse({ username, fullName });
    if (!parsed.success) throw new Error(parsed.error.issues[0].message);
    if (await db('users').where({ username: parsed.data.username }).first('id')) {
      throw new Error(`The username "${username}" is already taken.`);
    }
    const pw = env('SEED_OWNER_PASSWORD') || (interactive ? await askHidden('Temporary password (hidden): ') : '');
    const problem =
      createStaffSchema.shape.password.safeParse(pw).error?.issues[0]?.message ?? passwordProblem(pw, parsed.data);
    if (problem) throw new Error(problem);
    await db.transaction(async (trx) => {
      const [user] = await trx('users')
        .insert({
          username: parsed.data.username,
          full_name: parsed.data.fullName,
          role: ROLES.OWNER,
          campus_id: null,
          password_hash: await hashPassword(pw),
          must_change_password: true,
        })
        .returning(['id', 'username']);
      await audit(trx, {
        actor: { username: 'seed-script' },
        action: 'user_seeded',
        entityType: 'user',
        entityId: user.id,
        after: { username: user.username, role: ROLES.OWNER },
      });
    });
    console.log(`Created the owner "${parsed.data.username}". They must choose a new password at first sign-in.`);
  }
} catch (err) {
  fail(err);
} finally {
  await db.destroy();
}
