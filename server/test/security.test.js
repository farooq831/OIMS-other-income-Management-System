import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createDb } from '../src/db/knex.js';
import { buildAllowlist } from '../src/middleware/ipAllowlist.js';
import { passwordProblem } from '../src/services/passwordPolicy.js';
import { PASSWORD, anonymous, login, makeContext, newOrder } from './helpers.js';

describe('audit log is append-only', () => {
  const app = createDb({ role: 'app' });
  const owner = createDb({ role: 'migrator' });
  afterAll(async () => {
    await app.destroy();
    await owner.destroy();
  });

  it('the app role can add audit rows', async () => {
    await app('audit_log').insert({ action: 'test_entry' });
  });

  it('the app role has no right to change or delete them', async () => {
    await expect(app('audit_log').update({ action: 'changed' })).rejects.toThrow(/permission denied/);
    await expect(app('audit_log').del()).rejects.toThrow(/permission denied/);
    await expect(app.raw('TRUNCATE audit_log')).rejects.toThrow(/permission denied/);
  });

  it('even the owner role is stopped by the database trigger', async () => {
    await expect(owner('audit_log').update({ action: 'changed' })).rejects.toThrow(/append-only/);
    await expect(owner('audit_log').del()).rejects.toThrow(/append-only/);
    await expect(owner.raw('TRUNCATE audit_log')).rejects.toThrow(/append-only/);
  });
});

describe('IP allowlist', () => {
  it('is off when empty', () => {
    expect(buildAllowlist([])).toBeNull();
  });

  it('matches addresses and ranges, including IPv4 written as IPv6', () => {
    const allowed = buildAllowlist(['192.168.1.0/24', '10.0.0.5', '::1']);
    expect(allowed('192.168.1.77')).toBe(true);
    expect(allowed('::ffff:192.168.1.77')).toBe(true);
    expect(allowed('10.0.0.5')).toBe(true);
    expect(allowed('::1')).toBe(true);
    expect(allowed('192.168.2.1')).toBe(false);
    expect(allowed('8.8.8.8')).toBe(false);
  });

  it('rejects bad entries at start-up', () => {
    expect(() => buildAllowlist(['not-an-ip'])).toThrow(/IP_ALLOWLIST/);
    expect(() => buildAllowlist(['10.0.0.0/40'])).toThrow(/bad range/);
  });

  it('blocks other addresses with a friendly message', async () => {
    const { app, db } = makeContext({ allowlist: ['203.0.113.0/24'] });
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/campus computers/);
    await db.destroy();
  });
});

describe('security headers', () => {
  it('sends a strict Content-Security-Policy and no-store on the API', async () => {
    const { app, db } = makeContext();
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['content-security-policy']).toMatch(/script-src 'self'/);
    expect(res.headers['content-security-policy']).toMatch(/object-src 'none'/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-powered-by']).toBeUndefined();
    await db.destroy();
  });
});

import { passwordSchema } from '@skans/shared';

describe('password policy', () => {
  it('rejects common, repeated and sequential passwords; the username or name is allowed; 8 characters is enough', () => {
    expect(passwordProblem('Password123')).toMatch(/common/);
    expect(passwordProblem('aaaaaaaaaaaa')).toBeTruthy();
    expect(passwordProblem('abcdefghijk')).toMatch(/sequence/);
    expect(passwordProblem('password')).toMatch(/common/);
    // Teachers use their ID or name as the password (owner decision 10 Nov 2026).
    expect(passwordProblem('bilal.ahmed-2026')).toBeNull();
    expect(passwordProblem('Master1234')).toBeNull();
    expect(passwordProblem('Kx7mq2pz')).toBeNull();
    expect(passwordSchema.safeParse('Kx7mq2p').success).toBe(false); // 7 characters
    expect(passwordSchema.safeParse('Kx7mq2pz').success).toBe(true); // 8 characters
    expect(passwordProblem('Green-river-stone-42')).toBeNull();
  });
});

describe('the NUL character (code 0) in typed text', () => {
  const { app, db } = makeContext();
  afterAll(() => db.destroy());
  const NUL = '\u0000';

  it('is refused politely everywhere instead of causing a server error', async () => {
    const anon = await anonymous(app);
    const staff = await login(app, 'zitm_staff', PASSWORD);
    const master = await login(app, 'master', PASSWORD);
    const accountant = await login(app, 'accountant', PASSWORD);
    const cases = [
      ['sign-in', anon.post('/api/auth/login', { username: `a${NUL}b`, password: 'x' })],
      ['order search', staff.get(`/api/orders?q=${encodeURIComponent(`a${NUL}b`)}`)],
      [
        'new order',
        staff.post('/api/orders', newOrder({ student: { vuId: 'BC1', name: `Bad${NUL}Name`, phone: '03001234567' } })),
      ],
      [
        'new account',
        master.post('/api/accounts', {
          role: 'accountant',
          username: `x${NUL}y`,
          fullName: 'X Y',
          password: 'Temporary-pass-2026',
          modules: ['books'],
        }),
      ],
      ['accountant search', accountant.get(`/api/orders?q=${encodeURIComponent(`a${NUL}`)}`)],
      ['other module search', accountant.get(`/api/cbe/bookings?q=${encodeURIComponent(`a${NUL}`)}`)],
    ];
    for (const [name, promise] of cases) {
      const res = await promise;
      expect(res.status, name).toBe(400);
      expect(res.body.error.message, name).toMatch(/unusual characters/);
    }
  });
});
