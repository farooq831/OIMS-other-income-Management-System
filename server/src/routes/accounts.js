// Accounts of campus admins and the accountant, managed by the master only.
// The master never deals with staff (campus admins do) and never sees orders or money.
import { Router } from 'express';
import { ROLES, createAccountSchema, editAccountSchema, resetPasswordSchema, setModulesSchema } from '@skans/shared';
import { PG_UNIQUE_VIOLATION, badRequest, conflict, notFound } from '../errors.js';
import { requireRole } from '../middleware/scope.js';
import { parseId, validate } from '../middleware/validate.js';
import { audit } from '../services/audit.js';
import { hashPassword } from '../services/auth.js';
import {
  assertAssignable,
  listModules,
  modulesOf,
  modulesWithoutAccountant,
  pruneStaffModules,
  setModules,
} from '../services/modules.js';
import { assertGoodPassword } from '../services/passwordPolicy.js';

const NOT_FOUND = 'We could not find that account.';
const MANAGED = [ROLES.CAMPUS_ADMIN, ROLES.ACCOUNTANT];

export function accountRoutes({ db, authService }) {
  const router = Router();
  router.use(requireRole(ROLES.MASTER));

  // Only admin and accountant accounts exist for the master: staff and masters answer "not found".
  async function findAccount(q, req) {
    const id = parseId(req.params.id, NOT_FOUND);
    const row = await q('users').where({ id }).whereIn('role', MANAGED).first();
    if (!row) throw notFound(NOT_FOUND);
    return row;
  }

  const view = (u) => ({
    id: u.id,
    username: u.username,
    fullName: u.full_name,
    role: u.role,
    campusId: u.campus_id,
    campusCode: u.campus_code ?? null,
    active: u.active,
    mustChangePassword: u.must_change_password,
    lastSeenAt: u.last_seen_at ?? null,
    lockedMinutes: authService.throttle.lockedMinutes(u.username),
    signedIn: Boolean(u.signed_in),
    modules: u.modules ?? [],
  });

  const load = (q) =>
    q('users as u')
      .leftJoin('campuses as c', 'c.id', 'u.campus_id')
      .whereIn('u.role', MANAGED)
      .select(
        'u.*',
        'c.code as campus_code',
        q.raw(
          "COALESCE((SELECT array_agg(module_key ORDER BY module_key) FROM user_modules WHERE user_id = u.id), '{}') AS modules",
        ),
        q.raw('(SELECT max(last_seen_at) FROM sessions WHERE user_id = u.id) AS last_seen_at'),
        q.raw(
          'EXISTS (SELECT 1 FROM sessions WHERE user_id = u.id AND revoked_at IS NULL AND expires_at > now()) AS signed_in',
        ),
      );

  router.get('/', async (_req, res) => {
    const rows = await load(db).orderBy([
      { column: 'u.role' },
      { column: 'c.code', nulls: 'last' },
      { column: 'u.active', order: 'desc' },
      { column: 'u.full_name' },
    ]);
    const campuses = await db('campuses').orderBy('code').select('id', 'code', 'name');
    res.json({
      items: rows.map(view),
      campuses,
      modules: await listModules(db),
      modulesWithoutAccountant: await modulesWithoutAccountant(db),
    });
  });

  router.post('/', async (req, res) => {
    const input = validate(createAccountSchema, req.body);
    assertGoodPassword(input.password, input, 'password');
    const isAdmin = input.role === ROLES.CAMPUS_ADMIN;
    if (isAdmin && !(await db('campuses').where({ id: input.campusId }).first('id'))) {
      throw badRequest('Choose the campus of this admin.', { campusId: 'Choose the campus of this admin.' });
    }
    const modules = input.modules ?? [];
    await assertAssignable(db, modules);
    try {
      const id = await db.transaction(async (trx) => {
        const [row] = await trx('users')
          .insert({
            username: input.username,
            full_name: input.fullName,
            role: input.role,
            campus_id: isAdmin ? input.campusId : null,
            password_hash: await hashPassword(input.password),
            must_change_password: true,
            created_by: req.user.id,
          })
          .returning('*');
        await setModules(trx, row.id, modules, req.user.id);
        await audit(trx, {
          req,
          action: 'account_created',
          entityType: 'user',
          entityId: row.id,
          campusId: row.campus_id,
          after: {
            username: row.username,
            fullName: row.full_name,
            role: row.role,
            campusId: row.campus_id,
            modules,
          },
        });
        return row.id;
      });
      res.status(201).json({ user: view(await load(db).where('u.id', id).first()) });
    } catch (err) {
      if (err.code === PG_UNIQUE_VIOLATION) {
        const message = 'That username is already taken. Please choose another one.';
        throw conflict(message, { username: message });
      }
      throw err;
    }
  });

  // Give or take back modules. Taking one back stops that person's access at once; old records stay.
  router.put('/:id/modules', async (req, res) => {
    const { modules } = validate(setModulesSchema, req.body);
    await assertAssignable(db, modules);
    const result = await db.transaction(async (trx) => {
      const account = await findAccount(trx, req);
      const before = await modulesOf(trx, account.id);
      const { added, removed } = await setModules(trx, account.id, modules, req.user.id);
      // This admin's staff lose a module that the admin no longer has.
      const staffLosing =
        account.role === ROLES.CAMPUS_ADMIN && removed.length ? await pruneStaffModules(trx, account.id, removed) : 0;
      await audit(trx, {
        req,
        action: 'account_modules_changed',
        entityType: 'user',
        entityId: account.id,
        campusId: account.campus_id,
        before: { modules: before },
        after: { modules },
        details: { added, removed, staffAccessRemoved: staffLosing },
      });
      return { id: account.id, staffLosing };
    });
    res.json({
      user: view(await load(db).where('u.id', result.id).first()),
      staffAccessRemoved: result.staffLosing,
      modulesWithoutAccountant: await modulesWithoutAccountant(db),
    });
  });

  // Correct a spelling mistake in the full name or the username. The role and campus never change.
  router.patch('/:id', async (req, res) => {
    const input = validate(editAccountSchema, req.body);
    try {
      const id = await db.transaction(async (trx) => {
        const account = await findAccount(trx, req);
        await trx('users')
          .where({ id: account.id })
          .update({ username: input.username, full_name: input.fullName, updated_at: trx.fn.now() });
        await audit(trx, {
          req,
          action: 'account_edited',
          entityType: 'user',
          entityId: account.id,
          campusId: account.campus_id,
          before: { username: account.username, fullName: account.full_name },
          after: { username: input.username, fullName: input.fullName },
        });
        return account.id;
      });
      res.json({ user: view(await load(db).where('u.id', id).first()) });
    } catch (err) {
      if (err.code === PG_UNIQUE_VIOLATION) {
        const message = 'That username is already taken. Please choose another one.';
        throw conflict(message, { username: message });
      }
      throw err;
    }
  });

  // Recent sign-ins and wrong tries of one account, newest first (taken from the private history).
  const EVENT = {
    login_success: 'signed_in',
    login_failed: 'wrong_password',
    login_blocked: 'blocked',
  };
  router.get('/:id/history', async (req, res) => {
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
    // Handover notes written when the password was changed for a new person.
    const handovers = (
      await db('audit_log')
        .where({ action: 'account_password_reset', entity_type: 'user', entity_id: String(account.id) })
        .whereRaw("details ->> 'note' is not null")
        .orderBy('id', 'desc')
        .limit(20)
        .select('at', 'actor_username', 'details')
    ).map((r) => ({ at: r.at, by: r.actor_username, note: r.details.note }));
    res.json({
      handovers,
      username: account.username,
      lockedMinutes: authService.throttle.lockedMinutes(account.username),
      lastSignInAt: lastSignIn?.at ?? null,
      lastSignInIp: lastSignIn?.ip ?? null,
      wrongTriesSinceLastSignIn: sinceLast.filter((e) => e.kind !== 'signed_in').length,
      events,
    });
  });

  // Clears the lock after too many wrong tries (the lock is kept in memory per username).
  router.post('/:id/unlock', async (req, res) => {
    const account = await findAccount(db, req);
    authService.throttle.succeed(account.username);
    await audit(db, {
      req,
      action: 'account_unlocked',
      entityType: 'user',
      entityId: account.id,
      campusId: account.campus_id,
    });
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
        action: active ? 'account_activated' : 'account_deactivated',
        entityType: 'user',
        entityId: account.id,
        campusId: account.campus_id,
        before: { active: account.active },
        after: { active },
      });
      return account.id;
    });
    res.json({ user: view(await load(db).where('u.id', id).first()) });
  };
  router.post('/:id/deactivate', setActive(false));
  router.post('/:id/activate', setActive(true));

  router.post('/:id/reset-password', async (req, res) => {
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
        action: 'account_password_reset',
        entityType: 'user',
        entityId: account.id,
        campusId: account.campus_id,
        details: note ? { note } : undefined,
      });
      return account.id;
    });
    res.json({ user: view(await load(db).where('u.id', id).first()) });
  });

  router.post('/:id/force-logout', async (req, res) => {
    const account = await findAccount(db, req);
    const count = await authService.revokeSessions({ user_id: account.id }, 'forced_by_master');
    await audit(db, {
      req,
      action: 'account_forced_logout',
      entityType: 'user',
      entityId: account.id,
      campusId: account.campus_id,
      details: { sessions: count },
    });
    res.json({ signedOut: count });
  });

  return router;
}
