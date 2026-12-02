// Phase 3: Booked -> With vendor (pickup) -> Delivered -> Handed to student.
import { LINE_STATUS, ROLES, formatDateTime } from '@skans/shared';
import { conflict, forbidden, notFound } from '../errors.js';
import { assertSameTeam, scoped } from '../middleware/scope.js';
import { audit } from './audit.js';
import { createDocument, finish, keyValues, signatureLines, table } from './pdf.js';

const PICKUP_NOT_FOUND = 'We could not find that pickup.';
const STALE =
  'Some of these books have changed in the meantime (for example another counter already did this). Please refresh and try again.';

const lineView = (l) => ({
  id: l.id,
  orderId: l.order_id,
  orderNumber: l.order_number,
  studentName: l.student_name,
  studentPhone: l.student_phone,
  vuId: l.vu_id,
  courseCode: l.course_code,
  title: l.title,
  pageRanges: l.page_ranges,
  pageCount: l.page_count,
  status: l.line_status,
  pickupId: l.pickup_id,
  editedAfterPickup: l.edited_after_pickup,
  deliveredAt: l.delivered_at,
  handedAt: l.handed_at,
});

const counterOnly = (user) => {
  if (![ROLES.STAFF, ROLES.CAMPUS_ADMIN].includes(user.role)) throw forbidden();
};

