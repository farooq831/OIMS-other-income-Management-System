import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, login, makeContext, newOrder } from './helpers.js';

const { app, db } = makeContext();
let master, admin, staff, accountant;
beforeAll(async () => {
  master = await login(app, 'master', PASSWORD);
  admin = await login(app, 'zitm_admin', PASSWORD);
  staff = await login(app, 'zitm_staff', PASSWORD);
  accountant = await login(app, 'accountant', PASSWORD);
});
afterAll(() => db.destroy());

const tag = () => Math.random().toString(36).slice(2, 8);
const letters = () =>
  Array.from({ length: 6 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
const TEMP = 'Temporary-pass-2026';
const DETAILS = { address: 'Test Road, Rawalpindi', phones: ['0300-1234567'] };
const zitmId = async () => (await db('campuses').where({ code: 'ZITM' }).first('id')).id;

// The master makes the account; we then clear "must change password" so the test can use it at once.
async function newAccount(role, extra = {}) {
  const username = `mod.${role}.${tag()}`;
  const res = await master.post('/api/accounts', {
    role,
    username,
    fullName: 'Module Test',
    password: TEMP,
    ...(role === 'campus_admin' ? { campusId: await zitmId() } : {}),
    ...extra,
  });
  expect(res.status).toBe(201);
  await db('users').where({ id: res.body.user.id }).update({ must_change_password: false });
  return { id: res.body.user.id, username };
}

describe('modules: who works in Book Sales', () => {
  it('tells each person their modules; the master has none', async () => {
    expect((await staff.get('/api/auth/me')).body.user.modules).toEqual(['books']);
    expect((await admin.get('/api/auth/me')).body.user.modules).toEqual(['books']);
    expect((await accountant.get('/api/auth/me')).body.user.modules).toEqual([
      'books',
      'acca',
      'cbe',
      'short',
      'canteen',
      'scrap',
    ]);
    expect((await master.get('/api/auth/me')).body.user.modules).toEqual([]);
  });

  it('shuts out a person without the module, and lets them in the moment it is given', async () => {
    const acc = await newAccount('accountant', { modules: [] });
    const person = await login(app, acc.username, TEMP);
    expect((await person.get('/api/auth/me')).body.user.modules).toEqual([]);
    for (const path of ['/api/orders', '/api/deposits/days', '/api/reports/overview', '/api/settings/rates']) {
      expect((await person.get(path)).status, path).toBe(403);
    }

    const given = await master.put(`/api/accounts/${acc.id}/modules`, { modules: ['books'] });
    expect(given.status).toBe(200);
    expect(given.body.user.modules).toEqual(['books']);
    expect((await person.get('/api/orders')).status).toBe(200);

    expect((await master.put(`/api/accounts/${acc.id}/modules`, { modules: [] })).status).toBe(200);
    expect((await person.get('/api/orders')).status).toBe(403);
    const logged = await db('audit_log')
      .where({ action: 'account_modules_changed', entity_id: String(acc.id) })
      .orderBy('id');
    expect(logged.length).toBe(2);
    expect(logged[0].details).toMatchObject({ added: ['books'] });
  });

  it('refuses modules that are not available yet or do not exist', async () => {
    const acc = await newAccount('accountant');
    // Every module is built now, so a module is switched off for a moment to test the rule.
    await db('modules').where({ key: 'scrap' }).update({ available: false });
    try {
      expect((await master.put(`/api/accounts/${acc.id}/modules`, { modules: ['scrap'] })).status).toBe(400);
      expect(
        (
          await master.post('/api/accounts', {
            role: 'accountant',
            username: `x.${tag()}`,
            fullName: 'X Y',
            password: TEMP,
            modules: ['scrap'],
          })
        ).status,
      ).toBe(400);
    } finally {
      await db('modules').where({ key: 'scrap' }).update({ available: true });
    }
    expect((await master.put(`/api/accounts/${acc.id}/modules`, { modules: ['nonsense'] })).status).toBe(400);
  });

  it('only the master can give modules to admins and accountants, and never to staff or masters', async () => {
    const acc = await newAccount('accountant');
    for (const who of [admin, staff, accountant]) {
      expect((await who.put(`/api/accounts/${acc.id}/modules`, { modules: ['books'] })).status).toBe(403);
    }
    const staffRow = await db('users').where({ username: 'zitm_staff2' }).first('id');
    const masterRow = await db('users').where({ username: 'master' }).first('id');
    for (const id of [staffRow.id, masterRow.id]) {
      expect((await master.put(`/api/accounts/${id}/modules`, { modules: ['books'] })).status).toBe(404);
    }
  });

  it('lists the modules on the accounts screen, and warns when a module has no accountant', async () => {
    const before = (await master.get('/api/accounts')).body;
    expect(before.modules.map((m) => m.key)).toEqual(['books', 'acca', 'cbe', 'short', 'canteen', 'scrap']);
    expect(before.modules.find((m) => m.key === 'books').available).toBe(true);
    expect(before.modules.every((m) => m.available)).toBe(true); // all six modules are built
    expect(before.items.find((u) => u.username === 'accountant').modules).toEqual([
      'acca',
      'books',
      'canteen',
      'cbe',
      'scrap',
      'short',
    ]);
    expect(before.modulesWithoutAccountant).toEqual([]);

    // Take a module from the accountant: it shows in the warning (and goes again when it is given back).
    const accountantRow = await db('users').where({ username: 'accountant' }).first('id');
    await db('user_modules').where({ user_id: accountantRow.id, module_key: 'scrap' }).del();
    try {
      const warned = (await master.get('/api/accounts')).body.modulesWithoutAccountant;
      expect(warned.map((m) => m.key)).toContain('scrap');
      expect(warned.map((m) => m.key)).not.toContain('books');
    } finally {
      await db('user_modules').insert({ user_id: accountantRow.id, module_key: 'scrap' });
    }
    expect((await master.get('/api/accounts')).body.modulesWithoutAccountant.map((m) => m.key)).not.toContain('scrap');
  });
});

describe('modules: a campus admin gives staff their own modules', () => {
  it("new staff get the admin's modules; the list shows them", async () => {
    const name = `mod.staff.${tag()}`;
    const made = await admin.post('/api/users', { username: name, fullName: 'Module Staff', password: TEMP });
    expect(made.status).toBe(201);
    expect(made.body.user.modules).toEqual(['books']);
    const list = (await admin.get('/api/users')).body;
    expect(list.modules.map((m) => m.key)).toEqual(['books']);
    expect(list.items.find((u) => u.username === name).modules).toEqual(['books']);
  });

  it('can take a module away from a staff member and give it back', async () => {
    const made = (
      await admin.post('/api/users', { username: `mod.staff.${tag()}`, fullName: 'Module Staff', password: TEMP })
    ).body.user;
    await db('users').where({ id: made.id }).update({ must_change_password: false });
    const person = await login(app, made.username, TEMP);
    expect((await person.get('/api/orders')).status).toBe(200);

    expect((await admin.put(`/api/users/${made.id}/modules`, { modules: [] })).body.user.modules).toEqual([]);
    expect((await person.get('/api/orders')).status).toBe(403);
    expect((await admin.put(`/api/users/${made.id}/modules`, { modules: ['books'] })).body.user.modules).toEqual([
      'books',
    ]);
    expect((await person.get('/api/orders')).status).toBe(200);
    expect((await db('audit_log').where({ action: 'staff_modules_changed', entity_id: String(made.id) })).length).toBe(
      2,
    );
  });

  it("cannot give a module the admin does not have, and cannot touch another campus's staff", async () => {
    const mine = await db('users').where({ username: 'zitm_staff2' }).first('id');
    expect((await admin.put(`/api/users/${mine.id}/modules`, { modules: ['scrap'] })).status).toBe(400);
    expect((await admin.put(`/api/users/${mine.id}/modules`, { modules: ['nonsense'] })).status).toBe(400);
    const other = await db('users').where({ username: 'uihs_staff' }).first('id');
    expect((await admin.put(`/api/users/${other.id}/modules`, { modules: ['books'] })).status).toBe(404);
    for (const who of [staff, accountant, master]) {
      expect((await who.put(`/api/users/${mine.id}/modules`, { modules: ['books'] })).status).toBe(403);
    }
  });

  it('staff lose a module when the master takes it from the last admin of their campus', async () => {
    const code = letters();
    const campus = await master.post('/api/master/campuses', { code, name: 'Prune Test Campus', ...DETAILS });
    expect(campus.status).toBe(201);
    const adminAcc = await master.post('/api/accounts', {
      role: 'campus_admin',
      campusId: campus.body.campus.id,
      username: `prune.${tag()}`,
      fullName: 'Prune Admin',
      password: TEMP,
      modules: ['books'],
    });
    await db('users').where({ id: adminAcc.body.user.id }).update({ must_change_password: false });
    const boss = await login(app, adminAcc.body.user.username, TEMP);
    const staffMade = (
      await boss.post('/api/users', { username: `prune.s.${tag()}`, fullName: 'Prune Staff', password: TEMP })
    ).body.user;
    expect(staffMade.modules).toEqual(['books']);

    const res = await master.put(`/api/accounts/${adminAcc.body.user.id}/modules`, { modules: [] });
    expect(res.status).toBe(200);
    expect(res.body.staffAccessRemoved).toBe(1);
    expect(await db('user_modules').where({ user_id: staffMade.id })).toEqual([]);
  });
});

describe('master: campuses', () => {
  it('adds a campus, refuses a repeated or badly written code, and renames it', async () => {
    const code = letters();
    const made = await master.post('/api/master/campuses', {
      code: code.toLowerCase(),
      name: '  New Test Campus ',
      ...DETAILS,
    });
    expect(made.status).toBe(201);
    expect(made.body.campus).toMatchObject({ code, name: 'New Test Campus', admins: 0, staff: 0 });

    expect((await master.post('/api/master/campuses', { code, name: 'Again', ...DETAILS })).status).toBe(409);
    for (const bad of ['ABCDEFGHIJK', 'A B', 'A-B', 'AB!']) {
      expect((await master.post('/api/master/campuses', { code: bad, name: 'Bad', ...DETAILS })).status, bad).toBe(400);
    }
    expect((await master.post('/api/master/campuses', { code: letters(), name: '', ...DETAILS })).status).toBe(400);

    const renamed = await master.patch(`/api/master/campuses/${made.body.campus.id}`, {
      name: 'Renamed Campus',
      address: 'New Road 5, Rawalpindi',
      phones: ['051-1111111', '0300-7654321'],
    });
    expect(renamed.body.campus).toMatchObject({
      code,
      name: 'Renamed Campus',
      address: 'New Road 5, Rawalpindi',
      phones: ['051-1111111', '0300-7654321'],
    });
    expect((await master.patch('/api/master/campuses/999999', { name: 'X Y', ...DETAILS })).status).toBe(404);
    const list = (await master.get('/api/master/campuses')).body.items;
    expect(list.map((c) => c.code)).toEqual(expect.arrayContaining(['ZITM', 'UIHS', code]));
    expect(
      (await db('audit_log').where({ action: 'campus_created', entity_id: String(made.body.campus.id) })).length,
    ).toBe(1);
  });

  it('needs an address and at least one phone number (up to three)', async () => {
    const base = { code: letters(), name: 'Details Campus' };
    expect((await master.post('/api/master/campuses', base)).status).toBe(400);
    expect((await master.post('/api/master/campuses', { ...base, address: 'Road 1, City', phones: [] })).status).toBe(
      400,
    );
    expect(
      (await master.post('/api/master/campuses', { ...base, address: 'Road 1, City', phones: ['abc'] })).status,
    ).toBe(400);
    const four = ['0300-1111111', '0300-2222222', '0300-3333333', '0300-4444444'];
    expect((await master.post('/api/master/campuses', { ...base, address: 'Road 1, City', phones: four })).status).toBe(
      400,
    );
    const ok = await master.post('/api/master/campuses', {
      ...base,
      address: 'Road 1, City',
      phones: four.slice(0, 3),
    });
    expect(ok.status).toBe(201);
    expect(ok.body.campus.phones).toHaveLength(3);
  });
  it('accepts a campus code made of numbers, and its order numbers can be searched', async () => {
    const code = String(100000 + Math.floor(Math.random() * 899999));
    const campus = await master.post('/api/master/campuses', { code, name: 'Numbered Campus', ...DETAILS });
    expect(campus.status).toBe(201);
    expect(campus.body.campus.code).toBe(code);
    const adminAcc = await master.post('/api/accounts', {
      role: 'campus_admin',
      campusId: campus.body.campus.id,
      username: `num.${tag()}`,
      fullName: 'Numbered Admin',
      password: TEMP,
      modules: ['books'],
    });
    await db('users').where({ id: adminAcc.body.user.id }).update({ must_change_password: false });
    const boss = await login(app, adminAcc.body.user.username, TEMP);
    const made = (
      await boss.post('/api/users', { username: `num.s.${tag()}`, fullName: 'Numbered Staff', password: TEMP })
    ).body.user;
    await db('users').where({ id: made.id }).update({ must_change_password: false });
    const counter = await login(app, made.username, TEMP);
    const order = await counter.post('/api/orders', newOrder());
    expect(order.status).toBe(201);
    expect(order.body.order.orderNumber).toBe(`${code}-000001`);
    for (const q of [`${code}-000001`, `${code}-1`]) {
      const found = await counter.get(`/api/orders?q=${q}`);
      expect(
        found.body.items.map((o) => o.orderNumber),
        q,
      ).toEqual([`${code}-000001`]);
    }
  });

  it('is for the master only', async () => {
    for (const who of [admin, staff, accountant]) {
      expect((await who.get('/api/master/campuses')).status).toBe(403);
      expect(
        (await who.post('/api/master/campuses', { code: letters(), name: 'Sneaky Campus', ...DETAILS })).status,
      ).toBe(403);
    }
  });
});
