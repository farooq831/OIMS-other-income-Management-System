// The owner's screen: every account (master, admins, accountants, staff) with who created it, plus the power to
// change a password, sign someone out, turn an account off or on and clear a lock. The owner never sees
// sales, balances or reports, never sees a password, and cannot be changed by anyone else.
import { Router } from 'express';
import { ROLES, resetPasswordSchema } from '@skans/shared';
import { notFound } from '../errors.js';
import { requireRole } from '../middleware/scope.js';
import { parseId, validate } from '../middleware/validate.js';
import { audit } from '../services/audit.js';
import { hashPassword } from '../services/auth.js';
import { assertGoodPassword } from '../services/passwordPolicy.js';

const NOT_FOUND = 'We could not find that account.';

export function ownerRoutes({ db, authService }) {
  const router = Router();
  router.use(requireRole(ROLES.OWNER));

  // Every account except owners.
  async function findAccount(q, req) {
    const id = parseId(req.params.id, NOT_FOUND);
    const row = await q('users').where({ id }).whereNot('role', ROLES.OWNER).first();
    if (!row) throw notFound(NOT_FOUND);
    return row;
  }

  const view = (u) => ({
    id: u.id,
    username: u.username,
    fullName: u.full_name,
    role: u.role,
    campusCode: u.campus_code ?? null,
    active: u.active,
    mustChangePassword: u.must_change_password,
    createdAt: u.created_at,
    createdBy: u.created_by_name ?? null,
    createdById: u.created_by ?? null,
    teamId: u.team_id ?? null,
    teamAdmin: u.team_admin_name ?? null,
    lastSeenAt: u.last_seen_at ?? null,
    signedIn: Boolean(u.signed_in),
    lockedMinutes: authService.throttle.lockedMinutes(u.username),
    modules: u.modules ?? [],
  });

  const load = (q) =>
    q('users as u')
      .leftJoin('campuses as c', 'c.id', 'u.campus_id')
      .leftJoin('users as cb', 'cb.id', 'u.created_by')
      .leftJoin('users as ta', 'ta.id', 'u.team_id')
      .whereNot('u.role', ROLES.OWNER)
      .select(
        'u.*',
        'c.code as campus_code',
        'cb.full_name as created_by_name',
        'ta.full_name as team_admin_name',
        q.raw(
          "COALESCE((SELECT array_agg(module_key ORDER BY module_key) FROM user_modules WHERE user_id = u.id), '{}') AS modules",
        ),
        q.raw('(SELECT max(last_seen_at) FROM sessions WHERE user_id = u.id) AS last_seen_at'),
        q.raw(
          'EXISTS (SELECT 1 FROM sessions WHERE user_id = u.id AND revoked_at IS NULL AND expires_at > now()) AS signed_in',
        ),
      );

  router.get('/accounts', async (_req, res) => {
    const rows = await load(db).orderBy([{ column: 'u.created_at' }, { column: 'u.id' }]);
    const items = rows.map(view);
    const count = (role) => items.filter((i) => i.role === role).length;
    res.json({
      items,
      totals: {
        all: items.length,
        master: count(ROLES.MASTER),
        campus_admin: count(ROLES.CAMPUS_ADMIN),
        accountant: count(ROLES.ACCOUNTANT),
        staff: count(ROLES.STAFF),
        active: items.filter((i) => i.active).length,
        signedIn: items.filter((i) => i.signedIn).length,
      },
    });
  });

  const EVENT = { login_success: 'signed_in', login_failed: 'wrong_password', login_blocked: 'blocked' };
  router.get('/accounts/:id/history', async (req, res) => {
    const account = await findAccount(db, req);
    const rows = await db('audit_log')
      .whereIn('action', Object.keys(EVENT))
      .where((w) => w.where('actor_user_id', account.id).orWhere('actor_username', account.username))
      .orderBy('id', 'desc')
      .limit(50)
      .select('at', 'action', 'ip', 'details');
    const events = rows.map((r) => ({
      at: r.at,
      kind: r.action === 'login_failed' && r.details?.reason === 'inactive' ? 'turned_off' : EVENT[r.action],
      ip: r.ip,
    }));
    const lastSignIn = events.find((e) => e.kind === 'signed_in') ?? null;
    const sinceLast = lastSignIn ? events.slice(0, events.indexOf(lastSignIn)) : events;
    res.json({
      handovers: [],
      username: account.username,
      lockedMinutes: authService.throttle.lockedMinutes(account.username),
      lastSignInAt: lastSignIn?.at ?? null,
      lastSignInIp: lastSignIn?.ip ?? null,
      wrongTriesSinceLastSignIn: sinceLast.filter((e) => e.kind !== 'signed_in').length,
      events,
    });
  });

  router.post('/accounts/:id/unlock', async (req, res) => {
    const account = await findAccount(db, req);
    authService.throttle.succeed(account.username);
    await audit(db, { req, action: 'owner_unlocked', entityType: 'user', entityId: account.id });
    res.json({ user: view(await load(db).where('u.id', account.id).first()) });
  });

  const setActive = (active) => async (req, res) => {
    const id = await db.transaction(async (trx) => {
      const account = await findAccount(trx, req);
      await trx('users').where({ id: account.id }).update({ active, updated_at: trx.fn.now() });
      if (!active) {
        await trx('sessions')
          .where({ user_id: account.id })
          .whereNull('revoked_at')
          .update({ revoked_at: trx.fn.now(), revoked_reason: 'deactivated' });
      }
      await audit(trx, {
        req,
        action: active ? 'owner_activated' : 'owner_deactivated',
        entityType: 'user',
        entityId: account.id,
        before: { active: account.active },
        after: { active },
      });
      return account.id;
    });
    res.json({ user: view(await load(db).where('u.id', id).first()) });
  };
  router.post('/accounts/:id/deactivate', setActive(false));
  router.post('/accounts/:id/activate', setActive(true));

  router.post('/accounts/:id/reset-password', async (req, res) => {
    const { newPassword, note } = validate(resetPasswordSchema, req.body);
    const id = await db.transaction(async (trx) => {
      const account = await findAccount(trx, req);
      assertGoodPassword(newPassword, { username: account.username, fullName: account.full_name });
      await trx('users')
        .where({ id: account.id })
        .update({
          password_hash: await hashPassword(newPassword),
          must_change_password: true,
          updated_at: trx.fn.now(),
        });
      await trx('sessions')
        .where({ user_id: account.id })
        .whereNull('revoked_at')
        .update({ revoked_at: trx.fn.now(), revoked_reason: 'password_reset' });
      await audit(trx, {
        req,
        action: 'owner_password_reset',
        entityType: 'user',
        entityId: account.id,
        details: note ? { note } : undefined,
      });
      return account.id;
    });
    res.json({ user: view(await load(db).where('u.id', id).first()) });
  });

  router.post('/accounts/:id/force-logout', async (req, res) => {
    const account = await findAccount(db, req);
    const count = await authService.revokeSessions({ user_id: account.id }, 'forced_by_owner');
    await audit(db, {
      req,
      action: 'owner_forced_logout',
      entityType: 'user',
      entityId: account.id,
      details: { sessions: count },
    });
    res.json({ signedOut: count });
  });

  return router;
}
