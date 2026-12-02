// Module "Short Courses": the course list (each campus admin's own), bookings and their receipts.
// Everything is scoped to the team (a campus admin and their staff); staff see only their own bookings.
import { PAYMENT_METHODS, ROLES, formatPaisa, bankReferenceKey } from '@skans/shared';
import { PG_UNIQUE_VIOLATION, badRequest, conflict, forbidden, notFound } from '../errors.js';
import { assertSameTeam, scoped } from '../middleware/scope.js';
import { checkedByTaker } from './accounting.js';
import { audit } from './audit.js';
import { assertRemovalKeepsDepositsValid } from './deposits.js';
import { removeProof, saveProof } from './uploads.js';

const BOOKING_NOT_FOUND = 'We could not find that booking.';
const COURSE_NOT_FOUND = 'We could not find that course.';
const escapeLike = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const nameKey = (name) => name.trim().replace(/\s+/g, ' ').toLowerCase();
const cleanName = (name) => name.trim().replace(/\s+/g, ' ');
export const formatShortNumber = (seq) => `SC-${String(seq).padStart(6, '0')}`;

const counter = (user) => {
  if (![ROLES.STAFF, ROLES.CAMPUS_ADMIN].includes(user.role)) throw forbidden();
};
const adminOnly = (user, message) => {
  if (user.role !== ROLES.CAMPUS_ADMIN) throw forbidden(message ?? 'Only a campus admin can do this.');
};
// Counter staff see only the bookings they took; admins their team; the accountant everything.
const ownOnly = (q, user, column) => (user.role === ROLES.STAFF ? q.where(column, user.id) : q);

const courseView = (c) => ({
  id: c.id,
  name: c.name,
  pricePaisa: Number(c.price_paisa),
  discountPaisa: c.discount_paisa == null ? null : Number(c.discount_paisa),
  active: c.active,
});

const duplicateReference = () => {
  const message = 'This bank reference number has already been used. Please check the number.';
  return conflict(message, { 'payment.reference': message });
};

const lineView = (l) => ({
  courseId: l.course_id,
  courseName: l.course_name,
  pricePaisa: Number(l.price_paisa),
  discountPaisa: Number(l.discount_paisa),
  amountPaisa: Number(l.amount_paisa),
});

const bookingView = (b, lines = []) => ({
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
  student: { name: b.student_name, fatherName: b.father_name, dob: b.dob, mobile: b.mobile, address: b.address },
  // `course` is the first course (all course names joined, for lists); `lines` has every course with its price.
  course: { id: b.course_id, name: b.course_name },
  lines: lines.map(lineView),
  pricePaisa: Number(b.price_paisa),
  discountPaisa: Number(b.discount_paisa),
  totalPaisa: Number(b.total_paisa),
  payment: { method: b.method, reference: b.reference, hasProof: Boolean(b.proof_file) },
  staffName: b.staff_name,
  takenById: b.created_by,
  editCount: b.edit_count,
});

