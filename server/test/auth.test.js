import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createDb } from '../src/db/knex.js';
import { PASSWORD, anonymous, login, makeContext } from './helpers.js';

const { app, db } = makeContext();
const owner = createDb({ role: 'migrator' });
afterAll(async () => {
  await db.destroy();
  await owner.destroy();
});

describe('password storage', () => {
  it('stores new passwords with scrypt, and an old bcrypt password still works and is upgraded on sign-in', async () => {
    const { default: bcrypt } = await import('bcryptjs');
    const row = await owner('users').where({ username: 'zitm_staff2' }).first('id', 'password_hash');
    expect(row.password_hash.startsWith('scrypt$')).toBe(true);
    // Put an old-style bcrypt hash of the same password back, as an account made before the change would have.
    await owner('users')
      .where({ id: row.id })
      .update({ password_hash: await bcrypt.hash(PASSWORD, 4) });
    const wrong = await anonymous(app);
    expect(
      (await wrong.post('/api/auth/login', { username: 'zitm_staff2', password: 'Wrong-password-1' })).status,
    ).toBe(401);
    const s = await login(app, 'zitm_staff2', PASSWORD);
    expect(s.user.username).toBe('zitm_staff2');
    const after = await owner('users').where({ id: row.id }).first('password_hash');
    expect(after.password_hash.startsWith('scrypt$')).toBe(true);
    expect((await login(app, 'zitm_staff2', PASSWORD)).user.username).toBe('zitm_staff2');
  });

  it('many people signing in at the same moment are all let in', async () => {
    const results = await Promise.all(
      Array.from({ length: 40 }, () =>
        anonymous(app).then((a) => a.post('/api/auth/login', { username: 'zitm_staff', password: PASSWORD })),
      ),
    );
    expect(results.map((r) => r.status)).toEqual(Array(40).fill(200));
  });
});

describe('sign in', () => {
  it('lets each of the three roles sign in', async () => {
    for (const [username, role] of [
      ['zitm_staff', 'staff'],
      ['zitm_admin', 'campus_admin'],
      ['accountant', 'accountant'],
    ]) {
      const s = await login(app, username, PASSWORD);
      expect(s.user.role).toBe(role);
      const me = await s.get('/api/auth/me');
      expect(me.status).toBe(200);
      expect(me.body.user.username).toBe(username);
    }
  });

  it('sets Secure, HttpOnly, SameSite=Strict cookies', async () => {
    const anon = await anonymous(app);
    const res = await anon.post('/api/auth/login', { username: 'zitm_staff', password: PASSWORD });
    const session = res.headers['set-cookie'].find((c) => c.startsWith('skans_session='));
    expect(session).toMatch(/HttpOnly/);
    expect(session).toMatch(/Secure/);
    expect(session).toMatch(/SameSite=Strict/);
    expect(res.body).not.toHaveProperty('token');
  });

  it('gives the same message for a wrong username and a wrong password', async () => {
    const anon = await anonymous(app);
    const wrongUser = await anon.post('/api/auth/login', { username: 'nobody_here', password: PASSWORD });
    const wrongPass = await anon.post('/api/auth/login', { username: 'zitm_staff2', password: 'not-the-password' });
    expect(wrongUser.status).toBe(401);
    expect(wrongPass.status).toBe(401);
    expect(wrongUser.body.error.message).toBe(wrongPass.body.error.message);
  });

  it('logs successful and failed sign-ins in the audit log', async () => {
    const anon = await anonymous(app);
    await anon.post('/api/auth/login', { username: 'ghost_user', password: 'whatever-123' });
    const failed = await owner('audit_log').where({ action: 'login_failed', actor_username: 'ghost_user' }).first();
    expect(failed).toBeTruthy();
    expect(failed.details.reason).toBe('unknown_user');
    const ok = await owner('audit_log').where({ action: 'login_success', actor_username: 'zitm_staff' }).first();
    expect(ok).toBeTruthy();
  });

  it('locks a username after repeated failures, even with the right password', async () => {
    const anon = await anonymous(app);
    for (let i = 0; i < 5; i++)
      await anon.post('/api/auth/login', { username: 'uihs_staff', password: 'wrong-password-x' });
    const res = await anon.post('/api/auth/login', { username: 'uihs_staff', password: PASSWORD });
    expect(res.status).toBe(429);
    expect(res.body.error.message).toMatch(/paused/);
  });

  it('limits failed sign-ins per computer (IP)', async () => {
    const strict = makeContext({ loginIpMaxFailures: 3 });
    const anon = await anonymous(strict.app);
    for (let i = 0; i < 3; i++)
      await anon.post('/api/auth/login', { username: `x${i}_user`, password: 'wrong-password-x' });
    const res = await anon.post('/api/auth/login', { username: 'zitm_admin', password: PASSWORD });
    expect(res.status).toBe(429);
    await strict.db.destroy();
  });

  it('refuses requests that change data without the CSRF token', async () => {
    const noToken = await request(app).post('/api/auth/login').send({ username: 'zitm_staff', password: PASSWORD });
    expect(noToken.status).toBe(403);
    expect(noToken.body.error.code).toBe('CSRF_FAILED');

    const s = await login(app, 'zitm_admin', PASSWORD);
    const forged = await request(app)
      .post('/api/users')
      .set('Cookie', s.cookie)
      .set('X-CSRF-Token', 'forged')
      .send({ username: 'evil_user', fullName: 'Evil', password: 'Some-long-pass-1' });
    expect(forged.status).toBe(403);
  });

  it('asks for sign-in before revealing whether an address exists', async () => {
    const res = await request(app).get('/api/does-not-exist');
    expect(res.status).toBe(401);
  });

  it('never returns stack traces or internal details', async () => {
    const broken = makeContext();
    await broken.db.destroy(); // every database call now fails inside the app
    const res = await request(broken.app).get('/api/health');
    expect(res.status).toBe(500);
    expect(res.body.error.message).toMatch(/Something went wrong on our side.*code [0-9A-F]{8}/);
    expect(JSON.stringify(res.body)).not.toMatch(/\.js|stack|knex|pool|destroy/i);
  });
});

