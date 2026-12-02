import {
  LINE_STATUS,
  PAYMENT_METHODS,
  ROLES,
  formatPaisa,
  multiplyPaisa,
  roundUpToStep,
  parsePageRanges,
  priceLine,
  bankReferenceKey,
} from '@skans/shared';
import { PG_UNIQUE_VIOLATION, badRequest, conflict, forbidden, notFound } from '../errors.js';
import { assertSameTeam, scoped } from '../middleware/scope.js';
import { checkedByTaker } from './accounting.js';
import { audit } from './audit.js';
import { assertDeletionKeepsDepositsValid } from './deposits.js';
import { removeProof, saveProof } from './uploads.js';

const ORDER_NOT_FOUND = 'We could not find that order.';
const LOCKED_STATUSES = new Set([LINE_STATUS.DELIVERED, LINE_STATUS.HANDED_OVER]);

export const formatOrderNumber = (campusCode, seq) => `${campusCode}-${String(seq).padStart(6, '0')}`;
const cleanTitle = (title) => title.trim().replace(/\s+/g, ' ');
const escapeLike = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

function parseLinePages(line, index) {
  const parsed = parsePageRanges(line.pageRanges, { totalPages: line.bookTotalPages ?? undefined });
  if (!parsed.ok) throw badRequest(parsed.error, { [`lines.${index}.pageRanges`]: parsed.error });
  return parsed;
}

async function findOrCreateBook(trx, { courseCode, title, bookTotalPages }, userId) {
  // One course code is one book (owner decision 5 Nov 2026). The lock stops two people adding the same code at once.
  await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`book:${courseCode}`]);
  const existing = await trx('books')
    .where({ course_code: courseCode })
    .whereNull('merged_into_id')
    .orderBy('id')
    .first();
  if (existing) return existing;
  const clean = cleanTitle(title);
  const [created] = await trx('books')
    .insert({ course_code: courseCode, title: clean, total_pages: bookTotalPages ?? null, created_by: userId })
    .returning('*');
  await audit(trx, {
    actor: { id: userId },
    action: 'book_created',
    entityType: 'book',
    entityId: created.id,
    after: { courseCode, title: clean },
  });
  return created;
}

// The phone is optional: leaving it empty never wipes a number the student already gave.
async function upsertStudent(trx, req, { vuId, name, phone: givenPhone }) {
  const existing = await trx('students').where({ vu_id: vuId }).forUpdate().first();
  const phone = givenPhone ?? existing?.phone ?? null;
  if (!existing) {
    const { rows } = await trx.raw(
      'INSERT INTO students (vu_id, name, phone, created_by) VALUES (?, ?, ?, ?) ON CONFLICT (vu_id) DO NOTHING RETURNING *',
      [vuId, name, phone, req.user.id],
    );
    if (rows[0]) return rows[0];
    return upsertStudent(trx, req, { vuId, name, phone: givenPhone });
  }
  if (existing.name === name && existing.phone === phone) return existing;
  const [updated] = await trx('students')
    .where({ id: existing.id })
    .update({ name, phone, updated_at: trx.fn.now() })
    .returning('*');
  await audit(trx, {
    req,
    action: 'student_updated',
    entityType: 'student',
    entityId: existing.id,
    before: { name: existing.name, phone: existing.phone },
    after: { name, phone },
  });
  return updated;
}

async function nextOrderSeq(trx, campusId) {
  await trx.raw('INSERT INTO campus_order_counters (campus_id) VALUES (?) ON CONFLICT DO NOTHING', [campusId]);
  const { rows } = await trx.raw(
    'UPDATE campus_order_counters SET last_number = last_number + 1 WHERE campus_id = ? RETURNING last_number',
    [campusId],
  );
  return rows[0].last_number;
}

