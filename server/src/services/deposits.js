// Campus sales sent to the accounts office. The campus admin picks days (the amount is worked out from
// the payments of those days) and attaches receipts; the accountant approves or sends them back.
// Dues are never stored: they are always sales of a day minus what deposits already cover.
import { ROLES, formatPaisa } from '@skans/shared';
import { badRequest, conflict, forbidden, notFound } from '../errors.js';
import { assertSameTeam, scoped } from '../middleware/scope.js';
import { audit } from './audit.js';
import { pickMoneyModule } from './modules.js';
import { removeProof, saveProof } from './uploads.js';

const DAY_SQL = "to_char((p.received_at AT TIME ZONE 'Asia/Karachi')::date, 'YYYY-MM-DD')";
const COUNTED = ['pending', 'approved'];

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());

// Sales per day of one team (a campus admin and their staff), with what deposits already cover.
// `q` is db or a transaction.
export async function teamDays(q, teamId, module = 'books') {
  const sales = await q('payments as p')
    .where('p.team_id', teamId)
    .where('p.module_key', module)
    .groupByRaw(DAY_SQL)
    .select(
      q.raw(`${DAY_SQL} AS day`),
      q.raw("sum(p.amount_paisa) FILTER (WHERE p.method = 'cash')::bigint AS cash"),
      q.raw("sum(p.amount_paisa) FILTER (WHERE p.method = 'bank_transfer')::bigint AS transfer"),
      q.raw('sum(p.amount_paisa)::bigint AS total'),
      q.raw('count(*) AS payments'),
    );
  const covered = await q('deposit_days as d')
    .join('deposits as dep', 'dep.id', 'd.deposit_id')
    .where('d.team_id', teamId)
    .where('d.module_key', module)
    .whereIn('dep.status', COUNTED)
    .groupBy('d.day', 'dep.status')
    .select(q.raw("to_char(d.day, 'YYYY-MM-DD') AS day"), 'dep.status', q.raw('sum(d.amount_paisa)::bigint AS amount'));
  const byDay = new Map();
  for (const s of sales) {
    byDay.set(s.day, {
      day: s.day,
      cashPaisa: Number(s.cash ?? 0),
      transferPaisa: Number(s.transfer ?? 0),
      salesPaisa: Number(s.total),
      paymentCount: Number(s.payments),
      pendingPaisa: 0,
      approvedPaisa: 0,
    });
  }
  for (const c of covered) {
    const row = byDay.get(c.day);
    if (row) row[c.status === 'pending' ? 'pendingPaisa' : 'approvedPaisa'] += Number(c.amount);
  }
  return [...byDay.values()]
    .map((d) => {
      const duePaisa = Math.max(d.salesPaisa - d.pendingPaisa - d.approvedPaisa, 0);
      const state = duePaisa > 0 ? 'due' : d.pendingPaisa > 0 ? 'pending' : 'cleared';
      return { ...d, duePaisa, state };
    })
    .sort((a, b) => (a.day < b.day ? 1 : -1));
}

