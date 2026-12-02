import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, login, makeContext, newOrder } from './helpers.js';

const { app, db } = makeContext();
let staff, admin, accountant;
beforeAll(async () => {
  staff = await login(app, 'zitm_staff', PASSWORD);
  admin = await login(app, 'zitm_admin', PASSWORD);
  accountant = await login(app, 'accountant', PASSWORD);
});
afterAll(() => db.destroy());

describe('staff', () => {
  it('cannot use any staff-management action', async () => {
    expect((await staff.get('/api/users')).status).toBe(403);
    expect(
      (await staff.post('/api/users', { username: 'sneaky', fullName: 'Sneaky', password: 'Long-enough-pass-7' }))
        .status,
    ).toBe(403);
    const target = (await admin.get('/api/users')).body.items.find((u) => u.username === 'zitm_staff2');
    for (const action of ['deactivate', 'activate', 'force-logout']) {
      expect((await staff.post(`/api/users/${target.id}/${action}`)).status).toBe(403);
    }
    expect(
      (await staff.post(`/api/users/${target.id}/reset-password`, { newPassword: 'Another-pass-123' })).status,
    ).toBe(403);
  });

  it('cannot edit or delete books', async () => {
    expect((await staff.put('/api/books/1', { courseCode: 'X1', title: 'Hacked' })).status).toBe(403);
    expect((await staff.delete('/api/books/1', { moveToBookId: 2 })).status).toBe(403);
    expect((await accountant.delete('/api/books/1', {})).status).toBe(403);
  });

  it('cannot change a price', async () => {
    const order = newOrder();
    order.lines[0].overrideAmountPaisa = 2800;
    order.lines[0].overrideReason = 'Friend discount';
    const res = await staff.post('/api/orders', order);
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/Only a campus admin/);
  });

  it('cannot see the vendor rate', async () => {
    const res = await staff.get('/api/settings/rates');
    expect(res.body).toEqual({ studentRatePaisa: 200 });
  });
});

describe('accountant', () => {
  it('cannot create orders or manage staff', async () => {
    expect((await accountant.post('/api/orders', newOrder())).status).toBe(403);
    expect((await accountant.get('/api/users')).status).toBe(403);
  });

  it('sees all campuses', async () => {
    const res = await accountant.get('/api/campuses');
    expect(res.body.items.map((c) => c.code)).toEqual(expect.arrayContaining(['UIHS', 'ZITM']));
  });
});

describe('campus admin', () => {
  it('creates, deactivates, re-activates, resets and signs out staff of their own campus', async () => {
    const created = await admin.post('/api/users', {
      username: 'new.helper',
      fullName: 'New Helper',
      password: 'Welcome-desk-2026',
    });
    expect(created.status).toBe(201);
    expect(created.body.user).toMatchObject({ role: 'staff', mustChangePassword: true, active: true });
    const id = created.body.user.id;

    const dup = await admin.post('/api/users', {
      username: 'NEW.helper',
      fullName: 'Copy',
      password: 'Welcome-desk-2026',
    });
    expect(dup.status).toBe(409);

    const helper = await login(app, 'new.helper', 'Welcome-desk-2026');
    expect((await admin.post(`/api/users/${id}/force-logout`)).body.signedOut).toBe(1);
    expect((await helper.get('/api/auth/me')).status).toBe(401);

    expect((await admin.post(`/api/users/${id}/deactivate`)).body.user.active).toBe(false);
    const anon = await login(app, 'zitm_admin', PASSWORD);
    expect((await anon.get('/api/auth/me')).status).toBe(200);
    await expect(login(app, 'new.helper', 'Welcome-desk-2026')).rejects.toThrow(/401/);

    expect((await admin.post(`/api/users/${id}/activate`)).body.user.active).toBe(true);
    const reset = await admin.post(`/api/users/${id}/reset-password`, { newPassword: 'Fresh-start-2026' });
    expect(reset.body.user.mustChangePassword).toBe(true);
    const again = await login(app, 'new.helper', 'Fresh-start-2026');
    expect(again.user.mustChangePassword).toBe(true);
  });

  it('cannot manage other campus admins or the accountant', async () => {
    const all = await db('users').whereIn('username', ['zitm_admin', 'accountant', 'uihs_admin']).select('id');
    for (const { id } of all) {
      expect((await admin.post(`/api/users/${id}/deactivate`)).status).toBe(404);
    }
  });

  it('rejects weak passwords for new staff', async () => {
    const res = await admin.post('/api/users', { username: 'weak.one', fullName: 'Weak One', password: '1234567890' });
    expect(res.status).toBe(400);
  });
});
