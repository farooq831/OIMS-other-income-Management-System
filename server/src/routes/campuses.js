import { Router } from 'express';
import { ROLES, createCampusSchema, editCampusSchema, ratesSchema } from '@skans/shared';
import { PG_UNIQUE_VIOLATION, conflict, notFound } from '../errors.js';
import { requireRole, scoped } from '../middleware/scope.js';
import { parseId, validate } from '../middleware/validate.js';
import { audit } from '../services/audit.js';

const view = (c) => ({ id: c.id, code: c.code, name: c.name });

export function campusRoutes({ db }) {
  const router = Router();

  router.get('/', async (req, res) => {
    const rows = await scoped(db('campuses'), req.user, 'id').orderBy('code');
    res.json({ items: rows.map(view) });
  });

  return router;
}

// The master adds and edits campuses (name, address, phones). The code (used in order numbers) can never change, and a
// campus can never be deleted.
export function masterCampusRoutes({ db }) {
  const router = Router();
  router.use(requireRole(ROLES.MASTER));
  const NOT_FOUND = 'We could not find that campus.';

  const load = (q) =>
    q('campuses as c')
      .select(
        'c.id',
        'c.code',
        'c.name',
        'c.address',
        'c.phones',
        q.raw(
          "(SELECT count(*) FROM users u WHERE u.campus_id = c.id AND u.role = 'campus_admin' AND u.active) AS admins",
        ),
        q.raw("(SELECT count(*) FROM users u WHERE u.campus_id = c.id AND u.role = 'staff' AND u.active) AS staff"),
      )
      .orderBy('c.code');
  const view = (c) => ({
    id: c.id,
    code: c.code,
    name: c.name,
    address: c.address ?? '',
    phones: c.phones ?? [],
    admins: Number(c.admins),
    staff: Number(c.staff),
  });

  router.get('/', async (_req, res) => {
    res.json({ items: (await load(db)).map(view) });
  });

  router.post('/', async (req, res) => {
    const input = validate(createCampusSchema, req.body);
    try {
      const id = await db.transaction(async (trx) => {
        const [row] = await trx('campuses')
          .insert({ code: input.code, name: input.name, address: input.address, phones: input.phones })
          .returning('*');
        await audit(trx, {
          req,
          action: 'campus_created',
          entityType: 'campus',
          entityId: row.id,
          campusId: row.id,
          after: { code: row.code, name: row.name, address: row.address, phones: row.phones },
        });
        return row.id;
      });
      res.status(201).json({ campus: view(await load(db).where('c.id', id).first()) });
    } catch (err) {
      if (err.code === PG_UNIQUE_VIOLATION) {
        const message = 'That campus code is already used.';
        throw conflict(message, { code: message });
      }
      throw err;
    }
  });

  router.patch('/:id', async (req, res) => {
    const input = validate(editCampusSchema, req.body);
    const id = parseId(req.params.id, NOT_FOUND);
    await db.transaction(async (trx) => {
      const before = await trx('campuses').where({ id }).forUpdate().first();
      if (!before) throw notFound(NOT_FOUND);
      await trx('campuses').where({ id }).update({ name: input.name, address: input.address, phones: input.phones });
      await audit(trx, {
        req,
        action: 'campus_changed',
        entityType: 'campus',
        entityId: id,
        campusId: id,
        before: { name: before.name, address: before.address, phones: before.phones },
        after: { name: input.name, address: input.address, phones: input.phones },
      });
    });
    res.json({ campus: view(await load(db).where('c.id', id).first()) });
  });

  return router;
}

export function settingsRoutes({ db }) {
  const router = Router();
  // Staff only need the student rate; the vendor's rate is shown to admins (for the price floor).
  router.get('/rates', async (req, res) => {
    const s = await db('settings').where({ id: 1 }).first();
    res.json({
      studentRatePaisa: s.student_rate_paisa,
      ...(req.user.role !== ROLES.STAFF && { vendorRatePaisa: s.vendor_rate_paisa }),
    });
  });

  // Owner decision: a campus admin sets the rates (one price list for both campuses, as there is one
  // vendor). New orders use the new rates; existing orders keep the rates saved on them.
  router.put('/rates', requireRole(ROLES.CAMPUS_ADMIN), async (req, res) => {
    const input = validate(ratesSchema, req.body);
    const s = await db.transaction(async (trx) => {
      const before = await trx('settings').where({ id: 1 }).forUpdate().first();
      const [row] = await trx('settings')
        .where({ id: 1 })
        .update({ student_rate_paisa: input.studentRatePaisa, vendor_rate_paisa: input.vendorRatePaisa })
        .returning('*');
      await audit(trx, {
        req,
        action: 'rates_changed',
        entityType: 'settings',
        entityId: 1,
        before: {
          studentRatePaisa: Number(before.student_rate_paisa),
          vendorRatePaisa: Number(before.vendor_rate_paisa),
        },
        after: input,
      });
      return row;
    });
    res.json({ studentRatePaisa: s.student_rate_paisa, vendorRatePaisa: s.vendor_rate_paisa });
  });

  router.get('/rates/history', requireRole(ROLES.CAMPUS_ADMIN, ROLES.ACCOUNTANT), async (req, res) => {
    const rows = await db('audit_log as a')
      .leftJoin('users as u', 'u.id', 'a.actor_user_id')
      .leftJoin('campuses as c', 'c.id', 'a.campus_id')
      .where('a.action', 'rates_changed')
      .orderBy('a.id', 'desc')
      .limit(50)
      .select('a.id', 'a.at', 'a.before', 'a.after', 'u.full_name', 'c.code as campus_code');
    res.json({
      items: rows.map((r) => ({
        id: r.id,
        at: r.at,
        byName: r.full_name,
        campusCode: r.campus_code,
        before: r.before,
        after: r.after,
      })),
    });
  });
  return router;
}
