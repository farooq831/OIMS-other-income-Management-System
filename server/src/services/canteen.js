// Module "Canteen": the canteen owner pays a rent bill and an electricity bill. Each campus admin keeps a list of
// canteens (owner name and campus). Staff take one receipt for one or more bills; every bill line has its picture
// or PDF attached and kept in the system. Everything is scoped to the team (a campus admin and their staff); staff
// see only their own receipts. Nothing is edited after saving: only the admin can delete, with a reason.
import { BILL_TYPES, PAYMENT_METHODS, ROLES, bankReferenceKey } from '@skans/shared';
import { PG_UNIQUE_VIOLATION, badRequest, conflict, forbidden, notFound } from '../errors.js';
import { assertSameTeam, scoped } from '../middleware/scope.js';
import { checkedByTaker } from './accounting.js';
import { audit } from './audit.js';
import { assertRemovalKeepsDepositsValid } from './deposits.js';
import { removeBill, removeProof, saveBill, saveProof } from './uploads.js';

const BOOKING_NOT_FOUND = 'We could not find that receipt.';
const CANTEEN_NOT_FOUND = 'We could not find that canteen.';
const escapeLike = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const ownerKey = (name) => name.trim().replace(/\s+/g, ' ').toLowerCase();
const cleanName = (name) => name.trim().replace(/\s+/g, ' ');
export const formatCanteenNumber = (seq) => `CN-${String(seq).padStart(6, '0')}`;

const counter = (user) => {
  if (![ROLES.STAFF, ROLES.CAMPUS_ADMIN].includes(user.role)) throw forbidden();
};
const adminOnly = (user, message) => {
  if (user.role !== ROLES.CAMPUS_ADMIN) throw forbidden(message ?? 'Only a campus admin can do this.');
};
// Counter staff see only the receipts they made; admins their team; the accountant everything.
const ownOnly = (q, user, column) => (user.role === ROLES.STAFF ? q.where(column, user.id) : q);

const canteenView = (c) => ({
  id: c.id,
  ownerName: c.owner_name,
  campus: { id: c.canteen_campus_id, code: c.campus_code, name: c.campus_name },
  agreedRentPaisa: c.agreed_rent_paisa == null ? null : Number(c.agreed_rent_paisa),
  active: c.active,
});

const duplicateReference = () => {
  const message = 'This bank reference number has already been used. Please check the number.';
  return conflict(message, { 'payment.reference': message });
};

const lineView = (l) => ({
  lineNo: l.line_no,
  billType: l.bill_type,
  billLabel: BILL_TYPES[l.bill_type],
  month: l.month,
  amountPaisa: Number(l.amount_paisa),
  billMime: l.bill_mime,
});

const bookingView = (b, lines = []) => ({
  kind: 'canteen',
  id: b.id,
  number: b.number,
  createdAt: b.created_at,
  campus: {
    id: b.campus_id,
    code: b.campus_code,
    name: b.campus_name,
    address: b.campus_address ?? '',
    phones: b.campus_phones ?? [],
  },
  // The canteen the bills are for: the owner's name and the campus the canteen is on.
  canteen: {
    id: b.canteen_id,
    ownerName: b.owner_name,
    campusCode: b.canteen_campus_code,
    campusName: b.canteen_campus_name,
  },
  bills: { summary: b.bills_summary },
  lines: lines.map(lineView),
  totalPaisa: Number(b.total_paisa),
  payment: { method: b.method, reference: b.reference, hasProof: Boolean(b.proof_file) },
  staffName: b.staff_name,
  takenById: b.created_by,
});