describe('sessions', () => {
  it('signs out and the old cookie stops working', async () => {
    const s = await login(app, 'zitm_staff', PASSWORD);
    expect((await s.post('/api/auth/logout')).status).toBe(204);
    expect((await s.get('/api/auth/me')).status).toBe(401);
  });

  it('ends a session after 2 hours without use', async () => {
    const s = await login(app, 'zitm_staff', PASSWORD);
    await owner('sessions')
      .whereNull('revoked_at')
      .whereIn('user_id', owner('users').select('id').where({ username: 'zitm_staff' }))
      .update({ last_seen_at: owner.raw("now() - interval '121 minutes'") });
    const res = await s.get('/api/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.message).toMatch(/not used for a while/);
  });

  it('ends a session after the 10-hour shift limit', async () => {
    const s = await login(app, 'zitm_staff2', PASSWORD);
    await owner('sessions')
      .whereNull('revoked_at')
      .whereIn('user_id', owner('users').select('id').where({ username: 'zitm_staff2' }))
      .update({ expires_at: owner.raw("now() - interval '1 minute'") });
    expect((await s.get('/api/auth/me')).status).toBe(401);
  });
});

describe('passwords', () => {
  it('makes a user with a temporary password change it before anything else', async () => {
    const s = await login(app, 'zitm_newbie', PASSWORD);
    expect(s.user.mustChangePassword).toBe(true);
    const blocked = await s.get('/api/orders');
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');

    const weak = await s.post('/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'short' });
    expect(weak.status).toBe(400);
    const common = await s.post('/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'password123' });
    expect(common.status).toBe(400);
    expect(common.body.error.message).toMatch(/too common/);
    const wrongCurrent = await s.post('/api/auth/change-password', {
      currentPassword: 'nope-nope-nope',
      newPassword: 'Green-river-stone-42',
    });
    expect(wrongCurrent.status).toBe(400);
    expect(wrongCurrent.body.error.fields.currentPassword).toBeTruthy();

    const ok = await s.post('/api/auth/change-password', {
      currentPassword: PASSWORD,
      newPassword: 'Green-river-stone-42',
    });
    expect(ok.status).toBe(200);
    expect((await s.get('/api/orders')).status).toBe(200);
    await login(app, 'zitm_newbie', 'Green-river-stone-42');
  });
});
