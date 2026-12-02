import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, login, makeContext, anonymous } from './helpers.js';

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
const zitmId = async () => (await db('campuses').where({ code: 'ZITM' }).first('id')).id;
const NEW_PASSWORD = 'Brand-new-pass-4821';

describe('master: accounts of campus admins and the accountant', () => {
  it('lists only admin and accountant accounts, never staff or masters', async () => {
    const res = await master.get('/api/accounts');
    expect(res.status).toBe(200);
    const names = res.body.items.map((u) => u.username);
    expect(names).toEqual(expect.arrayContaining(['zitm_admin', 'uihs_admin', 'accountant']));
    expect(names).not.toContain('zitm_staff');
    expect(names).not.toContain('master');
    expect(res.body.campuses.map((c) => c.code)).toEqual(expect.arrayContaining(['UIHS', 'ZITM']));
  });

  it('adds a campus admin for a campus and an accountant; they must change the password first', async () => {
    const adminName = `new.admin.${tag()}`;
    const made = await master.post('/api/accounts', {
      role: 'campus_admin',
      campusId: await zitmId(),
      username: adminName,
      fullName: 'New Admin',
      password: 'Temporary-pass-2026',
    });
    expect(made.status).toBe(201);
    expect(made.body.user).toMatchObject({ role: 'campus_admin', campusCode: 'ZITM', mustChangePassword: true });
    const acc = await master.post('/api/accounts', {
      role: 'accountant',
      username: `new.acc.${tag()}`,
      fullName: 'New Accountant',
      password: 'Temporary-pass-2026',
    });
    expect(acc.status).toBe(201);
    expect(acc.body.user.campusId).toBeNull();
    // The new admin works only inside their campus and can add staff there.
    const fresh = await anonymous(app);
    const signedIn = await fresh.post('/api/auth/login', { username: adminName, password: 'Temporary-pass-2026' });
    expect(signedIn.status).toBe(200);
    expect(signedIn.body.user.mustChangePassword).toBe(true);
  });

  it('refuses staff, another master, a missing campus, a weak password and a taken username', async () => {
    const base = { username: `x.${tag()}`, fullName: 'X Person', password: 'Temporary-pass-2026' };
    expect((await master.post('/api/accounts', { ...base, role: 'staff', campusId: await zitmId() })).status).toBe(400);
    expect((await master.post('/api/accounts', { ...base, role: 'master' })).status).toBe(400);
    expect((await master.post('/api/accounts', { ...base, role: 'campus_admin' })).status).toBe(400);
    expect((await master.post('/api/accounts', { ...base, role: 'campus_admin', campusId: 999999 })).status).toBe(400);
    expect((await master.post('/api/accounts', { ...base, role: 'accountant', password: 'short' })).status).toBe(400);
    expect((await master.post('/api/accounts', { ...base, role: 'accountant', username: 'accountant' })).status).toBe(
      409,
    );
  });

  it('resets a password, signs the person out, and can turn an account off and on', async () => {
    const name = `tmp.acc.${tag()}`;
    const made = (
      await master.post('/api/accounts', {
        role: 'accountant',
        username: name,
        fullName: 'Second Accountant',
        password: 'Temporary-pass-2026',
      })
    ).body.user;
    const person = await login(app, name, 'Temporary-pass-2026');
    expect((await person.get('/api/auth/me')).status).toBe(200);

    expect((await master.post(`/api/accounts/${made.id}/force-logout`)).body.signedOut).toBeGreaterThan(0);
    expect((await person.get('/api/auth/me')).status).toBe(401);

    expect(
      (
        await master.post(`/api/accounts/${made.id}/reset-password`, {
          newPassword: NEW_PASSWORD,
          note: 'Ali took over from Sara',
        })
      ).status,
    ).toBe(200);
    const handovers = (await master.get(`/api/accounts/${made.id}/history`)).body.handovers;
    expect(handovers).toHaveLength(1);
    expect(handovers[0].note).toBe('Ali took over from Sara');
    const again = await anonymous(app);
    const ok = await again.post('/api/auth/login', { username: name, password: NEW_PASSWORD });
    expect(ok.status).toBe(200);
    expect(ok.body.user.mustChangePassword).toBe(true);

    expect((await master.post(`/api/accounts/${made.id}/deactivate`)).body.user.active).toBe(false);
    const blocked = await (await anonymous(app)).post('/api/auth/login', { username: name, password: NEW_PASSWORD });
    expect(blocked.status).toBe(401);
    expect((await master.post(`/api/accounts/${made.id}/activate`)).body.user.active).toBe(true);
  });

  it('corrects a name and username, refuses a taken username, and never touches staff or masters', async () => {
    const name = `edit.me.${tag()}`;
    const made = (
      await master.post('/api/accounts', {
        role: 'accountant',
        username: name,
        fullName: 'Misspelt Person',
        password: 'Temporary-pass-2026',
      })
    ).body.user;
    const fixed = await master.patch(`/api/accounts/${made.id}`, {
      username: `${name}.ok`,
      fullName: 'Correct Person',
    });
    expect(fixed.status).toBe(200);
    expect(fixed.body.user).toMatchObject({ username: `${name}.ok`, fullName: 'Correct Person', role: 'accountant' });
    expect(
      (await master.patch(`/api/accounts/${made.id}`, { username: 'zitm_admin', fullName: 'Correct Person' })).status,
    ).toBe(409);
    const staffRow = await db('users').where({ username: 'zitm_staff2' }).first('id');
    expect(
      (await master.patch(`/api/accounts/${staffRow.id}`, { username: 'zitm_staff3', fullName: 'X Y' })).status,
    ).toBe(404);
    expect((await admin.patch(`/api/accounts/${made.id}`, { username: 'a.b.c', fullName: 'X Y' })).status).toBe(403);
    expect((await db('audit_log').where({ action: 'account_edited' })).length).toBeGreaterThan(0);
  });
  it('shows the sign-in history, a locked account, and unlocks it at once', async () => {
    const name = `lock.me.${tag()}`;
    const made = (
      await master.post('/api/accounts', {
        role: 'accountant',
        username: name,
        fullName: 'Locked Person',
        password: 'Temporary-pass-2026',
      })
    ).body.user;
    await login(app, name, 'Temporary-pass-2026');
    const anon = await anonymous(app);
    for (let i = 0; i < 5; i++) await anon.post('/api/auth/login', { username: name, password: 'wrong-password-x' });

    const history = (await master.get(`/api/accounts/${made.id}/history`)).body;
    expect(history.wrongTriesSinceLastSignIn).toBe(5);
    expect(history.lastSignInAt).toBeTruthy();
    expect(history.lockedMinutes).toBeGreaterThan(0);
    expect(history.events.map((e) => e.kind)).toEqual(expect.arrayContaining(['signed_in', 'wrong_password']));
    const listed = (await master.get('/api/accounts')).body.items.find((u) => u.id === made.id);
    expect(listed.lockedMinutes).toBeGreaterThan(0);
    // Locked, even with the right password.
    expect((await anon.post('/api/auth/login', { username: name, password: 'Temporary-pass-2026' })).status).toBe(429);

    expect((await master.post(`/api/accounts/${made.id}/unlock`)).body.user.lockedMinutes).toBe(0);
    expect((await anon.post('/api/auth/login', { username: name, password: 'Temporary-pass-2026' })).status).toBe(200);
    expect((await db('audit_log').where({ action: 'account_unlocked' })).length).toBeGreaterThan(0);

    // Only the master, and never for staff.
    expect((await admin.get(`/api/accounts/${made.id}/history`)).status).toBe(403);
    expect((await admin.post(`/api/accounts/${made.id}/unlock`)).status).toBe(403);
    const staffRow = await db('users').where({ username: 'zitm_staff2' }).first('id');
    expect((await master.get(`/api/accounts/${staffRow.id}/history`)).status).toBe(404);
    expect((await master.post(`/api/accounts/${staffRow.id}/unlock`)).status).toBe(404);
  });
  it('cannot touch staff or masters, and is recorded in the history', async () => {
    const staffRow = await db('users').where({ username: 'zitm_staff2' }).first('id');
    const masterRow = await db('users').where({ username: 'master' }).first('id');
    for (const id of [staffRow.id, masterRow.id]) {
      expect((await master.post(`/api/accounts/${id}/deactivate`)).status).toBe(404);
      expect((await master.post(`/api/accounts/${id}/reset-password`, { newPassword: NEW_PASSWORD })).status).toBe(404);
      expect((await master.post(`/api/accounts/${id}/force-logout`)).status).toBe(404);
    }
    const rows = await db('audit_log').whereIn('action', ['account_created', 'account_password_reset']);
    expect(rows.length).toBeGreaterThan(0);
  });
});

describe('the master sees no campus data, and nobody else can manage accounts', () => {
  it('is shut out of orders, deposits, reports, settings, books and staff', async () => {
    for (const path of [
      '/api/orders',
      '/api/deposits/days',
      '/api/reports/overview',
      '/api/campuses',
      '/api/books',
      '/api/users',
    ]) {
      expect((await master.get(path)).status, path).toBe(403);
    }
  });

  it('campus admins, staff and the accountant cannot use the accounts screen', async () => {
    for (const who of [admin, staff, accountant]) {
      expect((await who.get('/api/accounts')).status).toBe(403);
      expect(
        (
          await who.post('/api/accounts', {
            role: 'accountant',
            username: 'sneaky.one',
            fullName: 'S O',
            password: 'Temporary-pass-2026',
          })
        ).status,
      ).toBe(403);
    }
  });

  it('a campus admin still sees only staff in their staff list', async () => {
    const names = (await admin.get('/api/users')).body.items.map((u) => u.username);
    expect(names).toEqual(expect.arrayContaining(['zitm_staff']));
    expect(names).not.toContain('master');
    expect(names).not.toContain('accountant');
  });
});