export function createCanteenService(db) {
  // ---------- canteens ----------
  const baseCanteens = (q, user) =>
    scoped(q('canteens as c'), user, 'c.team_id').join('campuses as cc', 'cc.id', 'c.canteen_campus_id');
  const canteenColumns = ['c.*', 'cc.code as campus_code', 'cc.name as campus_name'];

  async function listCanteens(user, { all = false } = {}) {
    const q = baseCanteens(db, user).whereNull('c.deleted_at').orderBy('c.owner_name');
    if (!all || user.role !== ROLES.CAMPUS_ADMIN) q.where('c.active', true);
    return (await q.select(canteenColumns)).map(canteenView);
  }

  async function saveCanteen(req, input, id) {
    adminOnly(req.user, 'Only a campus admin can add or change canteens.');
    // A canteen is on the admin's own campus: it is never chosen, and sending another campus is refused. (A canteen
    // saved earlier on another campus keeps that campus when it is edited, but cannot be moved to a third one.)
    const own = req.user.campusId;
    const wrongCampus = () =>
      badRequest('A canteen can only be on your own campus.', {
        campusId: 'A canteen can only be on your own campus.',
      });
    if (!id && input.campusId != null && input.campusId !== own) throw wrongCampus();
    const row = {
      owner_name: cleanName(input.ownerName),
      owner_key: ownerKey(input.ownerName),
      agreed_rent_paisa: input.agreedRentPaisa ?? null,
      active: input.active,
    };
    try {
      const savedId = await db.transaction(async (trx) => {
        let before = null;
        let saved;
        if (id) {
          before = await baseCanteens(trx, req.user)
            .where('c.id', id)
            .whereNull('c.deleted_at')
            .forUpdate('c')
            .first(canteenColumns);
          if (!before) throw notFound(CANTEEN_NOT_FOUND);
          const campusId = input.campusId ?? before.canteen_campus_id;
          if (campusId !== own && campusId !== before.canteen_campus_id) throw wrongCampus();
          [saved] = await trx('canteens')
            .where({ id })
            .update({ ...row, canteen_campus_id: campusId, updated_at: trx.fn.now() })
            .returning('*');
        } else {
          [saved] = await trx('canteens')
            .insert({ ...row, canteen_campus_id: own, team_id: req.user.teamId, created_by: req.user.id })
            .returning('*');
        }
        await audit(trx, {
          req,
          action: id ? 'canteen_changed' : 'canteen_created',
          entityType: 'canteen',
          entityId: saved.id,
          before: before && canteenView(before),
          after: {
            ownerName: saved.owner_name,
            campusId: saved.canteen_campus_id,
            agreedRentPaisa: saved.agreed_rent_paisa == null ? null : Number(saved.agreed_rent_paisa),
            active: saved.active,
          },
        });
        return saved.id;
      });
      return canteenView(await baseCanteens(db, req.user).where('c.id', savedId).first(canteenColumns));
    } catch (err) {
      if (err.code === PG_UNIQUE_VIOLATION) {
        const message = 'You already have this owner on this campus.';
        throw conflict(message, { ownerName: message });
      }
      throw err;
    }
  }

  // The admin deletes a canteen: staff no longer see it, but it is kept (who and when) in the Deleted list for audit.
  async function deleteCanteen(req, id) {
    adminOnly(req.user, 'Only a campus admin can delete a canteen.');
    await db.transaction(async (trx) => {
      const canteen = await baseCanteens(trx, req.user)
        .where('c.id', id)
        .whereNull('c.deleted_at')
        .forUpdate('c')
        .first(canteenColumns);
      if (!canteen) throw notFound(CANTEEN_NOT_FOUND);
      await trx('canteens').where({ id }).update({ deleted_at: trx.fn.now(), deleted_by: req.user.id });
      await audit(trx, {
        req,
        action: 'canteen_deleted',
        entityType: 'canteen',
        entityId: id,
        before: canteenView(canteen),
      });
    });
  }

  async function listDeletedCanteens(user) {
    adminOnly(user, 'Only a campus admin can see deleted canteens.');
    const rows = await baseCanteens(db, user)
      .join('users as d', 'd.id', 'c.deleted_by')
      .whereNotNull('c.deleted_at')
      .orderBy('c.deleted_at', 'desc')
      .select(...canteenColumns, 'd.full_name as deleted_by_name');
    return rows.map((r) => ({ ...canteenView(r), deletedAt: r.deleted_at, deletedByName: r.deleted_by_name }));
  }

  // ---------- receipts ----------
  const baseBookings = (q, user) =>
    ownOnly(scoped(q('canteen_bookings as b'), user, 'b.team_id'), user, 'b.created_by')
      .join('campuses as c', 'c.id', 'b.campus_id')
      .join('campuses as cc', 'cc.id', 'b.canteen_campus_id')
      .join('users as u', 'u.id', 'b.created_by')
      .whereNull('b.deleted_at');

  const bookingColumns = () => [
    'b.*',
    'c.code as campus_code',
    'c.name as campus_name',
    'c.address as campus_address',
    'c.phones as campus_phones',
    'cc.code as canteen_campus_code',
    'cc.name as canteen_campus_name',
    'u.full_name as staff_name',
  ];

  const linesOf = (ids) =>
    ids.length
      ? db('canteen_booking_lines')
          .whereIn('booking_id', ids)
          .orderBy('line_no')
          .select('*', db.raw("to_char(period, 'YYYY-MM') AS month"))
      : [];

  // files: { proof?: file, bills: [file, ...] } - one bill file for every bill line, in the same order.
  async function createBooking(req, input, files = {}) {
    const user = req.user;
    counter(user);
    const replay = await db('canteen_bookings')
      .where({ created_by: user.id, idempotency_key: input.idempotencyKey })
      .first('id');
    if (replay) return { bookingId: replay.id, replayed: true };

    const canteen = await baseCanteens(db, user)
      .where('c.id', input.canteenId)
      .where('c.active', true)
      .whereNull('c.deleted_at')
      .first(canteenColumns);
    if (!canteen) throw badRequest('Choose the canteen.', { canteenId: 'Choose the canteen.' });

    const bills = files.bills ?? [];
    if (bills.length !== input.lines.length) {
      const message = 'Attach the picture or PDF of every bill.';
      throw badRequest(message, { bills: message });
    }
    const total = input.lines.reduce((t, l) => t + l.amountPaisa, 0);
    const summary = input.lines.map((l) => BILL_TYPES[l.billType]).join(', ');

    const isTransfer = input.payment.method === PAYMENT_METHODS.BANK_TRANSFER;
    const proofFile = files.proof ?? null;
    if (isTransfer && !proofFile) {
      const message = 'Attach a photo or screenshot of the bank transfer.';
      throw badRequest(message, { proof: message });
    }
    // A bank reference is unique across the whole system (every module's payments live in one table).
    const referenceKey = (isTransfer && bankReferenceKey(input.payment.reference)) || null;
    if (referenceKey) {
      const used = await db('payments')
        .where({ method: PAYMENT_METHODS.BANK_TRANSFER, reference_key: referenceKey })
        .first('id');
      if (used) throw duplicateReference();
    }

    // Save the files first (their content is checked); remove them again if anything below fails.
    const savedBills = [];
    let proof = null;
    try {
      for (const f of bills) savedBills.push(await saveBill(f));
      proof = isTransfer ? await saveProof(proofFile) : null;
    } catch (err) {
      await Promise.all(savedBills.map((b) => removeBill(b.file)));
      throw err;
    }
    try {
      const id = await db.transaction(async (trx) => {
        await trx.raw('INSERT INTO campus_order_counters (campus_id) VALUES (?) ON CONFLICT DO NOTHING', [
          user.campusId,
        ]);
        const { rows } = await trx.raw(
          'UPDATE campus_order_counters SET last_canteen_number = last_canteen_number + 1 WHERE campus_id = ? RETURNING last_canteen_number',
          [user.campusId],
        );
        const seq = rows[0].last_canteen_number;
        const [booking] = await trx('canteen_bookings')
          .insert({
            campus_id: user.campusId,
            team_id: user.teamId,
            seq,
            number: formatCanteenNumber(seq),
            canteen_id: canteen.id,
            owner_name: canteen.owner_name,
            canteen_campus_id: canteen.canteen_campus_id,
            bills_summary: summary,
            total_paisa: total,
            method: input.payment.method,
            reference: isTransfer ? input.payment.reference : null,
            reference_key: referenceKey,
            proof_file: proof?.file ?? null,
            proof_mime: proof?.mime ?? null,
            created_by: user.id,
            idempotency_key: input.idempotencyKey,
          })
          .returning('id');
        await trx('canteen_booking_lines').insert(
          input.lines.map((l, i) => ({
            booking_id: booking.id,
            line_no: i + 1,
            bill_type: l.billType,
            period: `${l.month}-01`,
            amount_paisa: l.amountPaisa,
            bill_file: savedBills[i].file,
            bill_mime: savedBills[i].mime,
          })),
        );
        // The payment goes into the same money records as the other modules, tagged with this module. The
        // person taking it has checked it (owner decision 31 Oct 2026).
        await trx('payments').insert({
          canteen_booking_id: booking.id,
          module_key: 'canteen',
          campus_id: user.campusId,
          team_id: user.teamId,
          method: input.payment.method,
          amount_paisa: total,
          reference: isTransfer ? input.payment.reference : null,
          reference_key: referenceKey,
          proof_file: proof?.file ?? null,
          proof_mime: proof?.mime ?? null,
          ...checkedByTaker(trx, user),
        });
        await audit(trx, {
          req,
          action: 'canteen_booking_created',
          entityType: 'canteen_booking',
          entityId: booking.id,
          after: {
            number: formatCanteenNumber(seq),
            owner: canteen.owner_name,
            bills: input.lines.map((l) => ({ type: l.billType, month: l.month, amountPaisa: l.amountPaisa })),
            totalPaisa: total,
            payment: input.payment.method,
          },
        });
        return booking.id;
      });
      return { bookingId: id, replayed: false };
    } catch (err) {
      await Promise.all([...savedBills.map((b) => removeBill(b.file)), removeProof(proof?.file)]);
      if (err.code === PG_UNIQUE_VIOLATION && err.constraint === 'canteen_bookings_created_by_idempotency_key_unique') {
        const first = await db('canteen_bookings')
          .where({ created_by: user.id, idempotency_key: input.idempotencyKey })
          .first('id');
        return { bookingId: first.id, replayed: true };
      }
      if (
        err.code === PG_UNIQUE_VIOLATION &&
        ['canteen_bookings_unique_reference', 'payments_unique_bank_reference'].includes(err.constraint)
      ) {
        throw duplicateReference();
      }
      throw err;
    }
  }

  async function getBooking(user, id) {
    const row = await baseBookings(db, user).where('b.id', id).first(bookingColumns());
    if (!row) throw notFound(BOOKING_NOT_FOUND);
    assertSameTeam(user, row.team_id, BOOKING_NOT_FOUND);
    return bookingView(row, await linesOf([id]));
  }

  // The search and filters shared by the list on screen and the Excel / PDF downloads.
  function filteredBookings(user, { q = '', from, to, staffId, mine, campusId }) {
    const base = baseBookings(db, user);
    if (mine) base.where('b.created_by', user.id);
    else if (staffId) base.where('b.created_by', staffId);
    if (campusId) base.where('b.campus_id', campusId); // the accountant narrows to one campus
    if (from) base.whereRaw("b.created_at >= (?::date)::timestamp AT TIME ZONE 'Asia/Karachi'", [from]);
    if (to) base.whereRaw("b.created_at < ((?::date) + 1)::timestamp AT TIME ZONE 'Asia/Karachi'", [to]);
    const term = q.trim();
    if (term) {
      const like = `%${escapeLike(term)}%`;
      const digits = term.replace(/[\s()-]/g, '');
      base.where((w) => {
        w.whereILike('b.owner_name', like).orWhereILike('b.bills_summary', like).orWhereILike('b.number', like);
        if (/^\d{1,6}$/.test(digits)) w.orWhere('b.seq', Number(digits));
      });
    }
    return base;
  }

  async function listBookings(user, filters) {
    const { page, pageSize } = filters;
    const base = filteredBookings(user, filters);
    const [{ count }] = await base.clone().count({ count: '*' });
    const rows = await base
      .clone()
      .orderBy('b.id', 'desc')
      .limit(pageSize)
      .offset((page - 1) * pageSize)
      .select(bookingColumns());
    const lineRows = await linesOf(rows.map((r) => r.id));
    return {
      total: Number(count),
      page,
      pageSize,
      items: rows.map((r) =>
        bookingView(
          r,
          lineRows.filter((l) => l.booking_id === r.id),
        ),
      ),
    };
  }

  // Everything that matches the filters, for the Excel and PDF downloads (no paging, with a safety limit).
  const EXPORT_LIMIT = 10000;
  async function exportBookings(user, filters) {
    const rows = await filteredBookings(user, filters)
      .orderBy('b.id', 'desc')
      .limit(EXPORT_LIMIT + 1)
      .select(bookingColumns());
    const kept = rows.slice(0, EXPORT_LIMIT);
    const lineRows = await linesOf(kept.map((r) => r.id));
    return {
      truncated: rows.length > EXPORT_LIMIT,
      items: kept.map((r) =>
        bookingView(
          r,
          lineRows.filter((l) => l.booking_id === r.id),
        ),
      ),
    };
  }

  // The people whose receipts can be chosen in "Taken by" (own team only; staff see only themselves).
  async function listTakers(user) {
    const rows = await ownOnly(scoped(db('users as u'), user, 'u.team_id'), user, 'u.id')
      .whereIn('u.role', [ROLES.STAFF, ROLES.CAMPUS_ADMIN])
      .orderBy('u.full_name')
      .leftJoin('campuses as uc', 'uc.id', 'u.campus_id')
      .select('u.id', 'u.full_name', 'u.active', 'u.campus_id', 'uc.code as campus_code');
    return rows.map((r) => ({
      id: r.id,
      fullName: r.full_name,
      active: r.active,
      campusId: r.campus_id,
      campusCode: r.campus_code,
    }));
  }

  // The bills already paid for a month (receipts that are not deleted), for the team. Used for the warning on the entry
  // screen and for the monthly page. The accountant sees every team.
  async function paidLines(user, { month, canteenId }) {
    const q = scoped(db('canteen_booking_lines as l'), user, 'b.team_id')
      .join('canteen_bookings as b', 'b.id', 'l.booking_id')
      .whereNull('b.deleted_at')
      .whereRaw("to_char(l.period, 'YYYY-MM') = ?", [month])
      .orderBy('b.id');
    if (canteenId) q.where('b.canteen_id', canteenId);
    const rows = await q.select(
      'b.canteen_id',
      'b.number',
      'b.id as booking_id',
      'b.created_at',
      'l.bill_type',
      'l.amount_paisa',
    );
    return rows.map((r) => ({
      canteenId: r.canteen_id,
      bookingId: r.booking_id,
      number: r.number,
      createdAt: r.created_at,
      billType: r.bill_type,
      billLabel: BILL_TYPES[r.bill_type],
      amountPaisa: Number(r.amount_paisa),
    }));
  }

  // Who has paid the rent and the electricity for a month: every canteen in use with what was paid (admin, accountant).
  async function monthly(user, { month }) {
    if (![ROLES.CAMPUS_ADMIN, ROLES.ACCOUNTANT].includes(user.role)) throw forbidden();
    const canteens = await baseCanteens(db, user)
      .join('users as t', 't.id', 'c.team_id')
      .whereNull('c.deleted_at')
      .where('c.active', true)
      .orderBy('cc.code')
      .orderBy('c.owner_name')
      .select(...canteenColumns, 't.full_name as team_name');
    const paid = await paidLines(user, { month });
    const items = canteens.map((c) => {
      const mine = paid.filter((p) => p.canteenId === c.id);
      const rent = mine.filter((p) => p.billType === 'rent');
      const rentPaid = rent.reduce((t, p) => t + p.amountPaisa, 0);
      const agreed = c.agreed_rent_paisa == null ? null : Number(c.agreed_rent_paisa);
      // not_paid / part (less than the agreed rent) / paid / more (than the agreed rent). Without an agreed rent,
      // any rent payment counts as paid.
      let rentStatus = 'not_paid';
      if (rent.length)
        rentStatus = agreed == null || rentPaid === agreed ? 'paid' : rentPaid < agreed ? 'part' : 'more';
      return {
        canteen: canteenView(c),
        teamName: c.team_name,
        rent,
        rentPaidPaisa: rentPaid,
        rentStatus,
        electricity: mine.filter((p) => p.billType === 'electricity'),
      };
    });
    return {
      month,
      items,
      counts: {
        canteens: items.length,
        rentPaid: items.filter((i) => i.rentStatus === 'paid' || i.rentStatus === 'more').length,
        rentPart: items.filter((i) => i.rentStatus === 'part').length,
        electricityPaid: items.filter((i) => i.electricity.length).length,
      },
    };
  }
  // Deleted receipts (campus admin only), newest deletion first: kept for audit, never in money pages.
  async function listDeletedBookings(user, { q = '', page, pageSize, from, to, campusId }) {
    const base = scoped(db('canteen_bookings as b'), user, 'b.team_id')
      .join('campuses as c', 'c.id', 'b.campus_id')
      .join('campuses as cc', 'cc.id', 'b.canteen_campus_id')
      .join('users as u', 'u.id', 'b.created_by')
      .join('users as d', 'd.id', 'b.deleted_by')
      .whereNotNull('b.deleted_at');
    ownOnly(base, user, 'b.created_by'); // staff: only their own; admin: team; accountant: all
    if (campusId) base.where('b.campus_id', campusId);
    if (from) base.whereRaw("b.deleted_at >= (?::date)::timestamp AT TIME ZONE 'Asia/Karachi'", [from]);
    if (to) base.whereRaw("b.deleted_at < ((?::date) + 1)::timestamp AT TIME ZONE 'Asia/Karachi'", [to]);
    const term = q.trim();
    if (term) {
      const like = `%${escapeLike(term)}%`;
      base.where((w) =>
        w
          .whereILike('b.owner_name', like)
          .orWhereILike('b.bills_summary', like)
          .orWhereILike('b.number', like)
          .orWhereILike('b.delete_reason', like),
      );
    }
    const [{ count }] = await base.clone().count({ count: '*' });
    const rows = await base
      .clone()
      .orderBy('b.deleted_at', 'desc')
      .limit(pageSize)
      .offset((page - 1) * pageSize)
      .select(...bookingColumns(), 'd.full_name as deleted_by_name');
    const lineRows = await linesOf(rows.map((r) => r.id));
    return {
      total: Number(count),
      page,
      pageSize,
      items: rows.map((r) => ({
        ...bookingView(
          r,
          lineRows.filter((l) => l.booking_id === r.id),
        ),
        deletedAt: r.deleted_at,
        deletedByName: r.deleted_by_name,
        deleteReason: r.delete_reason,
      })),
    };
  }

  // Only the admin, with a written reason. The receipt disappears from lists; the note stays in the history, and
  // its bill files are kept so the admin can still open them under "Deleted".
  async function deleteBooking(req, id, { reason }) {
    adminOnly(req.user, 'Only a campus admin can delete a receipt.');
    try {
      await db.transaction(async (trx) => {
        const row = await scoped(trx('canteen_bookings'), req.user, 'team_id')
          .where({ id })
          .whereNull('deleted_at')
          .forUpdate()
          .first();
        if (!row) throw notFound(BOOKING_NOT_FOUND);
        await assertRemovalKeepsDepositsValid(trx, row.team_id, 'canteen', { canteen_booking_id: id });
        await trx('canteen_bookings')
          .where({ id })
          .update({ deleted_at: trx.fn.now(), deleted_by: req.user.id, delete_reason: reason.trim() });
        await trx.raw('SELECT delete_canteen_booking_payment(?)', [id]);
        await audit(trx, {
          req,
          action: 'canteen_booking_deleted',
          entityType: 'canteen_booking',
          entityId: id,
          before: {
            number: row.number,
            owner: row.owner_name,
            bills: row.bills_summary,
            totalPaisa: Number(row.total_paisa),
            payment: row.method,
          },
          details: { reason: reason.trim() },
        });
      });
    } catch (err) {
      if (/canteen_cash_handed_over/.test(err.message)) {
        throw conflict(
          'The cash of this receipt was already handed to the accountant, so it cannot be deleted here. Please speak to the accountant first.',
        );
      }
      throw err;
    }
  }

  // A receipt's own files (the bill of one line, or the transfer picture). The admin may also open them for a
  // deleted receipt (audit); everybody else only for receipts that are not deleted.
  async function ownFilesRow(user, id) {
    const q = ownOnly(scoped(db('canteen_bookings'), user, 'team_id'), user, 'created_by').where({ id });
    if (user.role !== ROLES.CAMPUS_ADMIN) q.whereNull('deleted_at');
    const row = await q.first('id', 'team_id', 'proof_file', 'proof_mime');
    if (!row) throw notFound(BOOKING_NOT_FOUND);
    assertSameTeam(user, row.team_id, BOOKING_NOT_FOUND);
    return row;
  }

  async function getBill(user, id, lineNo) {
    await ownFilesRow(user, id);
    const line = await db('canteen_booking_lines').where({ booking_id: id, line_no: lineNo }).first();
    if (!line) throw notFound('We could not find that bill.');
    return { file: line.bill_file, mime: line.bill_mime };
  }

  async function getProof(user, id) {
    const row = await ownFilesRow(user, id);
    if (!row.proof_file) throw notFound('We could not find that payment picture.');
    return { file: row.proof_file, mime: row.proof_mime };
  }

  return {
    listCanteens,
    saveCanteen,
    deleteCanteen,
    listDeletedCanteens,
    createBooking,
    getBooking,
    listBookings,
    exportBookings,
    listTakers,
    listDeletedBookings,
    paidLines,
    monthly,
    deleteBooking,
    getBill,
    getProof,
  };
}