export function createVendorFlowService(db) {
  const linesQuery = (q, user) =>
    scoped(q('order_lines as l').join('orders as o', 'o.id', 'l.order_id'), user, 'o.campus_id')
      .join('students as s', 's.id', 'o.student_id')
      .select('l.*', 'o.order_number', 'o.student_name', 'o.student_phone', 's.vu_id', 'o.campus_id');

  // Lines that are waiting for the next vendor visit.
  async function waitingLines(user) {
    const rows = await linesQuery(db, user)
      .where('l.line_status', LINE_STATUS.BOOKED)
      .orderBy('o.created_at')
      .orderBy('l.line_no');
    return rows.map(lineView);
  }

  // Locks the given lines (own campus only) and checks they are all in the expected status.
  async function lockLines(trx, user, lineIds, status) {
    const rows = await scoped(trx('order_lines as l').join('orders as o', 'o.id', 'l.order_id'), user, 'o.campus_id')
      .whereIn('l.id', lineIds)
      .forUpdate('l')
      .select('l.*', 'o.order_number', 'o.campus_id');
    if (rows.length !== new Set(lineIds).size || rows.some((r) => r.line_status !== status)) throw conflict(STALE);
    return rows;
  }

  async function createPickup(req, { vendorPerson, notes, lineIds }) {
    counterOnly(req.user);
    return db.transaction(async (trx) => {
      const lines = await lockLines(trx, req.user, lineIds, LINE_STATUS.BOOKED);
      const campusId = req.user.campusId;
      await trx.raw('INSERT INTO campus_order_counters (campus_id) VALUES (?) ON CONFLICT DO NOTHING', [campusId]);
      const { rows } = await trx.raw(
        'UPDATE campus_order_counters SET last_pickup_number = last_pickup_number + 1 WHERE campus_id = ? RETURNING last_pickup_number',
        [campusId],
      );
      const seq = rows[0].last_pickup_number;
      const [pickup] = await trx('vendor_pickups')
        .insert({
          campus_id: campusId,
          team_id: req.user.teamId,
          pickup_seq: seq,
          pickup_number: `${req.user.campusCode}-P${String(seq).padStart(5, '0')}`,
          vendor_person: vendorPerson,
          notes: notes || null,
          created_by: req.user.id,
        })
        .returning('*');
      await trx('order_lines')
        .whereIn('id', lineIds)
        .update({ line_status: LINE_STATUS.WITH_VENDOR, pickup_id: pickup.id, status_changed_at: trx.fn.now() });
      await audit(trx, {
        req,
        action: 'pickup_created',
        entityType: 'vendor_pickup',
        entityId: pickup.id,
        after: {
          pickupNumber: pickup.pickup_number,
          vendorPerson,
          lines: lines.map((l) => ({ id: l.id, order: l.order_number, pages: l.page_count })),
        },
      });
      return pickup.id;
    });
  }

  async function listPickups(user, { page, pageSize }) {
    const base = scoped(db('vendor_pickups as p'), user, 'p.campus_id');
    const [{ count }] = await base.clone().count({ count: '*' });
    const rows = await base
      .join('users as u', 'u.id', 'p.created_by')
      .orderBy('p.picked_up_at', 'desc')
      .limit(pageSize)
      .offset((page - 1) * pageSize)
      .select(
        'p.*',
        'u.full_name as created_by_name',
        db.raw('(SELECT count(*) FROM order_lines WHERE pickup_id = p.id) AS line_count'),
        db.raw('(SELECT coalesce(sum(page_count), 0) FROM order_lines WHERE pickup_id = p.id) AS pages'),
        db.raw(
          "(SELECT count(*) FROM order_lines WHERE pickup_id = p.id AND line_status IN ('delivered', 'handed_over')) AS delivered_count",
        ),
      );
    return { total: Number(count), page, pageSize, items: rows.map(pickupView) };
  }

  async function getPickup(user, id) {
    const pickup = await scoped(db('vendor_pickups as p'), user, 'p.campus_id')
      .join('users as u', 'u.id', 'p.created_by')
      .join('campuses as c', 'c.id', 'p.campus_id')
      .where('p.id', id)
      .first('p.*', 'u.full_name as created_by_name', 'c.name as campus_name');
    if (!pickup) throw notFound(PICKUP_NOT_FOUND);
    assertSameTeam(user, pickup.team_id, PICKUP_NOT_FOUND);
    const lines = await linesQuery(db, user).where('l.pickup_id', id).orderBy('o.order_number').orderBy('l.line_no');
    const items = lines.map(lineView);
    return {
      ...pickupView({
        ...pickup,
        line_count: items.length,
        pages: items.reduce((s, l) => s + l.pageCount, 0),
        delivered_count: items.filter((l) => [LINE_STATUS.DELIVERED, LINE_STATUS.HANDED_OVER].includes(l.status))
          .length,
      }),
      campusName: pickup.campus_name,
      notes: pickup.notes,
      lines: items,
    };
  }

  async function markDelivered(req, { lineIds }) {
    counterOnly(req.user);
    await db.transaction(async (trx) => {
      const lines = await lockLines(trx, req.user, lineIds, LINE_STATUS.WITH_VENDOR);
      await trx('order_lines').whereIn('id', lineIds).update({
        line_status: LINE_STATUS.DELIVERED,
        delivered_at: trx.fn.now(),
        delivered_by: req.user.id,
        status_changed_at: trx.fn.now(),
      });
      await audit(trx, {
        req,
        action: 'lines_delivered',
        entityType: 'order_line',
        details: { lines: lines.map((l) => ({ id: l.id, order: l.order_number, pickupId: l.pickup_id })) },
      });
    });
    return { delivered: lineIds.length };
  }

  // Orders with printed books waiting for the student.
  async function readyToCall(user, { q }) {
    const rows = await linesQuery(db, user)
      .where('l.line_status', LINE_STATUS.DELIVERED)
      .modify((query) => {
        const term = q.trim();
        if (term) {
          const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
          query.where((w) =>
            w
              .whereILike('o.order_number', like)
              .orWhereILike('o.student_name', like)
              .orWhereILike('s.vu_id', like)
              .orWhere('o.student_phone', 'like', like),
          );
        }
      })
      .orderBy('l.delivered_at');
    const orders = new Map();
    for (const r of rows) {
      if (!orders.has(r.order_id)) {
        orders.set(r.order_id, {
          orderId: r.order_id,
          orderNumber: r.order_number,
          studentName: r.student_name,
          studentPhone: r.student_phone,
          vuId: r.vu_id,
          readySince: r.delivered_at,
          lines: [],
        });
      }
      orders.get(r.order_id).lines.push(lineView(r));
    }
    const ids = [...orders.keys()];
    const waiting = ids.length
      ? await db('order_lines')
          .whereIn('order_id', ids)
          .whereIn('line_status', [LINE_STATUS.BOOKED, LINE_STATUS.WITH_VENDOR])
          .groupBy('order_id')
          .select('order_id', db.raw('count(*) AS n'))
      : [];
    for (const w of waiting) orders.get(w.order_id).stillAtVendor = w.n;
    return { items: [...orders.values()].map((o) => ({ stillAtVendor: 0, ...o })) };
  }

  async function handOver(req, orderId, { lineIds }) {
    counterOnly(req.user);
    return db.transaction(async (trx) => {
      const order = await scoped(trx('orders'), req.user).where({ id: orderId }).first();
      if (!order) throw notFound('We could not find that order.');
      const ready = await trx('order_lines')
        .where({ order_id: orderId, line_status: LINE_STATUS.DELIVERED })
        .forUpdate();
      const ids = lineIds ?? ready.map((l) => l.id);
      if (!ids.length || ids.some((id) => !ready.find((l) => l.id === id))) throw conflict(STALE);
      await trx('order_lines').whereIn('id', ids).update({
        line_status: LINE_STATUS.HANDED_OVER,
        handed_at: trx.fn.now(),
        handed_by: req.user.id,
        status_changed_at: trx.fn.now(),
      });
      await audit(trx, {
        req,
        action: 'handed_to_student',
        entityType: 'order',
        entityId: orderId,
        details: { orderNumber: order.order_number, lineIds: ids },
      });
      return { handedOver: ids.length };
    });
  }

  async function pickupSlip(user, id) {
    const p = await getPickup(user, id);
    const doc = createDocument({ title: `Vendor pickup slip ${p.pickupNumber}`, subtitle: p.campusName });
    keyValues(doc, [
      ['Date', formatDateTime(p.pickedUpAt)],
      ['Vendor person', p.vendorPerson],
      ['Prepared by', p.createdByName],
      ['Orders', new Set(p.lines.map((l) => l.orderId)).size],
      ['Books', p.lines.length],
      ['Total pages', p.pages],
      ...(p.notes ? [['Notes', p.notes]] : []),
    ]);
    table(
      doc,
      [
        { header: 'Order', key: 'orderNumber', width: 1.3 },
        { header: 'Book', value: (l) => `${l.courseCode} ${l.title}`, width: 3 },
        { header: 'Pages to print', key: 'pageRanges', width: 2.2 },
        { header: 'Page count', key: 'pageCount', width: 0.9, align: 'right' },
      ],
      p.lines,
      { totals: { orderNumber: 'Total', pageCount: p.pages } },
    );
    signatureLines(doc, [
      'Handed over by (SKANS staff) — name and signature',
      'Received by (vendor) — name and signature',
    ]);
    return finish(doc);
  }

  return { waitingLines, createPickup, listPickups, getPickup, markDelivered, readyToCall, handOver, pickupSlip };
}

function pickupView(p) {
  return {
    id: p.id,
    pickupNumber: p.pickup_number,
    pickedUpAt: p.picked_up_at,
    vendorPerson: p.vendor_person,
    createdByName: p.created_by_name,
    lineCount: Number(p.line_count ?? 0),
    pages: Number(p.pages ?? 0),
    deliveredCount: Number(p.delivered_count ?? 0),
  };
}
