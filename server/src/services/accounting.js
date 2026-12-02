// Cash collected from staff (the accountant records each handover). Accountant only (enforced in the routes).
import { MONEY_MODULES, PAYMENT_METHODS } from '@skans/shared';
import { conflict, notFound } from '../errors.js';
import { audit } from './audit.js';
import { pickMoneyModule } from './modules.js';

// Owner decision 31 Oct 2026: whoever takes a payment checks it (cash counted, transfer seen in the bank)
// before the receipt is given, so every new payment is saved as checked by that person.
export const checkedByTaker = (trx, user) => ({
  received_by: user.id,
  verification_status: 'verified',
  verified_by: user.id,
  verified_at: trx.fn.now(),
});

const paymentView = (p) => ({
  id: p.id,
  module: p.module_key,
  orderId: p.order_id,
  shortBookingId: p.short_booking_id,
  accaBookingId: p.acca_booking_id,
  cbeBookingId: p.cbe_booking_id,
  canteenBookingId: p.canteen_booking_id,
  scrapBookingId: p.scrap_booking_id,
  orderNumber: p.order_number,
  campusCode: p.campus_code,
  studentName: p.student_name,
  method: p.method,
  amountPaisa: p.amount_paisa,
  reference: p.reference,
  hasProof: Boolean(p.proof_file),
  receivedByName: p.received_by_name,
  receivedAt: p.received_at,
  cashHandoverId: p.cash_handover_id,
});

// The accountant's money modules: the one asked for (it must be one of theirs), or all of theirs.
const modulesFor = (user, requested) =>
  requested ? [pickMoneyModule(user, requested)] : user.modules.filter((k) => MONEY_MODULES.includes(k));

export function createAccountingService(db) {
  // A payment belongs to a book order, a short-course booking or an ACCA sale.
  const paymentsQuery = (q = db) =>
    q('payments as p')
      .leftJoin('orders as o', 'o.id', 'p.order_id')
      .leftJoin('short_bookings as sb', 'sb.id', 'p.short_booking_id')
      .leftJoin('acca_bookings as ab', 'ab.id', 'p.acca_booking_id')
      .leftJoin('cbe_bookings as cb', 'cb.id', 'p.cbe_booking_id')
      .leftJoin('canteen_bookings as cn', 'cn.id', 'p.canteen_booking_id')
      .leftJoin('scrap_bookings as sp', 'sp.id', 'p.scrap_booking_id')
      .join('campuses as c', 'c.id', 'p.campus_id')
      .join('users as r', 'r.id', 'p.received_by');
  const paymentColumns = [
    'p.*',
    db.raw('coalesce(o.order_number, sb.number, ab.number, cb.number, cn.number, sp.number) AS order_number'),
    db.raw(
      'coalesce(o.student_name, sb.student_name, ab.student_name, cb.student_name, cn.owner_name, sp.buyer_name) AS student_name',
    ),
    'c.code as campus_code',
    'r.full_name as received_by_name',
  ];

  // Cash each person has taken but not yet handed to the accountant.
  // One total per person (they hand over once), with the split per module shown beside it.
  async function cashBalances(user, module) {
    const rows = await db('payments as p')
      .join('users as u', 'u.id', 'p.received_by')
      .leftJoin('campuses as c', 'c.id', 'u.campus_id')
      .where('p.method', PAYMENT_METHODS.CASH)
      .whereNull('p.cash_handover_id')
      .whereIn('p.module_key', modulesFor(user, module))
      .groupBy('u.id', 'u.full_name', 'u.username', 'c.code', 'p.module_key')
      .orderBy('c.code')
      .orderBy('u.full_name')
      .select(
        'u.id',
        'u.full_name',
        'u.username',
        'c.code as campus_code',
        'p.module_key',
        db.raw('sum(p.amount_paisa)::bigint AS amount'),
        db.raw('count(*) AS payments'),
        db.raw('min(p.received_at) AS oldest'),
      );
    const byStaff = new Map();
    for (const r of rows) {
      const s = byStaff.get(r.id) ?? {
        staffId: r.id,
        fullName: r.full_name,
        username: r.username,
        campusCode: r.campus_code,
        amountPaisa: 0,
        paymentCount: 0,
        oldestAt: r.oldest,
        byModule: {},
      };
      s.amountPaisa += Number(r.amount);
      s.paymentCount += Number(r.payments);
      if (r.oldest < s.oldestAt) s.oldestAt = r.oldest;
      s.byModule[r.module_key] = { amountPaisa: Number(r.amount), paymentCount: Number(r.payments) };
      byStaff.set(r.id, s);
    }
    return [...byStaff.values()];
  }

  async function outstandingCash(user, staffId, module) {
    const rows = await paymentsQuery()
      .where('p.received_by', staffId)
      .whereIn('p.module_key', modulesFor(user, module))
      .where('p.method', PAYMENT_METHODS.CASH)
      .whereNull('p.cash_handover_id')
      .orderBy('p.received_at')
      .select(paymentColumns);
    return rows.map(paymentView);
  }

  async function recordHandover(req, { staffId, paymentIds, note }) {
    return db.transaction(async (trx) => {
      const staff = await trx('users').where({ id: staffId }).first();
      if (!staff) throw notFound('We could not find that staff member.');
      const rows = await trx('payments')
        .whereIn('id', paymentIds)
        .where({ received_by: staffId, method: PAYMENT_METHODS.CASH })
        .whereIn('module_key', modulesFor(req.user))
        .whereNull('cash_handover_id')
        .forUpdate();
      if (rows.length !== new Set(paymentIds).size) {
        throw conflict('Some of these payments were already handed over or changed. Please refresh and try again.');
      }
      const amount = rows.reduce((s, p) => s + p.amount_paisa, 0);
      const [handover] = await trx('cash_handovers')
        .insert({
          staff_id: staffId,
          campus_id: staff.campus_id,
          amount_paisa: amount,
          payment_count: rows.length,
          accountant_id: req.user.id,
          note: note || null,
        })
        .returning('*');
      // Already checked by the person who took them; only the handover is recorded here.
      await trx('payments').whereIn('id', paymentIds).update({ cash_handover_id: handover.id });
      await audit(trx, {
        req,
        action: 'cash_handover_recorded',
        entityType: 'cash_handover',
        entityId: handover.id,
        campusId: staff.campus_id,
        after: { staff: staff.username, amountPaisa: amount, payments: paymentIds },
      });
      return { id: handover.id, amountPaisa: amount, paymentCount: rows.length };
    });
  }

  async function listHandovers({ page, pageSize }) {
    const base = db('cash_handovers as h');
    const [{ count }] = await base.clone().count({ count: '*' });
    const rows = await base
      .join('users as s', 's.id', 'h.staff_id')
      .join('users as a', 'a.id', 'h.accountant_id')
      .leftJoin('campuses as c', 'c.id', 'h.campus_id')
      .orderBy('h.handed_at', 'desc')
      .limit(pageSize)
      .offset((page - 1) * pageSize)
      .select('h.*', 's.full_name as staff_name', 'a.full_name as accountant_name', 'c.code as campus_code');
    return {
      total: Number(count),
      page,
      pageSize,
      items: rows.map((h) => ({
        id: h.id,
        staffName: h.staff_name,
        campusCode: h.campus_code,
        amountPaisa: h.amount_paisa,
        paymentCount: h.payment_count,
        accountantName: h.accountant_name,
        handedAt: h.handed_at,
        note: h.note,
      })),
    };
  }

  return { cashBalances, outstandingCash, recordHandover, listHandovers };
}
