// Module "Scrap Sale": the campus sells scrap to a buyer. A sale has the buyer's name, one or more items (an item
// name and its price each) and the PDF of the mail attachment (required, kept in the system). Everything is scoped
// to the team (a campus admin and their staff); staff see only their own sales. Nothing is edited after saving: only
// the admin can delete, with a reason, and the sale moves to a Deleted list.
import { PAYMENT_METHODS, ROLES, bankReferenceKey } from '@skans/shared';
import { PG_UNIQUE_VIOLATION, badRequest, conflict, forbidden, notFound } from '../errors.js';
import { assertSameTeam, scoped } from '../middleware/scope.js';
import { checkedByTaker } from './accounting.js';
import { audit } from './audit.js';
import { assertRemovalKeepsDepositsValid } from './deposits.js';
import { removeMail, removeProof, saveMail, saveProof } from './uploads.js';

const SALE_NOT_FOUND = 'We could not find that sale.';
const escapeLike = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const cleanName = (name) => name.trim().replace(/\s+/g, ' ');
export const formatScrapNumber = (seq) => `SS-${String(seq).padStart(6, '0')}`;

const counter = (user) => {
  if (![ROLES.STAFF, ROLES.CAMPUS_ADMIN].includes(user.role)) throw forbidden();
};
const adminOnly = (user, message) => {
  if (user.role !== ROLES.CAMPUS_ADMIN) throw forbidden(message ?? 'Only a campus admin can do this.');
};
// Counter staff see only the sales they made; admins their team; the accountant everything.
const ownOnly = (q, user, column) => (user.role === ROLES.STAFF ? q.where(column, user.id) : q);

const duplicateReference = () => {
  const message = 'This bank reference number has already been used. Please check the number.';
  return conflict(message, { 'payment.reference': message });
};

const lineView = (l) => ({ lineNo: l.line_no, itemName: l.item_name, amountPaisa: Number(l.amount_paisa) });

const bookingView = (b, lines = []) => ({
  kind: 'scrap',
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
  buyer: { name: b.buyer_name },
  items: { summary: b.items_summary },
  lines: lines.map(lineView),
  totalPaisa: Number(b.total_paisa),
  payment: { method: b.method, reference: b.reference, hasProof: Boolean(b.proof_file) },
  staffName: b.staff_name,
  takenById: b.created_by,
});

