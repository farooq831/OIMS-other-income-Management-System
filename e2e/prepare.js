// Rebuilds the "e2e" area of the TEST database before the end-to-end tests start the app.
import fs from 'node:fs/promises';
import { config } from '../server/src/config.js';
import { createDb, dropSchema, migrateLatest } from '../server/src/db/knex.js';
import { hashPassword } from '../server/src/services/auth.js';
import { E2E_PASSWORD, E2E_STUDENT } from './fixtures.js';

if (config.db.schema !== 'e2e' || config.db.database === process.env.DB_NAME) {
  throw new Error('e2e/prepare.js must run against the e2e schema of the test database.');
}

await dropSchema('e2e');
await fs.rm(config.uploadDir, { recursive: true, force: true });
await migrateLatest('e2e');
const db = createDb({ role: 'migrator', schema: 'e2e' });
try {
  const [zitm] = await db('campuses')
    .insert({
      code: 'ZITM',
      name: 'SKANS ZITM Campus',
      address: 'Plot 5, Peshawar Road, Rawalpindi',
      phones: ['0300-1111111', '051-2222222'],
    })
    .returning('*');
  const [uihs] = await db('campuses')
    .insert({
      code: 'UIHS',
      name: 'SKANS UIHS Campus',
      address: 'Main Chakri Road, Rawalpindi',
      phones: ['0300-3333333'],
    })
    .returning('*');
  const hash = await hashPassword(E2E_PASSWORD);
  const user = (username, full_name, role, campus, must = false, team_id = undefined) => ({
    username,
    full_name,
    role,
    campus_id: campus?.id ?? null,
    password_hash: hash,
    must_change_password: must,
    ...(team_id && { team_id }),
  });
  // Each campus admin heads a team; the staff below belong to the admin of their campus.
  const admins = await db('users')
    .insert([
      user('e2e.admin', 'Sana Tariq', 'campus_admin', zitm),
      user('e2e.uihs.admin', 'Usman Raza', 'campus_admin', uihs),
    ])
    .returning('*');
  const zitmTeam = admins[0].id;
  const uihsTeam = admins[1].id;
  const others = await db('users')
    .insert([
      user('e2e.staff', 'Bilal Ahmed', 'staff', zitm, false, zitmTeam),
      user('e2e.uihs', 'Ayesha Noor', 'staff', uihs, false, uihsTeam),
      user('e2e.accountant', 'Kamran Saleem', 'accountant', null),
      user('e2e.master', 'Hassan Raza', 'master', null),
      user('e2e.newbie', 'Nida Khan', 'staff', zitm, true, zitmTeam),
    ])
    .returning('*');
  const created = [...admins, ...others];
  const staff = others[0];
  await db('user_modules').insert(
    created.filter((u) => u.role !== 'master').map((u) => ({ user_id: u.id, module_key: 'books' })),
  );
  // Two more modules are switched on here so the module home page and switcher can be tested.
  await db('modules').whereIn('key', ['acca', 'cbe']).update({ available: true });
  const [multi] = await db('users')
    .insert(user('e2e.multi', 'Maryam Yusuf', 'staff', zitm, false, zitmTeam))
    .returning('*');
  await db('user_modules').insert(['books', 'acca', 'cbe'].map((k) => ({ user_id: multi.id, module_key: k })));
  // Short Courses (module 2): its own admin and staff.
  const [shortAdmin] = await db('users')
    .insert(user('e2e.short.admin', 'Rabia Anwar', 'campus_admin', zitm))
    .returning('*');
  const [shortStaff] = await db('users')
    .insert(user('e2e.short.staff', 'Imran Shah', 'staff', zitm, false, shortAdmin.id))
    .returning('*');
  await db('user_modules').insert([shortAdmin, shortStaff].map((u) => ({ user_id: u.id, module_key: 'short' })));
  // ACCA Notes (module 3): its own admin and staff.
  const [accaAdmin] = await db('users')
    .insert(user('e2e.acca.admin', 'Mehwish Ali', 'campus_admin', zitm))
    .returning('*');
  const [accaStaff] = await db('users')
    .insert(user('e2e.acca.staff', 'Danish Iqbal', 'staff', zitm, false, accaAdmin.id))
    .returning('*');
  await db('user_modules').insert([accaAdmin, accaStaff].map((u) => ({ user_id: u.id, module_key: 'acca' })));
  // CBE Unfreeze Paper (module 4): its own admin and staff.
  const [cbeAdmin] = await db('users')
    .insert(user('e2e.cbe.admin', 'Nadia Hassan', 'campus_admin', zitm))
    .returning('*');
  const [cbeStaff] = await db('users')
    .insert(user('e2e.cbe.staff', 'Omar Farooq', 'staff', zitm, false, cbeAdmin.id))
    .returning('*');
  await db('user_modules').insert([cbeAdmin, cbeStaff].map((u) => ({ user_id: u.id, module_key: 'cbe' })));
  // Canteen (module 5): its own admin and staff.
  const [canteenAdmin] = await db('users')
    .insert(user('e2e.canteen.admin', 'Tariq Mehmood', 'campus_admin', zitm))
    .returning('*');
  const [canteenStaff] = await db('users')
    .insert(user('e2e.canteen.staff', 'Sadia Parveen', 'staff', zitm, false, canteenAdmin.id))
    .returning('*');
  await db('user_modules').insert([canteenAdmin, canteenStaff].map((u) => ({ user_id: u.id, module_key: 'canteen' })));
  // Scrap Sale (module 6): its own admin and staff.
  const [scrapAdmin] = await db('users')
    .insert(user('e2e.scrap.admin', 'Waseem Akhtar', 'campus_admin', zitm))
    .returning('*');
  const [scrapStaff] = await db('users')
    .insert(user('e2e.scrap.staff', 'Rubina Shah', 'staff', zitm, false, scrapAdmin.id))
    .returning('*');
  await db('user_modules').insert([scrapAdmin, scrapStaff].map((u) => ({ user_id: u.id, module_key: 'scrap' })));
  // An accountant for Short Courses only, and an admin who works in both modules.
  const [shortAccountant] = await db('users')
    .insert(user('e2e.short.accountant', 'Zahid Mir', 'accountant', null))
    .returning('*');
  await db('user_modules').insert({ user_id: shortAccountant.id, module_key: 'short' });
  const [bothAdmin] = await db('users')
    .insert(user('e2e.both.admin', 'Farah Naz', 'campus_admin', zitm))
    .returning('*');
  await db('user_modules').insert(['books', 'short'].map((k) => ({ user_id: bothAdmin.id, module_key: k })));
  await db('course_codes').insert(['CS101', 'CS201', 'ENG101', 'MTH101'].map((code) => ({ code, source: 'e2e' })));
  await db('books').insert({ course_code: 'CS201', title: 'Introduction to Programming', created_by: staff.id });
  await db('students').insert({
    vu_id: E2E_STUDENT.vuId,
    name: E2E_STUDENT.name,
    phone: E2E_STUDENT.phone,
    created_by: staff.id,
  });
} finally {
  await db.destroy();
}
