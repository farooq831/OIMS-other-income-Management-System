// Staff accounts. A campus admin manages only the staff of their own team (the staff they created).
import { Router } from 'express';
import { ROLES, createStaffSchema, resetPasswordSchema, setModulesSchema } from '@skans/shared';
import { PG_UNIQUE_VIOLATION, badRequest, conflict, notFound } from '../errors.js';
import { requireRole, scoped } from '../middleware/scope.js';
import { parseId, validate } from '../middleware/validate.js';
import { audit } from '../services/audit.js';
import { hashPassword } from '../services/auth.js';
import { assertAssignable, listModules, modulesOf, setModules } from '../services/modules.js';
import { assertGoodPassword } from '../services/passwordPolicy.js';

const STAFF_NOT_FOUND = 'We could not find that staff member.';

export function userRoutes({ db, authService }) {
  const router = Router();
  router.use(requireRole(ROLES.CAMPUS_ADMIN));

  async function findStaff(trx, req) {
    const id = parseId(req.params.id, STAFF_NOT_FOUND);
    const staff = await scoped(trx('users'), req.user).where({ id, role: ROLES.STAFF }).first();
    if (!staff) throw notFound(STAFF_NOT_FOUND);
    return staff;
  }

  const view = (u) => ({
    id: u.id,
    username: u.username,
    fullName: u.full_name,
    role: u.role,
    active: u.active,
    mustChangePassword: u.must_change_password,
    createdAt: u.created_at,
    lastSeenAt: u.last_seen_at ?? null,
    signedIn: Boolean(u.signed_in),
    modules: u.modules ?? [],
  });

  // An admin can give staff only the modules the admin has.
  const assertOwnModules = async (req, keys) => {
    if (keys.some((k) => !req.user.modules.includes(k))) {
      const message = 'You can only give sections that you have yourself.';
      throw badRequest(message, { modules: message });
    }
    await assertAssignable(db, keys);
  };

  router.get('/', async (req, res) => {
    const rows = await scoped(db('users as u'), req.user, 'u.campus_id')
      .where('u.role', ROLES.STAFF)
      .orderBy([{ column: 'u.active', order: 'desc' }, { column: 'u.full_name' }])
      .select(
        'u.*',
        db.raw(
          "COALESCE((SELECT array_agg(module_key ORDER BY module_key) FROM user_modules WHERE user_id = u.id), '{}') AS modules",
        ),
        db.raw('(SELECT max(last_seen_at) FROM sessions WHERE user_id = u.id) AS last_seen_at'),
        db.raw(
          'EXISTS (SELECT 1 FROM sessions WHERE user_id = u.id AND revoked_at IS NULL AND expires_at > now()) AS signed_in',
        ),
      );
    const mine = (await listModules(db)).filter((m) => req.user.modules.includes(m.key));
    res.json({ items: rows.map(view), modules: mine });
  });

  // Give or take back modules of one staff member (only modules the admin has).
  router.put('/:id/modules', async (req, res) => {
    const { modules } = validate(setModulesSchema, req.body);
    await assertOwnModules(req, modules);
    const id = await db.transaction(async (trx) => {
      const staff = await findStaff(trx, req);
      const before = await modulesOf(trx, staff.id);
      const { added, removed } = await setModules(trx, staff.id, modules, req.user.id);
      await audit(trx, {
        req,
        action: 'staff_modules_changed',
        entityType: 'user',
        entityId: staff.id,
        before: { modules: before },
        after: { modules },
        details: { added, removed },
      });
      return staff.id;
    });
    const row = await db('users as u')
      .where('u.id', id)
      .first(
        'u.*',
        db.raw(
          "COALESCE((SELECT array_agg(module_key ORDER BY module_key) FROM user_modules WHERE user_id = u.id), '{}') AS modules",
        ),
      );
    res.json({ user: view(row) });
  });

  router.post('/', async (req, res) => {
    const input = validate(createStaffSchema, req.body);
    assertGoodPassword(input.password, input, 'password');
    const modules = input.modules ?? req.user.modules;
    await assertOwnModules(req, modules);
    try {
      const created = await db.transaction(async (trx) => {
        const [row] = await trx('users')
          .insert({
            username: input.username,
            full_name: input.fullName,
            role: ROLES.STAFF,
            campus_id: req.user.campusId,
            team_id: req.user.teamId,
            password_hash: await hashPassword(input.password),
            must_change_password: true,
            created_by: req.user.id,
          })
          .returning('*');
        await setModules(trx, row.id, modules, req.user.id);
        await audit(trx, {
          req,
          action: 'staff_created',
          entityType: 'user',
          entityId: row.id,
          after: { username: row.username, fullName: row.full_name, modules },
        });
        return { ...row, modules };
      });
      res.status(201).json({ user: view(created) });
    } catch (err) {
      if (err.code === PG_UNIQUE_VIOLATION) {
        const message = 'That username is already taken. Please choose another one.';
        throw conflict(message, { username: message });
      }
      throw err;
    }
  });

  const setActive = (active) => async (req, res) => {
    const user = await db.transaction(async (trx) => {
      const staff = await findStaff(trx, req);
      const [row] = await trx('users')
        .where({ id: staff.id })
        .update({ active, updated_at: trx.fn.now() })
        .returning('*');
      if (!active) {
        await trx('sessions')
          .where({ user_id: staff.id })
          .whereNull('revoked_at')
          .update({ revoked_at: trx.fn.now(), revoked_reason: 'deactivated' });
      }
      await audit(trx, {
        req,
        action: active ? 'staff_activated' : 'staff_deactivated',
        entityType: 'user',
        entityId: staff.id,
        before: { active: staff.active },
        after: { active },
      });
      return row;
    });
    res.json({ user: view(user) });
  };
  router.post('/:id/deactivate', setActive(false));
  router.post('/:id/activate', setActive(true));

  router.post('/:id/reset-password', async (req, res) => {
    const { newPassword } = validate(resetPasswordSchema, req.body);
    const user = await db.transaction(async (trx) => {
      const staff = await findStaff(trx, req);
      assertGoodPassword(newPassword, { username: staff.username, fullName: staff.full_name });
      const [row] = await trx('users')
        .where({ id: staff.id })
        .update({
          password_hash: await hashPassword(newPassword),
          must_change_password: true,
          updated_at: trx.fn.now(),
        })
        .returning('*');
      await trx('sessions')
        .where({ user_id: staff.id })
        .whereNull('revoked_at')
        .update({ revoked_at: trx.fn.now(), revoked_reason: 'password_reset' });
      await audit(trx, { req, action: 'staff_password_reset', entityType: 'user', entityId: staff.id });
      return row;
    });
    res.json({ user: view(user) });
  });

  router.post('/:id/force-logout', async (req, res) => {
    const staff = await findStaff(db, req);
    const count = await authService.revokeSessions({ user_id: staff.id }, 'forced_by_admin');
    await audit(db, {
      req,
      action: 'staff_forced_logout',
      entityType: 'user',
      entityId: staff.id,
      details: { sessions: count },
    });
    res.json({ signedOut: count });
  });

  return router;
}