export function createOrderService(db) {
  async function createOrder(req, input, proofFile) {
    const user = req.user;
    if (![ROLES.STAFF, ROLES.CAMPUS_ADMIN].includes(user.role)) throw forbidden();

    // Same button pressed twice (or a retry after a network hiccup): return the first order.
    const replay = await db('orders').where({ created_by: user.id, idempotency_key: input.idempotencyKey }).first('id');
    if (replay) return { orderId: replay.id, replayed: true };

    const parsed = input.lines.map(parseLinePages);
    if (input.lines.some((l) => l.overrideAmountPaisa != null) && user.role !== ROLES.CAMPUS_ADMIN) {
      throw forbidden('Only a campus admin can change a price.');
    }
    const isTransfer = input.payment.method === PAYMENT_METHODS.BANK_TRANSFER;
    if (isTransfer && !proofFile) {
      const message = 'Attach a photo or screenshot of the bank transfer.';
      throw badRequest(message, { proof: message });
    }
    const referenceKey = (isTransfer && bankReferenceKey(input.payment.reference)) || null;
    if (referenceKey) {
      const used = await db('payments')
        .where({ method: PAYMENT_METHODS.BANK_TRANSFER, reference_key: referenceKey })
        .first('id');
      if (used) throw duplicateReference();
    }

    const proof = isTransfer ? await saveProof(proofFile) : null;
    try {
      const orderId = await db.transaction(async (trx) => {
        const settings = await trx('settings').where({ id: 1 }).first();
        const priced = input.lines.map((line, i) => {
          const result = priceLine({
            pageCount: parsed[i].pageCount,
            studentRatePaisa: settings.student_rate_paisa,
            vendorRatePaisa: settings.vendor_rate_paisa,
            overrideAmountPaisa: line.overrideAmountPaisa ?? null,
          });
          if (!result.ok) throw badRequest(result.error, { [`lines.${i}.overrideAmountPaisa`]: result.error });
          return result;
        });
        const exactPaisa = priced.reduce((s, p) => s + p.amountPaisa, 0);
        const totalPaisa = roundUpToStep(exactPaisa); // the student pays whole Rs 10
        if (input.expectedTotalPaisa != null && input.expectedTotalPaisa !== totalPaisa) {
          throw conflict(
            `The price per page has just been changed to ${formatPaisa(settings.student_rate_paisa)}. The total is now ${formatPaisa(totalPaisa)}. Please check the amount with the student and save again.`,
            { rates: 'changed' },
          );
        }
        const vendorCostPaisa = priced.reduce((s, p) => s + p.vendorCostPaisa, 0);
        const totalPages = parsed.reduce((s, p) => s + p.pageCount, 0);

        const student = await upsertStudent(trx, req, input.student);
        const books = [];
        for (const line of input.lines) books.push(await findOrCreateBook(trx, line, user.id));

        const seq = await nextOrderSeq(trx, user.campusId);
        const orderNumber = formatOrderNumber(user.campusCode, seq);
        const [order] = await trx('orders')
          .insert({
            campus_id: user.campusId,
            team_id: user.teamId,
            order_seq: seq,
            order_number: orderNumber,
            student_id: student.id,
            student_name: input.student.name,
            student_phone: student.phone,
            total_pages: totalPages,
            total_paisa: totalPaisa,
            rounding_paisa: totalPaisa - exactPaisa,
            vendor_cost_paisa: vendorCostPaisa,
            has_price_override: priced.some((p) => p.overridden),
            idempotency_key: input.idempotencyKey,
            created_by: user.id,
          })
          .returning(['id']);

        await trx('order_lines').insert(
          input.lines.map((line, i) => ({
            order_id: order.id,
            line_no: i + 1,
            book_id: books[i].id,
            course_code: books[i].course_code,
            title: books[i].title,
            page_ranges: parsed[i].normalized,
            page_count: parsed[i].pageCount,
            book_total_pages: line.bookTotalPages ?? null,
            student_rate_paisa: settings.student_rate_paisa,
            standard_amount_paisa: priced[i].standardAmountPaisa,
            amount_paisa: priced[i].amountPaisa,
            vendor_rate_paisa: settings.vendor_rate_paisa,
            vendor_cost_paisa: priced[i].vendorCostPaisa,
            ...(priced[i].overridden && {
              override_original_paisa: priced[i].standardAmountPaisa,
              override_new_paisa: priced[i].amountPaisa,
              override_reason: line.overrideReason.trim(),
              override_by: user.id,
              override_at: trx.fn.now(),
            }),
          })),
        );

        await trx('payments').insert({
          order_id: order.id,
          campus_id: user.campusId,
          team_id: user.teamId,
          method: input.payment.method,
          amount_paisa: totalPaisa,
          reference: referenceKey ? input.payment.reference : null,
          reference_key: referenceKey,
          proof_file: proof?.file ?? null,
          proof_mime: proof?.mime ?? null,
          ...checkedByTaker(trx, user),
        });

        await audit(trx, {
          req,
          action: 'order_created',
          entityType: 'order',
          entityId: order.id,
          after: {
            orderNumber,
            vuId: input.student.vuId,
            totalPages,
            totalPaisa,
            roundingPaisa: totalPaisa - exactPaisa,
            payment: input.payment.method,
            lines: input.lines.map((l, i) => ({
              courseCode: books[i].course_code,
              title: books[i].title,
              pages: parsed[i].normalized,
              amountPaisa: priced[i].amountPaisa,
              ...(priced[i].overridden && { overrideFrom: priced[i].standardAmountPaisa, reason: l.overrideReason }),
            })),
          },
        });
        return order.id;
      });
      return { orderId, replayed: false };
    } catch (err) {
      await removeProof(proof?.file);
      if (err.code === PG_UNIQUE_VIOLATION && err.constraint === 'orders_created_by_idempotency_key_unique') {
        const first = await db('orders')
          .where({ created_by: user.id, idempotency_key: input.idempotencyKey })
          .first('id');
        return { orderId: first.id, replayed: true };
      }
      if (err.code === PG_UNIQUE_VIOLATION && err.constraint === 'payments_unique_bank_reference') {
        throw duplicateReference();
      }
      throw err;
    }
  }

  // Counter staff see only the orders they took themselves. Campus admins see their campus, the
  // accountant sees every campus. Enforced here, never by hiding things on the screen.
  const ownOnly = (q, user, column) => (user.role === ROLES.STAFF ? q.where(column, user.id) : q);

  async function getOrder(user, id) {
    const order = await ownOnly(scoped(db('orders as o'), user, 'o.campus_id'), user, 'o.created_by')
      .join('campuses as c', 'c.id', 'o.campus_id')
      .join('students as s', 's.id', 'o.student_id')
      .join('users as u', 'u.id', 'o.created_by')
      .where('o.id', id)
      .first('o.*', 'c.code as campus_code', 'c.name as campus_name', 's.vu_id', 'u.full_name as staff_name');
    if (!order) throw notFound(ORDER_NOT_FOUND);
    assertSameTeam(user, order.team_id, ORDER_NOT_FOUND);

    const lines = await db('order_lines as l')
      .leftJoin('users as ob', 'ob.id', 'l.override_by')
      .where('l.order_id', id)
      .orderBy('l.line_no')
      .select('l.*', 'ob.full_name as override_by_name');
    const payments = await db('payments as p')
      .join('users as r', 'r.id', 'p.received_by')
      .where('p.order_id', id)
      .orderBy('p.id')
      .select('p.*', 'r.full_name as received_by_name');
    return toOrderDto(order, lines, payments, { showVendorRate: user.role !== ROLES.STAFF });
  }

  // The orders a person may list, narrowed by the search and filters (used by the list and the downloads).
  function orderFilter(user, { q = '', mine, campusId, staffId, from, to }) {
    const base = ownOnly(scoped(db('orders as o'), user, 'o.campus_id'), user, 'o.created_by').join(
      'students as s',
      's.id',
      'o.student_id',
    );
    // Extra filters only narrow the scope above; they can never widen it.
    if (campusId) base.where('o.campus_id', campusId);
    if (mine) base.where('o.created_by', user.id);
    else if (staffId) base.where('o.created_by', staffId);
    // Whole days in Pakistan time (dates are stored in UTC).
    if (from) base.whereRaw("o.created_at >= (?::date)::timestamp AT TIME ZONE 'Asia/Karachi'", [from]);
    if (to) base.whereRaw("o.created_at < ((?::date) + 1)::timestamp AT TIME ZONE 'Asia/Karachi'", [to]);
    const term = q.trim();
    if (term) {
      const upper = term.toUpperCase();
      // "ZITM-000123" or "ZITM123"; a code with digits (e.g. "12") needs the dash: "12-000123".
      const numberMatch = /^([A-Z0-9]{1,10})-0*(\d{1,9})$/.exec(upper) ?? /^([A-Z]{2,10})0*(\d{1,9})$/.exec(upper);
      const digits = term.replace(/[\s()-]/g, '');
      base.where((w) => {
        if (numberMatch) w.orWhere('o.order_number', formatOrderNumber(numberMatch[1], Number(numberMatch[2])));
        if (/^\d{1,9}$/.test(digits) && digits.length <= 6) w.orWhere('o.order_seq', Number(digits));
        if (/^\+?\d{4,15}$/.test(digits)) w.orWhere('o.student_phone', 'like', `%${escapeLike(digits)}%`);
        w.orWhere('s.vu_id', 'like', `${escapeLike(upper)}%`);
        w.orWhereILike('o.student_name', `%${escapeLike(term)}%`);
      });
    }
    return base;
  }

  const listColumns = [
    'o.id',
    'o.order_number',
    'o.created_at',
    'o.student_name',
    'o.student_phone',
    's.vu_id',
    'o.total_pages',
    'o.total_paisa',
    'o.has_price_override',
    'o.edited_after_payment',
    'o.created_by',
    'u.full_name as staff_name',
    'c.code as campus_code',
    'c.name as campus_name',
    db.raw('(SELECT array_agg(DISTINCT line_status) FROM order_lines WHERE order_id = o.id) AS statuses'),
    db.raw('(SELECT method FROM payments WHERE order_id = o.id ORDER BY id LIMIT 1) AS payment_method'),
    db.raw('(SELECT count(*) FROM order_lines WHERE order_id = o.id) AS line_count'),
  ];
  const listItem = (r) => ({
    id: r.id,
    orderNumber: r.order_number,
    campusCode: r.campus_code,
    campusName: r.campus_name,
    staffId: r.created_by,
    createdAt: r.created_at,
    studentName: r.student_name,
    studentPhone: r.student_phone,
    vuId: r.vu_id,
    totalPages: r.total_pages,
    totalPaisa: r.total_paisa,
    lineCount: r.line_count,
    statuses: r.statuses ?? [],
    paymentMethod: r.payment_method,
    hasPriceOverride: r.has_price_override,
    editedAfterPayment: r.edited_after_payment,
    staffName: r.staff_name,
  });
  const withPeople = (q) => q.join('users as u', 'u.id', 'o.created_by').join('campuses as c', 'c.id', 'o.campus_id');

  async function listOrders(user, { page, pageSize, ...filters }) {
    const base = orderFilter(user, filters);
    const [{ count }] = await base.clone().count({ count: '*' });
    const rows = await withPeople(base)
      .orderBy('o.created_at', 'desc')
      .orderBy('o.id', 'desc')
      .limit(pageSize)
      .offset((page - 1) * pageSize)
      .select(listColumns);
    return { total: Number(count), page, pageSize, items: rows.map(listItem) };
  }

  // Everything that matches the filters, for the Excel and PDF downloads (no paging, with a safety limit).
  const EXPORT_LIMIT = 10000;
  async function exportOrders(user, filters) {
    const base = orderFilter(user, filters);
    const rows = await withPeople(base)
      .orderBy('o.created_at', 'desc')
      .orderBy('o.id', 'desc')
      .limit(EXPORT_LIMIT + 1)
      .select(listColumns);
    return { truncated: rows.length > EXPORT_LIMIT, items: rows.slice(0, EXPORT_LIMIT).map(listItem) };
  }
  // Pages may change after payment. More pages: the student pays the difference in cash at the order's
  // own rate. Fewer pages would need a refund, which is not allowed.
  async function editOrder(req, id, input) {
    const user = req.user;
    if (![ROLES.STAFF, ROLES.CAMPUS_ADMIN].includes(user.role)) throw forbidden();
    await db.transaction(async (trx) => {
      const order = await ownOnly(scoped(trx('orders'), user), user, 'created_by')
        .where({ id })
        .forUpdate()
        .first();
      if (!order) throw notFound(ORDER_NOT_FOUND);
      const lines = await trx('order_lines').where({ order_id: id }).orderBy('line_no').forUpdate();

      if (lines.every((l) => LOCKED_STATUSES.has(l.line_status))) {
        throw conflict('This order has already been delivered, so it can no longer be changed.');
      }
      const byId = new Map(lines.map((l) => [l.id, l]));
      if (input.lines.length !== lines.length || input.lines.some((l) => !byId.has(l.id))) {
        throw badRequest('Books cannot be added or removed after payment. Please make a new order for extra books.');
      }

      const phone = input.student.phone ?? order.student_phone; // empty keeps the number already on the order
      const before = { studentName: order.student_name, studentPhone: order.student_phone, lines: [] };
      const after = { studentName: input.student.name, studentPhone: phone, lines: [] };
      let changed = order.student_name !== input.student.name || order.student_phone !== phone;
      let extraPaisa = 0;
      let extraPages = 0;
      let extraVendorCost = 0;

      for (const [index, change] of input.lines.entries()) {
        const line = byId.get(change.id);
        const pages = parseLinePages(change, index);
        // The course code is the book. Fixing a title is done on the Books page, not on one order.
        const sameBook = line.course_code === change.courseCode;
        const samePages =
          line.page_ranges === pages.normalized && (line.book_total_pages ?? null) === (change.bookTotalPages ?? null);
        if (sameBook && samePages) continue;
        if (LOCKED_STATUSES.has(line.line_status)) {
          throw conflict(`"${line.title}" has already been delivered, so it can no longer be changed.`);
        }
        const addedPages = pages.pageCount - line.page_count;
        const fieldError = (message) => badRequest(message, { [`lines.${index}.pageRanges`]: message });
        if (addedPages < 0) {
          throw fieldError(
            `This book is already paid for ${line.page_count} pages. Fewer pages would need a refund, which is not allowed. You can choose other pages, as long as there are at least ${line.page_count}.`,
          );
        }
        if (addedPages > 0 && line.override_new_paisa != null) {
          throw fieldError(
            `This book has a special price, so its number of pages (${line.page_count}) cannot change. Make a new order for extra pages.`,
          );
        }
        const lineUpdate = {};
        if (addedPages > 0) {
          const addedAmount = multiplyPaisa(addedPages, line.student_rate_paisa);
          const addedVendorCost = multiplyPaisa(addedPages, line.vendor_rate_paisa);
          Object.assign(lineUpdate, {
            page_count: pages.pageCount,
            standard_amount_paisa: Number(line.standard_amount_paisa) + addedAmount,
            amount_paisa: Number(line.amount_paisa) + addedAmount,
            vendor_cost_paisa: Number(line.vendor_cost_paisa) + addedVendorCost,
          });
          extraPaisa += addedAmount;
          extraPages += addedPages;
          extraVendorCost += addedVendorCost;
        }
        const book = sameBook
          ? { id: line.book_id, course_code: line.course_code, title: line.title }
          : await findOrCreateBook(trx, change, user.id);
        await trx('order_lines')
          .where({ id: line.id })
          .update({
            book_id: book.id,
            course_code: book.course_code,
            title: book.title,
            page_ranges: pages.normalized,
            book_total_pages: change.bookTotalPages ?? null,
            ...lineUpdate,
            ...(line.line_status === LINE_STATUS.WITH_VENDOR && { edited_after_pickup: true }),
          });
        before.lines.push({
          line: line.line_no,
          courseCode: line.course_code,
          title: line.title,
          pages: line.page_ranges,
          pageCount: line.page_count,
        });
        after.lines.push({
          line: line.line_no,
          courseCode: book.course_code,
          title: book.title,
          pages: pages.normalized,
          pageCount: pages.pageCount,
        });
        changed = true;
      }
      if (!changed) throw badRequest('Nothing was changed.');
      // The total stays a whole Rs 10. The coins already paid as rounding can cover a few extra pages.
      const oldTotal = Number(order.total_paisa);
      const newExact = oldTotal - Number(order.rounding_paisa) + extraPaisa;
      const newTotal = roundUpToStep(newExact);
      const extraCash = newTotal - oldTotal;
      if (input.extraCashPaisa !== extraCash) {
        const message =
          extraCash > 0
            ? `The extra pages cost ${formatPaisa(extraCash)}. Take ${formatPaisa(extraCash)} in cash from the student, then save again.`
            : 'This change does not need any extra payment. Please check the pages and save again.';
        throw badRequest(message, { extraCashPaisa: message });
      }

      await trx('orders')
        .where({ id })
        .update({
          student_name: input.student.name,
          student_phone: phone,
          total_pages: order.total_pages + extraPages,
          total_paisa: newTotal,
          rounding_paisa: newTotal - newExact,
          vendor_cost_paisa: Number(order.vendor_cost_paisa) + extraVendorCost,
          edited_after_payment: true,
          edit_count: order.edit_count + 1,
          updated_at: trx.fn.now(),
        });
      if (extraCash > 0) {
        await trx('payments').insert({
          order_id: id,
          campus_id: order.campus_id,
          team_id: order.team_id,
          method: PAYMENT_METHODS.CASH,
          purpose: 'extra_pages',
          amount_paisa: extraCash,
          ...checkedByTaker(trx, user),
        });
      }
      const student = await trx('students').where({ id: order.student_id }).first();
      await upsertStudent(trx, req, { vuId: student.vu_id, name: input.student.name, phone });
      await audit(trx, {
        req,
        action: 'order_edited',
        entityType: 'order',
        entityId: id,
        campusId: order.campus_id,
        before,
        after,
        details: {
          reason: input.reason,
          orderNumber: order.order_number,
          ...(extraPages > 0 && { extraPages, extraCashPaisa: extraCash }),
        },
      });
    });
    return getOrder(user, id);
  }

  async function getPaymentForProof(user, paymentId) {
    const payment = await scoped(db('payments'), user).where({ id: paymentId }).first();
    if (!payment?.proof_file) throw notFound('We could not find that payment picture.');
    assertSameTeam(user, payment.team_id);
    return payment;
  }

  // People who can take orders, for the "Taken by" filter: own team, or everyone for the accountant.
  async function listOrderTakers(user) {
    const rows = await ownOnly(scoped(db('users as u'), user, 'u.campus_id'), user, 'u.id')
      .join('campuses as c', 'c.id', 'u.campus_id')
      .whereIn('u.role', [ROLES.STAFF, ROLES.CAMPUS_ADMIN])
      .orderBy('c.code')
      .orderBy('u.full_name')
      .select('u.id', 'u.full_name', 'u.role', 'u.active', 'u.campus_id', 'c.code as campus_code');
    return rows.map((r) => ({
      id: r.id,
      fullName: r.full_name,
      role: r.role,
      active: r.active,
      campusId: r.campus_id,
      campusCode: r.campus_code,
    }));
  }

  // A campus admin deletes any order of their own team, as long as it has not gone to the vendor yet
  // (owner decision 5 Nov 2026). The order disappears everywhere (lists, reports, cash and bank pages);
  // one locked note stays in the audit history. The database function checks the rules again.
  async function deleteOrder(req, id, { reason }) {
    const user = req.user;
    if (user.role !== ROLES.CAMPUS_ADMIN) throw forbidden('Only a campus admin can delete an order.');
    try {
      await db.transaction(async (trx) => {
        const order = await scoped(trx('orders as o'), user, 'o.campus_id')
          .join('students as s', 's.id', 'o.student_id')
          .join('users as u', 'u.id', 'o.created_by')
          .where('o.id', id)
          .forUpdate('o')
          .first('o.*', 's.vu_id', 'u.full_name as staff_name');
        if (!order) throw notFound(ORDER_NOT_FOUND);
        const lines = await trx('order_lines').where({ order_id: id }).orderBy('line_no');
        const payments = await trx('payments').where({ order_id: id }).orderBy('id');
        await audit(trx, {
          req,
          action: 'order_deleted',
          entityType: 'order',
          entityId: id,
          campusId: order.campus_id,
          before: {
            orderNumber: order.order_number,
            createdAt: order.created_at,
            takenBy: order.staff_name,
            studentVuId: order.vu_id,
            studentName: order.student_name,
            totalPaisa: order.total_paisa,
            pages: order.total_pages,
            lines: lines.map((l) => ({
              courseCode: l.course_code,
              title: l.title,
              pageRanges: l.page_ranges,
              amountPaisa: l.amount_paisa,
            })),
            payments: payments.map((p) => ({
              method: p.method,
              amountPaisa: p.amount_paisa,
              reference: p.reference,
              proofFile: p.proof_file ?? null,
              verification: p.verification_status,
            })),
          },
          details: { reason: reason.trim() },
        });
        await assertDeletionKeepsDepositsValid(trx, order.team_id, id);
        await trx.raw('SELECT delete_unsent_order(?)', [id]);
      });
    } catch (err) {
      if (/order_already_sent/.test(err.message)) {
        throw conflict(
          'This order has already gone to the vendor, so it can no longer be deleted. (Orders can be deleted only while the books are still Booked.)',
        );
      }
      if (/order_cash_handed_over/.test(err.message)) {
        throw conflict(
          'The cash of this order was already handed to the accountant, so it cannot be deleted here. Please speak to the accountant first.',
        );
      }
      throw err;
    }
  }

  // The "Deleted" view of the Orders list (campus admin only, own campus). It reads the locked notes, so it
  // never touches the money pages, reports or downloads.
  async function listDeletedOrders(user, { q = '', page, pageSize, from, to }) {
    // A note belongs to the team of the admin who deleted the order. Admin: the team's; staff: only the orders
    // they took; accountant: every team (read-only).
    const base = db('audit_log as a')
      .join('users as who', 'who.id', 'a.actor_user_id')
      .where('a.action', 'order_deleted');
    if (user.role !== ROLES.ACCOUNTANT) base.where('who.team_id', user.teamId);
    if (user.role === ROLES.STAFF) {
      base.whereRaw("a.before->>'takenBy' = (select full_name from users where id = ?)", [user.id]);
    }
    const created = "(a.before->>'createdAt')::timestamptz";
    if (from) base.whereRaw(`${created} >= (?::date)::timestamp AT TIME ZONE 'Asia/Karachi'`, [from]);
    if (to) base.whereRaw(`${created} < ((?::date) + 1)::timestamp AT TIME ZONE 'Asia/Karachi'`, [to]);
    const term = q.trim();
    if (term) {
      const like = `%${escapeLike(term)}%`;
      base.where((w) => {
        w.whereRaw("a.before->>'orderNumber' ILIKE ?", [like])
          .orWhereRaw("a.before->>'studentName' ILIKE ?", [like])
          .orWhereRaw("a.before->>'studentVuId' ILIKE ?", [like]);
      });
    }
    const [{ count }] = await base.clone().count({ count: '*' });
    const rows = await base
      .clone()
      .leftJoin('users as u', 'u.id', 'a.actor_user_id')
      .orderBy('a.at', 'desc')
      .orderBy('a.id', 'desc')
      .limit(pageSize)
      .offset((page - 1) * pageSize)
      .select('a.id', 'a.at', 'a.before', 'a.details', 'u.full_name as deleted_by');
    return {
      total: Number(count),
      page,
      pageSize,
      items: rows.map((r) => ({
        id: r.id,
        orderNumber: r.before.orderNumber,
        createdAt: r.before.createdAt,
        studentName: r.before.studentName,
        vuId: r.before.studentVuId,
        totalPages: r.before.pages,
        totalPaisa: r.before.totalPaisa,
        takenBy: r.before.takenBy,
        deletedAt: r.at,
        deletedBy: r.deleted_by,
        reason: r.details?.reason ?? '',
        lines: r.before.lines ?? [],
        payments: r.before.payments ?? [],
      })),
    };
  }

  return {
    createOrder,
    getOrder,
    listOrders,
    listDeletedOrders,
    exportOrders,
    listOrderTakers,
    editOrder,
    deleteOrder,
    getPaymentForProof,
  };
}