export function createShortCourseService(db) {
  // ---------- courses ----------
  async function listCourses(user, { all = false } = {}) {
    const q = scoped(db('short_courses'), user, 'team_id').whereNull('deleted_at').orderBy('name');
    if (!all || user.role !== ROLES.CAMPUS_ADMIN) q.where('active', true);
    return (await q).map(courseView);
  }

  async function saveCourse(req, input, id) {
    adminOnly(req.user, 'Only a campus admin can add or change courses.');
    const row = {
      name: cleanName(input.name),
      name_key: nameKey(input.name),
      price_paisa: input.pricePaisa,
      discount_paisa: input.discountPaisa ?? null,
      active: input.active,
    };
    try {
      return await db.transaction(async (trx) => {
        let before = null;
        let saved;
        if (id) {
          before = await scoped(trx('short_courses'), req.user, 'team_id')
            .where({ id })
            .whereNull('deleted_at')
            .forUpdate()
            .first();
          if (!before) throw notFound(COURSE_NOT_FOUND);
          [saved] = await trx('short_courses')
            .where({ id })
            .update({ ...row, updated_at: trx.fn.now() })
            .returning('*');
        } else {
          [saved] = await trx('short_courses')
            .insert({ ...row, team_id: req.user.teamId, created_by: req.user.id })
            .returning('*');
        }
        await audit(trx, {
          req,
          action: id ? 'short_course_changed' : 'short_course_created',
          entityType: 'short_course',
          entityId: saved.id,
          before: before && courseView(before),
          after: courseView(saved),
        });
        return courseView(saved);
      });
    } catch (err) {
      if (err.code === PG_UNIQUE_VIOLATION) {
        const message = 'You already have a course with this name.';
        throw conflict(message, { name: message });
      }
      throw err;
    }
  }

  // ---------- bookings ----------
  const baseBookings = (q, user) =>
    ownOnly(scoped(q('short_bookings as b'), user, 'b.team_id'), user, 'b.created_by')
      .join('campuses as c', 'c.id', 'b.campus_id')
      .join('users as u', 'u.id', 'b.created_by')
      .whereNull('b.deleted_at');

  const bookingColumns = (q) => [
    'b.*',
    q.raw("to_char(b.dob, 'YYYY-MM-DD') AS dob"),
    'c.code as campus_code',
    'c.name as campus_name',
    'c.address as campus_address',
    'c.phones as campus_phones',
    'u.full_name as staff_name',
  ];

  async function createBooking(req, input, proofFile) {
    const user = req.user;
    counter(user);
    const replay = await db('short_bookings')
      .where({ created_by: user.id, idempotency_key: input.idempotencyKey })
      .first('id');
    if (replay) return { bookingId: replay.id, replayed: true };

    // Each line is one course of this team's own list; the same course cannot be on the receipt twice.
    const ids = input.lines.map((l) => l.courseId);
    if (new Set(ids).size !== ids.length) {
      throw badRequest('Choose each course only once on a receipt.', { lines: 'Choose each course only once.' });
    }
    const found = await scoped(db('short_courses'), user, 'team_id')
      .whereIn('id', ids)
      .where({ active: true })
      .whereNull('deleted_at');
    const lines = input.lines.map((l, i) => {
      const course = found.find((c) => c.id === l.courseId);
      if (!course) {
        throw badRequest('Choose the short course.', { [`lines.${i}.courseId`]: 'Choose the short course.' });
      }
      if (l.applyDiscount && course.discount_paisa == null) {
        const message = 'This course has no approved discount.';
        throw badRequest(message, { [`lines.${i}.applyDiscount`]: message });
      }
      const price = Number(course.price_paisa);
      const discount = l.applyDiscount ? Number(course.discount_paisa) : 0;
      return { course, price, discount, amount: price - discount };
    });
    const price = lines.reduce((t, l) => t + l.price, 0);
    const discount = lines.reduce((t, l) => t + l.discount, 0);
    const total = price - discount;
    const courseNames = lines.map((l) => l.course.name).join(', ');
    if (input.expectedTotalPaisa != null && input.expectedTotalPaisa !== total) {
      throw conflict(
        `A course price has just been changed. The fee is now ${formatPaisa(total)}. Please check the amount with the student and save again.`,
        { rates: 'changed' },
      );
    }

    const isTransfer = input.payment.method === PAYMENT_METHODS.BANK_TRANSFER;
    if (isTransfer && !proofFile) {
      const message = 'Attach a photo or screenshot of the bank transfer.';
      throw badRequest(message, { proof: message });
    }
    const referenceKey = (isTransfer && bankReferenceKey(input.payment.reference)) || null;
    if (referenceKey) {
      const usedHere = await db('short_bookings').where({ reference_key: referenceKey }).first('id');
      const usedInBooks = await db('payments')
        .where({ method: PAYMENT_METHODS.BANK_TRANSFER, reference_key: referenceKey })
        .first('id');
      if (usedHere || usedInBooks) throw duplicateReference();
    }

    const proof = isTransfer ? await saveProof(proofFile) : null;
    const s = input.student;
    try {
      const id = await db.transaction(async (trx) => {
        await trx.raw('INSERT INTO campus_order_counters (campus_id) VALUES (?) ON CONFLICT DO NOTHING', [
          user.campusId,
        ]);
        const { rows } = await trx.raw(
          'UPDATE campus_order_counters SET last_short_number = last_short_number + 1 WHERE campus_id = ? RETURNING last_short_number',
          [user.campusId],
        );
        const seq = rows[0].last_short_number;
        const [booking] = await trx('short_bookings')
          .insert({
            campus_id: user.campusId,
            team_id: user.teamId,
            seq,
            number: formatShortNumber(seq),
            student_name: cleanName(s.name),
            father_name: cleanName(s.fatherName),
            dob: s.dob,
            mobile: s.mobile,
            address: cleanName(s.address),
            course_id: lines[0].course.id,
            course_name: courseNames,
            price_paisa: price,
            discount_paisa: discount,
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
        await trx('short_booking_lines').insert(
          lines.map((l, i) => ({
            booking_id: booking.id,
            line_no: i + 1,
            course_id: l.course.id,
            course_name: l.course.name,
            price_paisa: l.price,
            discount_paisa: l.discount,
            amount_paisa: l.amount,
          })),
        );
        // The payment goes into the same money records as Book Sales, tagged with this module, so the cash,
        // bank transfer and deposit pages see it. The person taking it has checked it (owner decision 31 Oct 2026).
        await trx('payments').insert({
          short_booking_id: booking.id,
          module_key: 'short',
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
          action: 'short_booking_created',
          entityType: 'short_booking',
          entityId: booking.id,
          after: {
            number: formatShortNumber(seq),
            courses: lines.map((l) => ({ name: l.course.name, pricePaisa: l.price, discountPaisa: l.discount })),
            pricePaisa: price,
            discountPaisa: discount,
            totalPaisa: total,
            payment: input.payment.method,
          },
        });
        return booking.id;
      });
      return { bookingId: id, replayed: false };
    } catch (err) {
      await removeProof(proof?.file);
      if (err.code === PG_UNIQUE_VIOLATION && err.constraint === 'short_bookings_created_by_idempotency_key_unique') {
        const first = await db('short_bookings')
          .where({ created_by: user.id, idempotency_key: input.idempotencyKey })
          .first('id');
        return { bookingId: first.id, replayed: true };
      }
      if (
        err.code === PG_UNIQUE_VIOLATION &&
        ['short_bookings_unique_reference', 'payments_unique_bank_reference'].includes(err.constraint)
      ) {
        throw duplicateReference();
      }
      throw err;
    }
  }

  async function getBooking(user, id) {
    const row = await baseBookings(db, user).where('b.id', id).first(bookingColumns(db));
    if (!row) throw notFound(BOOKING_NOT_FOUND);
    assertSameTeam(user, row.team_id, BOOKING_NOT_FOUND);
    const lines = await db('short_booking_lines').where({ booking_id: id }).orderBy('line_no');
    return bookingView(row, lines);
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
        w.whereILike('b.student_name', like)
          .orWhereILike('b.father_name', like)
          .orWhereILike('b.course_name', like)
          .orWhereILike('b.number', like);
        if (/^\+?\d{3,15}$/.test(digits)) w.orWhere('b.mobile', 'like', `%${escapeLike(digits)}%`);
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
      .select(bookingColumns(db));
    const lineRows = rows.length
      ? await db('short_booking_lines')
          .whereIn(
            'booking_id',
            rows.map((r) => r.id),
          )
          .orderBy('line_no')
      : [];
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
      .select(bookingColumns(db));
    const kept = rows.slice(0, EXPORT_LIMIT);
    return { truncated: rows.length > EXPORT_LIMIT, items: kept.map((r) => bookingView(r)) };
  }

  // The people whose bookings can be chosen in "Taken by" (own team only; staff see only themselves).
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

  // The admin deletes a course: it disappears for staff and from the normal list, but it is kept (with who
  // deleted it and when) in the "Deleted" list for audit. Old receipts keep its name.
  async function deleteCourse(req, id) {
    adminOnly(req.user, 'Only a campus admin can delete a course.');
    await db.transaction(async (trx) => {
      const item = await scoped(trx('short_courses'), req.user, 'team_id')
        .where({ id })
        .whereNull('deleted_at')
        .forUpdate()
        .first();
      if (!item) throw notFound(COURSE_NOT_FOUND);
      await trx('short_courses').where({ id }).update({ deleted_at: trx.fn.now(), deleted_by: req.user.id });
      await audit(trx, {
        req,
        action: 'short_course_deleted',
        entityType: 'short_course',
        entityId: id,
        before: courseView(item),
      });
    });
  }

  async function listDeletedCourses(user) {
    adminOnly(user, 'Only a campus admin can see deleted courses.');
    const rows = await scoped(db('short_courses as p'), user, 'p.team_id')
      .join('users as d', 'd.id', 'p.deleted_by')
      .whereNotNull('p.deleted_at')
      .orderBy('p.deleted_at', 'desc')
      .select('p.*', 'd.full_name as deleted_by_name');
    return rows.map((r) => ({ ...courseView(r), deletedAt: r.deleted_at, deletedByName: r.deleted_by_name }));
  }
  // Deleted bookings (campus admin only), newest deletion first: kept for audit, never in money pages.
  async function listDeletedBookings(user, { q = '', page, pageSize, from, to, campusId }) {
    const base = scoped(db('short_bookings as b'), user, 'b.team_id')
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
          .whereILike('b.student_name', like)
          .orWhereILike('b.course_name', like)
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
      .select(...bookingColumns(db), 'd.full_name as deleted_by_name');
    return {
      total: Number(count),
      page,
      pageSize,
      items: rows.map((r) => ({
        ...bookingView(r),
        deletedAt: r.deleted_at,
        deletedByName: r.deleted_by_name,
        deleteReason: r.delete_reason,
      })),
    };
  }
  // Staff may fix the student's details. The course, the amount and the payment never change.
  async function editBooking(req, id, input) {
    counter(req.user);
    await db.transaction(async (trx) => {
      const row = await ownOnly(scoped(trx('short_bookings'), req.user, 'team_id'), req.user, 'created_by')
        .where({ id })
        .whereNull('deleted_at')
        .forUpdate()
        .first();
      if (!row) throw notFound(BOOKING_NOT_FOUND);
      const s = input.student;
      const next = {
        student_name: cleanName(s.name),
        father_name: cleanName(s.fatherName),
        dob: s.dob,
        mobile: s.mobile,
        address: cleanName(s.address),
      };
      const dobOld = new Date(row.dob).toISOString().slice(0, 10);
      const same =
        row.student_name === next.student_name &&
        row.father_name === next.father_name &&
        dobOld === s.dob &&
        row.mobile === next.mobile &&
        row.address === next.address;
      if (same) throw badRequest('Nothing was changed.');
      await trx('short_bookings')
        .where({ id })
        .update({ ...next, edit_count: row.edit_count + 1, updated_at: trx.fn.now() });
      await audit(trx, {
        req,
        action: 'short_booking_edited',
        entityType: 'short_booking',
        entityId: id,
        before: {
          name: row.student_name,
          fatherName: row.father_name,
          dob: dobOld,
          mobile: row.mobile,
          address: row.address,
        },
        after: {
          name: next.student_name,
          fatherName: next.father_name,
          dob: s.dob,
          mobile: next.mobile,
          address: next.address,
        },
        details: { number: row.number },
      });
    });
    return getBooking(req.user, id);
  }

  // Only the admin, with a written reason. The booking disappears from lists; the note stays in the history.
  async function deleteBooking(req, id, { reason }) {
    adminOnly(req.user, 'Only a campus admin can delete a booking.');
    try {
      await removeBooking(req, id, reason);
    } catch (err) {
      if (/short_cash_handed_over/.test(err.message)) {
        throw conflict(
          'The cash of this booking was already handed to the accountant, so it cannot be deleted here. Please speak to the accountant first.',
        );
      }
      throw err;
    }
  }

  async function removeBooking(req, id, reason) {
    await db.transaction(async (trx) => {
      const row = await scoped(trx('short_bookings'), req.user, 'team_id')
        .where({ id })
        .whereNull('deleted_at')
        .forUpdate()
        .first();
      if (!row) throw notFound(BOOKING_NOT_FOUND);
      await assertRemovalKeepsDepositsValid(trx, row.team_id, 'short', { short_booking_id: id });
      await trx('short_bookings')
        .where({ id })
        .update({ deleted_at: trx.fn.now(), deleted_by: req.user.id, delete_reason: reason.trim() });
      await trx.raw('SELECT delete_short_booking_payment(?)', [id]);
      await audit(trx, {
        req,
        action: 'short_booking_deleted',
        entityType: 'short_booking',
        entityId: id,
        before: {
          number: row.number,
          student: row.student_name,
          course: row.course_name,
          totalPaisa: Number(row.total_paisa),
          payment: row.method,
        },
        details: { reason: reason.trim() },
      });
    });
  }

  // A returning student is found by mobile number (inside the team's own bookings).
  async function lookupStudent(user, mobile) {
    counter(user);
    const row = await scoped(db('short_bookings'), user, 'team_id')
      .where({ mobile })
      .whereNull('deleted_at')
      .orderBy('id', 'desc')
      .first('student_name', 'father_name', 'address', db.raw("to_char(dob, 'YYYY-MM-DD') AS dob"), 'mobile');
    if (!row) return null;
    return {
      name: row.student_name,
      fatherName: row.father_name,
      dob: row.dob,
      address: row.address,
      mobile: row.mobile,
    };
  }

  async function getProof(user, id) {
    const row = await ownOnly(scoped(db('short_bookings'), user, 'team_id'), user, 'created_by')
      .where({ id })
      .whereNull('deleted_at')
      .first('proof_file', 'proof_mime', 'team_id');
    if (!row?.proof_file) throw notFound('We could not find that payment picture.');
    assertSameTeam(user, row.team_id);
    return { file: row.proof_file, mime: row.proof_mime };
  }

  return {
    listCourses,
    saveCourse,
    deleteCourse,
    listDeletedCourses,
    listDeletedBookings,
    createBooking,
    getBooking,
    listBookings,
    exportBookings,
    listTakers,
    editBooking,
    deleteBooking,
    lookupStudent,
    getProof,
  };
}