// The accountant looks at a whole campus: every team of that campus, day by day. Dues are still worked out
// per team (one team's surplus never hides another team's due) and then added up.
export async function campusDays(q, campusId, module = 'books') {
  const teamIds = await q('payments')
    .where({ campus_id: campusId, module_key: module })
    .distinct('team_id')
    .pluck('team_id');
  const merged = new Map();
  for (const teamId of teamIds) {
    for (const d of await teamDays(q, teamId, module)) {
      const m = merged.get(d.day);
      if (!m) {
        merged.set(d.day, { ...d });
        continue;
      }
      for (const k of [
        'cashPaisa',
        'transferPaisa',
        'salesPaisa',
        'paymentCount',
        'pendingPaisa',
        'approvedPaisa',
        'duePaisa',
      ]) {
        m[k] += d[k];
      }
      m.state = m.duePaisa > 0 ? 'due' : m.pendingPaisa > 0 ? 'pending' : 'cleared';
    }
  }
  return [...merged.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
}

const totalsOf = (days) => ({
  duePaisa: days.reduce((t, d) => t + d.duePaisa, 0),
  pendingPaisa: days.reduce((t, d) => t + d.pendingPaisa, 0),
  approvedPaisa: days.reduce((t, d) => t + d.approvedPaisa, 0),
});

// A sale that is already inside a deposit cannot be deleted, or the receipts would no longer match.
// source names the payment's owner, e.g. { order_id: 5 } or { short_booking_id: 7 }.
export async function assertRemovalKeepsDepositsValid(trx, teamId, module, source) {
  const mine = await trx('payments as p')
    .where(source)
    .groupByRaw(DAY_SQL)
    .select(trx.raw(`${DAY_SQL} AS day`), trx.raw('sum(p.amount_paisa)::bigint AS amount'));
  if (!mine.length) return;
  const days = await teamDays(trx, teamId, module);
  for (const m of mine) {
    const d = days.find((x) => x.day === m.day);
    if (d && d.pendingPaisa + d.approvedPaisa > d.salesPaisa - Number(m.amount)) {
      throw conflict(
        'The money of this sale was already sent to the accounts office in a deposit. It cannot be deleted. Please ask the accountant to send that deposit back first.',
      );
    }
  }
}
export const assertDeletionKeepsDepositsValid = (trx, teamId, orderId) =>
  assertRemovalKeepsDepositsValid(trx, teamId, 'books', { order_id: orderId });

export function createDepositService(db) {
  // Admins work on their own team. The accountant names the campus and sees every team of it.
  // Money is always looked at for one module (the person's own; they may choose another they have).
  function scopeOf(user, campusId, module) {
    if (user.role === ROLES.CAMPUS_ADMIN) {
      return { campusId: user.campusId, teamId: user.teamId, module: pickMoneyModule(user, module) };
    }
    if (user.role === ROLES.ACCOUNTANT) {
      if (!campusId) throw badRequest('Choose a campus.');
      return { campusId, teamId: null, module: pickMoneyModule(user, module) };
    }
    throw forbidden();
  }
  const inScope = (q, alias, scope) =>
    (scope.teamId ? q.where(`${alias}.team_id`, scope.teamId) : q.where(`${alias}.campus_id`, scope.campusId)).where(
      `${alias}.module_key`,
      scope.module,
    );
  const daysOf = (q, scope) =>
    scope.teamId ? teamDays(q, scope.teamId, scope.module) : campusDays(q, scope.campusId, scope.module);

  async function listDays(user, { campusId, module } = {}) {
    const scope = scopeOf(user, campusId, module);
    const days = await daysOf(db, scope);
    return { campusId: scope.campusId, ...totalsOf(days), days: days.slice(0, 120) };
  }

  // The orders behind one day's sales (student, VU ID, who took it, amount), so the accountant can
  // cross-check them. Amounts only, no split by payment method.
  async function dayOrders(user, day, { campusId, module } = {}) {
    const scope = scopeOf(user, campusId, module);
    // A sale is a book order or a short-course booking (short courses show their mobile number, not a VU ID).
    const rows = await inScope(db('payments as p'), 'p', scope)
      .leftJoin('orders as o', 'o.id', 'p.order_id')
      .leftJoin('students as s', 's.id', 'o.student_id')
      .leftJoin('short_bookings as sb', 'sb.id', 'p.short_booking_id')
      .leftJoin('acca_bookings as ab', 'ab.id', 'p.acca_booking_id')
      .leftJoin('cbe_bookings as cb', 'cb.id', 'p.cbe_booking_id')
      .leftJoin('canteen_bookings as cn', 'cn.id', 'p.canteen_booking_id')
      .leftJoin('campuses as cnc', 'cnc.id', 'cn.canteen_campus_id')
      .leftJoin('scrap_bookings as sp', 'sp.id', 'p.scrap_booking_id')
      .join('users as u', 'u.id', 'p.received_by')
      .whereRaw(`${DAY_SQL} = ?`, [day])
      .groupBy(
        'p.id',
        'o.id',
        'o.order_number',
        'o.student_name',
        's.vu_id',
        'sb.number',
        'sb.student_name',
        'sb.mobile',
        'ab.number',
        'ab.student_name',
        'ab.mobile',
        'cb.number',
        'cb.student_name',
        'cb.reg_no',
        'cn.number',
        'cn.owner_name',
        'cnc.code',
        'sp.id',
        'sp.number',
        'sp.buyer_name',
        'sp.items_summary',
        'u.full_name',
      )
      .orderByRaw('coalesce(o.order_number, sb.number, ab.number, cb.number, cn.number, sp.number)')
      .select(
        'o.id',
        db.raw('coalesce(o.order_number, sb.number, ab.number, cb.number, cn.number, sp.number) AS order_number'),
        db.raw(
          'coalesce(o.student_name, sb.student_name, ab.student_name, cb.student_name, cn.owner_name, sp.buyer_name) AS student_name',
        ),
        db.raw('coalesce(s.vu_id, sb.mobile, ab.mobile, cb.reg_no, cnc.code, sp.items_summary) AS vu_id'),
        'u.full_name as staff_name',
        'sp.id as scrap_id',
        db.raw('sum(p.amount_paisa)::bigint AS total'),
      );
    return rows.map((r) => ({
      orderId: r.id,
      scrapId: r.scrap_id ?? null,
      orderNumber: r.order_number,
      studentName: r.student_name,
      vuId: r.vu_id,
      takenBy: r.staff_name,
      amountPaisa: Number(r.total),
    }));
  }

  // The accountant's overview of both campuses.
  async function summary(user, { module } = {}) {
    if (user.role !== ROLES.ACCOUNTANT) throw forbidden();
    const key = pickMoneyModule(user, module);
    const campuses = await db('campuses').orderBy('code').select('id', 'code', 'name');
    const items = [];
    for (const c of campuses) {
      const days = await campusDays(db, c.id, key);
      items.push({ campusId: c.id, code: c.code, name: c.name, ...totalsOf(days) });
    }
    const [{ count }] = await db('deposits').where({ status: 'pending', module_key: key }).count({ count: '*' });
    return {
      module: key,
      items,
      duePaisa: items.reduce((t, i) => t + i.duePaisa, 0),
      pendingPaisa: items.reduce((t, i) => t + i.pendingPaisa, 0),
      pendingCount: Number(count),
    };
  }

  const view = (d, days, receipts) => ({
    id: d.id,
    campusId: d.campus_id,
    campusCode: d.campus_code,
    module: d.module_key,
    status: d.status,
    totalPaisa: Number(d.total_paisa),
    note: d.note,
    submittedAt: d.submitted_at,
    submittedByName: d.submitted_by_name,
    reviewedByName: d.reviewed_by_name ?? null,
    reviewedAt: d.reviewed_at,
    reviewNote: d.review_note,
    days: days.filter((x) => x.deposit_id === d.id).map((x) => ({ day: x.day, amountPaisa: Number(x.amount_paisa) })),
    receipts: receipts
      .filter((x) => x.deposit_id === d.id)
      .map((x) => ({ id: x.id, kind: x.kind, amountPaisa: Number(x.amount_paisa), reference: x.reference })),
  });

  async function loadViews(q, ids) {
    if (!ids.length) return [];
    const rows = await q('deposits as d')
      .join('campuses as c', 'c.id', 'd.campus_id')
      .join('users as s', 's.id', 'd.submitted_by')
      .leftJoin('users as r', 'r.id', 'd.reviewed_by')
      .whereIn('d.id', ids)
      .orderBy('d.submitted_at', 'desc')
      .orderBy('d.id', 'desc')
      .select('d.*', 'c.code as campus_code', 's.full_name as submitted_by_name', 'r.full_name as reviewed_by_name');
    const days = await q('deposit_days')
      .whereIn('deposit_id', ids)
      .orderBy('day')
      .select('deposit_id', q.raw("to_char(day, 'YYYY-MM-DD') AS day"), 'amount_paisa');
    const receipts = await q('deposit_receipts').whereIn('deposit_id', ids).orderBy('id');
    return rows.map((d) => view(d, days, receipts));
  }

  async function list(user, { status, campusId, module, page, pageSize }) {
    if (![ROLES.CAMPUS_ADMIN, ROLES.ACCOUNTANT].includes(user.role)) throw forbidden();
    const base = scoped(db('deposits as d'), user, 'd.campus_id').where('d.module_key', pickMoneyModule(user, module));
    if (user.role === ROLES.ACCOUNTANT && campusId) base.where('d.campus_id', campusId);
    if (status !== 'all') base.where('d.status', status);
    const [{ count }] = await base.clone().count({ count: '*' });
    const ids = await base
      .clone()
      .orderBy('d.submitted_at', 'desc')
      .orderBy('d.id', 'desc')
      .limit(pageSize)
      .offset((page - 1) * pageSize)
      .pluck('d.id');
    return { total: Number(count), page, pageSize, items: await loadViews(db, ids) };
  }

  async function submit(req, input, files) {
    const user = req.user;
    if (user.role !== ROLES.CAMPUS_ADMIN)
      throw forbidden('Only the campus admin can send receipts to the accounts office.');
    if (files.length !== input.receipts.length) {
      throw badRequest('Please attach a picture for every receipt.');
    }
    const module = pickMoneyModule(user, input.module);
    const days = [...new Set(input.days)];
    if (days.some((d) => d > today())) throw badRequest('You cannot choose a day that has not come yet.');

    const saved = [];
    try {
      const id = await db.transaction(async (trx) => {
        // One submission at a time per team, so two clicks can never take the same day twice.
        await trx('users').where({ id: user.teamId }).forUpdate().first('id');
        const all = await teamDays(trx, user.teamId, module);
        const chosen = days.map((d) => all.find((x) => x.day === d));
        if (chosen.some((d) => !d || d.duePaisa <= 0)) {
          throw conflict('One of the chosen days has nothing left to send. Please refresh the page and try again.');
        }
        const total = chosen.reduce((t, d) => t + d.duePaisa, 0);
        const receiptsTotal = input.receipts.reduce((t, r) => t + r.amountPaisa, 0);
        if (receiptsTotal !== total) {
          const message = `The receipts add up to ${formatPaisa(receiptsTotal)}, but the chosen days come to ${formatPaisa(total)}. Please make them the same.`;
          throw badRequest(message, { receipts: message });
        }
        for (const f of files) saved.push(await saveProof(f));

        const [deposit] = await trx('deposits')
          .insert({
            campus_id: user.campusId,
            team_id: user.teamId,
            module_key: module,
            submitted_by: user.id,
            total_paisa: total,
            note: input.note || null,
          })
          .returning('id');
        await trx('deposit_days').insert(
          chosen.map((d) => ({
            deposit_id: deposit.id,
            campus_id: user.campusId,
            team_id: user.teamId,
            module_key: module,
            day: d.day,
            amount_paisa: d.duePaisa,
          })),
        );
        await trx('deposit_receipts').insert(
          input.receipts.map((r, i) => ({
            deposit_id: deposit.id,
            kind: r.kind,
            amount_paisa: r.amountPaisa,
            reference: r.reference || null,
            file: saved[i].file,
            mime: saved[i].mime,
          })),
        );
        await audit(trx, {
          req,
          action: 'deposit_submitted',
          entityType: 'deposit',
          entityId: deposit.id,
          campusId: user.campusId,
          after: { days, totalPaisa: total, receipts: input.receipts.length },
        });
        return deposit.id;
      });
      return (await loadViews(db, [id]))[0];
    } catch (err) {
      await Promise.all(saved.map((s) => removeProof(s.file)));
      throw err;
    }
  }

  async function review(req, id, { decision, note }) {
    if (req.user.role !== ROLES.ACCOUNTANT) throw forbidden();
    await db.transaction(async (trx) => {
      const deposit = await trx('deposits').where({ id }).forUpdate().first();
      // An accountant works only on the modules they were given; another module's deposit looks missing.
      if (!deposit || !req.user.modules.includes(deposit.module_key)) throw notFound('We could not find that deposit.');
      if (deposit.status !== 'pending') throw conflict('This deposit has already been decided.');
      await trx('deposits')
        .where({ id })
        .update({
          status: decision,
          reviewed_by: req.user.id,
          reviewed_at: trx.fn.now(),
          review_note: note || null,
        });
      await audit(trx, {
        req,
        action: decision === 'approved' ? 'deposit_approved' : 'deposit_rejected',
        entityType: 'deposit',
        entityId: id,
        campusId: deposit.campus_id,
        before: { status: 'pending' },
        after: { status: decision, note: note || null, totalPaisa: Number(deposit.total_paisa) },
      });
    });
    return (await loadViews(db, [id]))[0];
  }

  // For the private picture route: same campus (or the accountant) only.
  async function receiptFile(user, receiptId) {
    if (![ROLES.CAMPUS_ADMIN, ROLES.ACCOUNTANT].includes(user.role)) throw forbidden();
    const row = await db('deposit_receipts as r')
      .join('deposits as d', 'd.id', 'r.deposit_id')
      .where('r.id', receiptId)
      .first('r.file', 'r.mime', 'd.team_id', 'd.module_key');
    if (!row || !user.modules.includes(row.module_key)) throw notFound('We could not find that receipt.');
    assertSameTeam(user, row.team_id, 'We could not find that receipt.');
    return { file: row.file, mime: row.mime };
  }

  // The deposits (receipts, who sent, who approved) that cover one day.
  async function dayDeposits(user, day, { campusId, module } = {}) {
    const scope = scopeOf(user, campusId, module);
    const ids = await inScope(db('deposit_days as dd'), 'dd', scope)
      .join('deposits as d', 'd.id', 'dd.deposit_id')
      .whereRaw("to_char(dd.day, 'YYYY-MM-DD') = ?", [day])
      .whereIn('d.status', COUNTED)
      .pluck('d.id');
    return loadViews(db, ids);
  }

  // Sales per day and per staff member: who has to hand over how much. Amounts only, no cash/transfer split.
  async function staffByDay(scope) {
    const rows = await inScope(db('payments as p'), 'p', scope)
      .join('users as u', 'u.id', 'p.received_by')
      .groupByRaw(`${DAY_SQL}, u.id, u.full_name`)
      .orderBy('u.full_name')
      .select(
        db.raw(`${DAY_SQL} AS day`),
        'u.full_name as staff_name',
        db.raw(
          "count(DISTINCT coalesce(p.order_id::text, 's' || p.short_booking_id, 'a' || p.acca_booking_id, 'c' || p.cbe_booking_id, 'n' || p.canteen_booking_id, 'x' || p.scrap_booking_id)) AS orders",
        ),
        db.raw('sum(p.amount_paisa)::bigint AS total'),
      );
    return rows.map((r) => ({
      day: r.day,
      staffName: r.staff_name,
      orders: Number(r.orders),
      amountPaisa: Number(r.total),
    }));
  }

  // Everything the Excel and PDF downloads need for the days of one state.
  async function report(user, { state, campusId, module } = {}) {
    const scope = scopeOf(user, campusId, module);
    const campus = await db('campuses').where({ id: scope.campusId }).first('code', 'name');
    const all = await daysOf(db, scope);
    const wanted = all.filter((d) => state === 'all' || !state || d.state === state);
    const staff = await staffByDay(scope);
    const dayIds = await inScope(db('deposit_days as dd'), 'dd', scope)
      .join('deposits as d', 'd.id', 'dd.deposit_id')
      .whereIn('d.status', COUNTED)
      .select('d.id', db.raw("to_char(dd.day, 'YYYY-MM-DD') AS day"));
    const views = await loadViews(db, [...new Set(dayIds.map((x) => x.id))]);
    const days = wanted
      .map((d) => ({
        ...d,
        staff: staff.filter((s) => s.day === d.day),
        deposits: views.filter((v) => dayIds.some((x) => x.id === v.id && x.day === d.day)),
      }))
      .sort((a, b) => (a.day < b.day ? -1 : 1));
    const byStaff = new Map();
    for (const d of days) {
      for (const s of d.staff) {
        const t = byStaff.get(s.staffName) ?? { staffName: s.staffName, orders: 0, amountPaisa: 0 };
        t.orders += s.orders;
        t.amountPaisa += s.amountPaisa;
        byStaff.set(s.staffName, t);
      }
    }
    return {
      campus,
      module: scope.module,
      state: state ?? 'all',
      days,
      staffTotals: [...byStaff.values()],
      ...totalsOf(days),
    };
  }
  return { listDays, dayOrders, dayDeposits, report, summary, list, submit, review, receiptFile };
}