const duplicateReference = () => {
  const message = 'This bank reference number has already been used. Please check the number.';
  return conflict(message, { 'payment.reference': message });
};

function toOrderDto(o, lines, payments, { showVendorRate = false } = {}) {
  return {
    id: o.id,
    orderNumber: o.order_number,
    campus: { id: o.campus_id, code: o.campus_code, name: o.campus_name },
    createdAt: o.created_at,
    updatedAt: o.updated_at,
    staffName: o.staff_name,
    student: { vuId: o.vu_id, name: o.student_name, phone: o.student_phone },
    totalPages: o.total_pages,
    totalPaisa: o.total_paisa,
    roundingPaisa: Number(o.rounding_paisa),
    hasPriceOverride: o.has_price_override,
    editedAfterPayment: o.edited_after_payment,
    editCount: o.edit_count,
    lines: lines.map((l) => ({
      id: l.id,
      lineNo: l.line_no,
      bookId: l.book_id,
      courseCode: l.course_code,
      title: l.title,
      pageRanges: l.page_ranges,
      pageCount: l.page_count,
      bookTotalPages: l.book_total_pages,
      studentRatePaisa: l.student_rate_paisa,
      standardAmountPaisa: l.standard_amount_paisa,
      amountPaisa: l.amount_paisa,
      override:
        l.override_new_paisa == null
          ? null
          : {
              originalPaisa: l.override_original_paisa,
              newPaisa: l.override_new_paisa,
              reason: l.override_reason,
              byName: l.override_by_name,
              at: l.override_at,
            },
      status: l.line_status,
      editedAfterPickup: l.edited_after_pickup,
      ...(showVendorRate && { vendorRatePaisa: l.vendor_rate_paisa }),
    })),
    payments: payments.map((p) => ({
      id: p.id,
      method: p.method,
      amountPaisa: p.amount_paisa,
      reference: p.reference,
      hasProof: Boolean(p.proof_file),
      receivedByName: p.received_by_name,
      receivedAt: p.received_at,
      purpose: p.purpose ?? 'order',
    })),
  };
}