export function createScrapService(db) {
  const baseBookings = (q, user) =>
    ownOnly(scoped(q('scrap_bookings as b'), user, 'b.team_id'), user, 'b.created_by')
      .join('campuses as c', 'c.id', 'b.campus_id')
      .join('users as u', 'u.id', 'b.created_by')
      .whereNull('b.deleted_at');

  const bookingColumns = () => [
    'b.*',
    'c.code as campus_code',
    'c.name as campus_name',
    'c.address as campus_address',
    'c.phones as campus_phones',
    'u.full_name as staff_name',
  ];

  const linesOf = (ids) => (ids.length ? db('scrap_booking_lines').whereIn('booking_id', ids).orderBy('line_no') : []);

  // files: { mail: file, proof?: file }
  async function createBooking(req, input, files = {}) {
    const user = req.user;
    counter(user);
    const replay = await db('scrap_bookings')
      .where({ created_by: user.id, idempotency_key: input.idempotencyKey })
      .first('id');
    if (replay) return { bookingId: replay.id, replayed: true };

    if (!files.mail) {
      const message = 'Attach the PDF of the mail attachment.';
      throw badRequest(message, { mail: message });
    }
    const total = input.lines.reduce((t, l) => t + l.amountPaisa, 0);
    const names = input.lines.map((l) => cleanName(l.itemName));
    const summary = names.join(', ');

    const isTransfer = input.payment.method === PAYMENT_METHODS.BANK_TRANSFER;
    if (isTransfer && !files.proof) {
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
    let mail = null;
    let proof = null;
    try {
      mail = await saveMail(files.mail);
      proof = isTransfer ? await saveProof(files.proof) : null;
    } catch (err) {
      await removeMail(mail?.file);
      throw err;
    }
    try {
      const id = await db.transaction(async (trx) => {
        await trx.raw('INSERT INTO campus_order_counters (campus_id) VALUES (?) ON CONFLICT DO NOTHING', [
          user.campusId,
        ]);
        const { rows } = await trx.raw(
          'UPDATE campus_order_counters SET last_scrap_number = last_scrap_number + 1 WHERE campus_id = ? RETURNING last_scrap_number',
          [user.campusId],
        );
        const seq = rows[0].last_scrap_number;
        const [booking] = await trx('scrap_bookings')
          .insert({
            campus_id: user.campusId,
            team_id: user.teamId,
            seq,
            number: formatScrapNumber(seq),
            buyer_name: cleanName(input.buyerName),
            items_summary: summary,
            total_paisa: total,
            method: input.payment.method,
            reference: isTransfer ? input.payment.reference : null,
            reference_key: referenceKey,
            proof_file: proof?.file ?? null,
            proof_mime: proof?.mime ?? null,
            mail_file: mail.file,
            created_by: user.id,
            idempotency_key: input.idempotencyKey,
          })
          .returning('id');
        await trx('scrap_booking_lines').insert(
          input.lines.map((l, i) => ({
            booking_id: booking.id,
            line_no: i + 1,
            item_name: names[i],
            amount_paisa: l.amountPaisa,
          })),
        );
        // The payment goes into the same money records as the other modules, tagged with this module. The
        // person taking it has checked it (owner decision 31 Oct 2026).
        await trx('payments').insert({
          scrap_booking_id: booking.id,
          module_key: 'scrap',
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
          action: 'scrap_booking_created',
          entityType: 'scrap_booking',
          entityId: booking.id,
          after: {
            number: formatScrapNumber(seq),
            buyer: cleanName(input.buyerName),
            items: input.lines.map((l, i) => ({ name: names[i], amountPaisa: l.amountPaisa })),
            totalPaisa: total,
            payment: input.payment.method,
          },
        });
        return booking.id;
      });
      return { bookingId: id, replayed: false };
    } catch (err) {
      await Promise.all([removeMail(mail.file), removeProof(proof?.file)]);
      if (err.code === PG_UNIQUE_VIOLATION && err.constraint === 'scrap_bookings_created_by_idempotency_key_unique') {
        const first = await db('scrap_bookings')
          .where({ created_by: user.id, idempotency_key: input.idempotencyKey })
          .first('id');
        return { bookingId: first.id, replayed: true };
      }
      if (
        err.code === PG_UNIQUE_VIOLATION &&
        ['scrap_bookings_unique_reference', 'payments_unique_bank_reference'].includes(err.constraint)
      ) {
        throw duplicateReference();
      }
      throw err;
    }
  }

  async function getBooking(user, id) {
    const row = await baseBookings(db, user).where('b.id', id).first(bookingColumns());
    if (!row) throw notFound(SALE_NOT_FOUND);
    assertSameTeam(user, row.team_id, SALE_NOT_FOUND);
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
        w.whereILike('b.buyer_name', like).orWhereILike('b.items_summary', like).orWhereILike('b.number', like);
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

  // The people whose sales can be chosen in "Taken by" (own team only; staff see only themselves).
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

  // Item names the team used before, most used first: suggestions while typing (nothing to keep up to date).
  async function itemSuggestions(user, { q = '' }) {
    counter(user);
    const query = scoped(db('scrap_booking_lines as l'), user, 'b.team_id')
      .join('scrap_bookings as b', 'b.id', 'l.booking_id')
      .whereNull('b.deleted_at')
      .groupBy('l.item_name')
      .orderByRaw('count(*) DESC')
      .orderBy('l.item_name')
      .limit(8);
    if (q) query.whereILike('l.item_name', `%${escapeLike(q)}%`);
    return (await query.select('l.item_name')).map((r) => r.item_name);
  }

  // Deleted sales (campus admin only), newest deletion first: kept for audit, never in money pages.
  async function listDeletedBookings(user, { q = '', page, pageSize, from, to, campusId }) {
    const base = scoped(db('scrap_bookings as b'), user, 'b.team_id')
      .join('campuses as c', 'c.id', 'b.campus_id')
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
          .whereILike('b.buyer_name', like)
          .orWhereILike('b.items_summary', like)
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

  // Only the admin, with a written reason. The sale disappears from lists; the note stays in the history, and its
  // PDF is kept so the admin can still open it under "Deleted".
  async function deleteBooking(req, id, { reason }) {
    adminOnly(req.user, 'Only a campus admin can delete a sale.');
    try {
      await db.transaction(async (trx) => {
        const row = await scoped(trx('scrap_bookings'), req.user, 'team_id')
          .where({ id })
          .whereNull('deleted_at')
          .forUpdate()
          .first();
        if (!row) throw notFound(SALE_NOT_FOUND);
        await assertRemovalKeepsDepositsValid(trx, row.team_id, 'scrap', { scrap_booking_id: id });
        await trx('scrap_bookings')
          .where({ id })
          .update({ deleted_at: trx.fn.now(), deleted_by: req.user.id, delete_reason: reason.trim() });
        await trx.raw('SELECT delete_scrap_booking_payment(?)', [id]);
        await audit(trx, {
          req,
          action: 'scrap_booking_deleted',
          entityType: 'scrap_booking',
          entityId: id,
          before: {
            number: row.number,
            buyer: row.buyer_name,
            items: row.items_summary,
            totalPaisa: Number(row.total_paisa),
            payment: row.method,
          },
          details: { reason: reason.trim() },
        });
      });
    } catch (err) {
      if (/scrap_cash_handed_over/.test(err.message)) {
        throw conflict(
          'The cash of this sale was already handed to the accountant, so it cannot be deleted here. Please speak to the accountant first.',
        );
      }
      throw err;
    }
  }

  // A sale's own files (the mail PDF, or the transfer picture). The admin may also open them for a deleted sale
  // (audit); everybody else only for sales that are not deleted.
  async function ownFilesRow(user, id) {
    const q = ownOnly(scoped(db('scrap_bookings'), user, 'team_id'), user, 'created_by').where({ id });
    if (user.role !== ROLES.CAMPUS_ADMIN) q.whereNull('deleted_at');
    const row = await q.first('id', 'team_id', 'mail_file', 'proof_file', 'proof_mime');
    if (!row) throw notFound(SALE_NOT_FOUND);
    assertSameTeam(user, row.team_id, SALE_NOT_FOUND);
    return row;
  }

  async function getMail(user, id) {
    const row = await ownFilesRow(user, id);
    return { file: row.mail_file, mime: 'application/pdf' };
  }

  async function getProof(user, id) {
    const row = await ownFilesRow(user, id);
    if (!row.proof_file) throw notFound('We could not find that payment picture.');
    return { file: row.proof_file, mime: row.proof_mime };
  }

  return {
    createBooking,
    getBooking,
    listBookings,
    exportBookings,
    listTakers,
    itemSuggestions,
    listDeletedBookings,
    deleteBooking,
    getMail,
    getProof,
  };
}
