// Runs once before the server tests: rebuilds the "test" schema of the TEST database and adds
// two campuses with one account per role (plus a user who must still change their password).
import fs from 'node:fs';
import path from 'node:path';

export const PASSWORD = 'Test-password-2026';

export async function setup() {
  Object.assign(process.env, { NODE_ENV: 'test', DB_SCHEMA: 'test', BCRYPT_ROUNDS: '4' });
  const { createDb, dropSchema, migrateLatest } = await import('../src/db/knex.js');
  const { hashPassword } = await import('../src/services/auth.js');

  await dropSchema('test');
  await migrateLatest('test');
  // The test database is rebuilt every run, so its uploaded files (bills, pictures) from earlier runs are old news.
  const { config } = await import('../src/config.js');
  if (path.basename(config.uploadDir) === 'test') fs.rmSync(config.uploadDir, { recursive: true, force: true });
  const db = createDb({ role: 'migrator', schema: 'test' });
  try {
    const [zitm] = await db('campuses')
      .insert({
        code: 'ZITM',
        name: 'ZITM Test Campus',
        address: 'ZITM Test Road, Rawalpindi',
        phones: ['0300-1111111', '051-2222222'],
      })
      .returning('*');
    const [uihs] = await db('campuses')
      .insert({
        code: 'UIHS',
        name: 'UIHS Test Campus',
        address: 'UIHS Test Road, Rawalpindi',
        phones: ['0300-3333333'],
      })
      .returning('*');
    const hash = await hashPassword(PASSWORD);
    const user = (username, role, campus, extra = {}) => ({
      username,
      full_name: username.replace(/[._]/g, ' '),
      role,
      campus_id: campus?.id ?? null,
      password_hash: hash,
      must_change_password: false,
      ...extra,
    });
    // Each campus admin heads their own team; staff belong to the admin of their campus here.
    const admins = await db('users')
      .insert([user('zitm_admin', 'campus_admin', zitm), user('uihs_admin', 'campus_admin', uihs)])
      .returning(['id', 'role']);
    const [zitmTeam, uihsTeam] = admins.map((a) => a.id);
    const created = [
      ...admins,
      ...(await db('users')
        .insert([
          user('zitm_staff', 'staff', zitm, { team_id: zitmTeam }),
          user('zitm_staff2', 'staff', zitm, { team_id: zitmTeam }),
          user('uihs_staff', 'staff', uihs, { team_id: uihsTeam }),
          user('accountant', 'accountant', null),
          user('master', 'master', null),
          user('owner', 'owner', null),
          user('zitm_newbie', 'staff', zitm, { must_change_password: true, team_id: zitmTeam }),
        ])
        .returning(['id', 'role'])),
    ];
    // Everyone except the master works in Book Sales (module 1).
    await db('user_modules').insert(
      created.filter((u) => u.role !== 'master' && u.role !== 'owner').map((u) => ({ user_id: u.id, module_key: 'books' })),
    );
    // The accountant also handles Short Courses, ACCA Notes, CBE Unfreeze Paper, Canteen and Scrap Sale (modules 2 to 6), so no module is left without an accountant.
    const accountantRow = created.find((u) => u.role === 'accountant');
    await db('user_modules').insert(
      ['short', 'acca', 'cbe', 'canteen', 'scrap'].map((k) => ({ user_id: accountantRow.id, module_key: k })),
    );
    await db('course_codes').insert([
      { code: 'CS101', source: 'test' },
      { code: 'CS201', source: 'test' },
    ]);
  } finally {
    await db.destroy();
  }
}
