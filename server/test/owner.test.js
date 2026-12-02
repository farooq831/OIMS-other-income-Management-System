import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, anonymous, login, makeContext } from './helpers.js';

const { app, db } = makeContext();
let owner, master, admin, staff;
beforeAll(async () => {
  owner = await login(app, 'owner', PASSWORD);
  master = await login(app, 'master', PASSWORD);
  admin = await login(app, 'zitm_admin', PASSWORD);
  staff = await login(app, 'zitm_staff', PASSWORD);
});
afterAll(() => db.destroy());

describe('owner: accounts only', () => {
  it('lists every account except owners, with who created it', async () => {
    const res = await owner.get('/api/owner/accounts');
    expect(res.status).toBe(200);
    const names = res.body.items.map((u) => u.username);
    expect(names).toEqual(expect.arrayContaining(['master', 'zitm_admin', 'zitm_staff', 'accountant']));
    expect(names).not.toContain('owner');
    expect(res.body.totals.all).toBe(res.body.items.length);
    expect(JSON.stringify(res.body)).not.toMatch(/hash|\$2[aby]\$/i);
  });

  it('is blocked for everybody who is not the owner', async () => {
    for (const who of [master, admin, staff]) {
      expect((await who.get('/api/owner/accounts')).status).toBe(403);
    }
    expect((await (await anonymous(app)).get('/api/owner/accounts')).status).toBe(401);
  });

  it('sees no sales, money or reports', async () => {
    for (const url of ['/api/orders', '/api/deposits', '/api/reports/daily', '/api/short/bookings', '/api/users']) {
      const res = await owner.get(url);
      expect([401, 403, 404]).toContain(res.status);
    }
  });

  it('master cannot see or touch the owner', async () => {
    const ownerRow = await db('users').where({ username: 'owner' }).first('id');
    const list = await master.get('/api/accounts');
    expect(list.body.items.map((u) => u.username)).not.toContain('owner');
    expect(
      (await master.post(`/api/accounts/${ownerRow.id}/reset-password`, { newPassword: 'Another-pass-7712' })).status,
    ).toBe(404);
    expect((await master.post(`/api/accounts/${ownerRow.id}/deactivate`)).status).toBe(404);
    expect((await owner.post(`/api/owner/accounts/${ownerRow.id}/deactivate`)).status).toBe(404);
  });

  it('resets a password (also the master), signs out, turns off and on', async () => {
    const target = await db('users').where({ username: 'zitm_newbie' }).first('id');
    const reset = await owner.post(`/api/owner/accounts/${target.id}/reset-password`, {
      newPassword: 'Fresh-temp-pass-3391',
    });
    expect(reset.status).toBe(200);
    expect(reset.body.user.mustChangePassword).toBe(true);
    const fresh = await anonymous(app);
    expect(
      (await fresh.post('/api/auth/login', { username: 'zitm_newbie', password: 'Fresh-temp-pass-3391' })).status,
    ).toBe(200);
    expect((await owner.post(`/api/owner/accounts/${target.id}/force-logout`)).status).toBe(200);
    expect((await owner.post(`/api/owner/accounts/${target.id}/deactivate`)).body.user.active).toBe(false);
    expect((await owner.post(`/api/owner/accounts/${target.id}/activate`)).body.user.active).toBe(true);
    const masterRow = await db('users').where({ username: 'master' }).first('id');
    const hist = await owner.get(`/api/owner/accounts/${masterRow.id}/history`);
    expect(hist.status).toBe(200);
    const log = await db('audit_log').where({ action: 'owner_password_reset' }).first('id');
    expect(log).toBeTruthy();
  });

  it('refuses a weak temporary password', async () => {
    const target = await db('users').where({ username: 'zitm_newbie' }).first('id');
    expect((await owner.post(`/api/owner/accounts/${target.id}/reset-password`, { newPassword: 'short' })).status).toBe(
      400,
    );
  });
});
