// Phase 5: what SKANS owes the vendor. Only books marked Delivered count, at the vendor rate saved
// on each book line; vendor-fault reprint credits are taken off. A monthly statement freezes
// everything delivered up to the end of that month; payments are recorded against statements.
import ExcelJS from 'exceljs';
import { VENDOR_PAYMENT_METHOD_LABELS, formatDate, formatDateTime, formatPaisa } from '@skans/shared';
import { conflict, notFound } from '../errors.js';
import { audit } from './audit.js';
import { createDocument, finish, heading, keyValues, table } from './pdf.js';

// Reprints can no longer be made, but credits already on record still show on statements.
const CREDIT_REASON_LABELS = { bad_print: 'Bad print', lost: 'Lost', other: 'Other' };
const DELIVERED = ['delivered', 'handed_over'];
const STATEMENT_NOT_FOUND = 'We could not find that statement.';
const monthLabel = (month) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const isoMonth = (date) => String(date).slice(0, 7); // DATE columns arrive as "YYYY-MM-DD"

// End of a month in Pakistan time, as a timestamptz expression.
const MONTH_END_SQL = "((?::date + interval '1 month')::timestamp AT TIME ZONE 'Asia/Karachi')";

export function createVendorLedgerService(db) {
  const unbilledLines = (q, endSql, binding) =>
    q('order_lines as l')
      .join('orders as o', 'o.id', 'l.order_id')
      .join('campuses as c', 'c.id', 'o.campus_id')
      .leftJoin('users as rb', 'rb.id', 'l.delivered_by')
      .whereIn('l.line_status', DELIVERED)
      .whereNull('l.vendor_statement_id')
      .modify((w) => endSql && w.whereRaw(`l.delivered_at < ${endSql}`, [binding]));
  const unbilledCredits = (q, endSql, binding) =>
    q('reissues as r')
      .join('orders as o', 'o.id', 'r.order_id')
      .join('campuses as c', 'c.id', 'r.campus_id')
      .where('r.vendor_fault', true)
      .whereNull('r.vendor_statement_id')
      .modify((w) => endSql && w.whereRaw(`r.created_at < ${endSql}`, [binding]));

  const lineColumns = [
    'l.id',
    'l.order_id',
    'o.order_number',
    'c.code as campus_code',
    'l.course_code',
    'l.title',
    'l.page_ranges',
    'l.page_count',
    'l.vendor_rate_paisa',
    'l.vendor_cost_paisa',
    'l.delivered_at',
    'rb.full_name as received_by_name',
    'l.edited_after_pickup',
    'o.edited_after_payment',
  ];
  const lineView = (l) => ({
    id: l.id,
    orderId: l.order_id,
    orderNumber: l.order_number,
    campusCode: l.campus_code,
    courseCode: l.course_code,
    title: l.title,
    pageRanges: l.page_ranges,
    pageCount: l.page_count,
    vendorRatePaisa: l.vendor_rate_paisa,
    vendorCostPaisa: l.vendor_cost_paisa,
    deliveredAt: l.delivered_at,
    receivedByName: l.received_by_name,
    edited: Boolean(l.edited_after_pickup || l.edited_after_payment),
  });
  const creditColumns = ['r.*', 'o.order_number', 'c.code as campus_code'];
  const creditView = (r) => ({
    id: r.id,
    orderId: r.order_id,
    orderNumber: r.order_number,
    campusCode: r.campus_code,
    reason: r.reason,
    note: r.note,
    creditPaisa: r.credit_paisa,
    createdAt: r.created_at,
  });

  function statementsWithBalance(q = db) {
    return q('vendor_statements as s')
      .orderBy('s.month', 'desc')
      .select(
        's.*',
        q.raw(
          'coalesce((SELECT sum(amount_paisa) FROM vendor_payments WHERE statement_id = s.id), 0)::bigint AS paid_paisa',
        ),
      );
  }
  const statementView = (s) => ({
    id: s.id,
    month: isoMonth(s.month),
    monthLabel: monthLabel(isoMonth(s.month)),
    lineCount: s.line_count,
    pages: s.pages,
    grossPaisa: s.gross_paisa,
    creditsPaisa: s.credits_paisa,
    totalPaisa: s.total_paisa,
    paidPaisa: s.paid_paisa,
    balancePaisa: s.total_paisa - s.paid_paisa,
    editedLineCount: s.edited_line_count,
    createdAt: s.created_at,
  });

  async function summary() {
    const [lines] = await unbilledLines(db).select(
      db.raw('count(*) AS n'),
      db.raw('coalesce(sum(l.page_count), 0) AS pages'),
      db.raw('coalesce(sum(l.vendor_cost_paisa), 0)::bigint AS gross'),
    );
    const [credits] = await unbilledCredits(db).select(db.raw('coalesce(sum(r.credit_paisa), 0)::bigint AS credits'));
    const statements = (await statementsWithBalance()).map(statementView);
    const owedOnStatements = statements.reduce((s, x) => s + Math.max(0, x.balancePaisa), 0);
    const notYetOnStatement = lines.gross - credits.credits;
    return {
      notYetOnStatement: {
        lineCount: lines.n,
        pages: lines.pages,
        grossPaisa: lines.gross,
        creditsPaisa: credits.credits,
        totalPaisa: notYetOnStatement,
      },
      owedOnStatementsPaisa: owedOnStatements,
      totalPayablePaisa: owedOnStatements + notYetOnStatement,
      statements,
    };
  }

  async function preview(month) {
    const lines = await unbilledLines(db, MONTH_END_SQL, `${month}-01`).orderBy('l.delivered_at').select(lineColumns);
    const credits = await unbilledCredits(db, MONTH_END_SQL, `${month}-01`)
      .orderBy('r.created_at')
      .select(creditColumns);
    const items = lines.map(lineView);
    const gross = items.reduce((s, l) => s + l.vendorCostPaisa, 0);
    const creditTotal = credits.reduce((s, r) => s + r.credit_paisa, 0);
    return {
      month,
      monthLabel: monthLabel(month),
      lineCount: items.length,
      pages: items.reduce((s, l) => s + l.pageCount, 0),
      grossPaisa: gross,
      creditsPaisa: creditTotal,
      totalPaisa: gross - creditTotal,
      editedLineCount: items.filter((l) => l.edited).length,
      lines: items,
      credits: credits.map(creditView),
    };
  }

  async function createStatement(req, month) {
    const first = `${month}-01`;
    return db.transaction(async (trx) => {
      const {
        rows: [{ ended }],
      } = await trx.raw(`SELECT ${MONTH_END_SQL} <= now() AS ended`, [first]);
      if (!ended) throw conflict('A statement can only be made after the month has ended.');
      const latest = await trx('vendor_statements').max('month as month').first();
      if (latest.month && isoMonth(latest.month) >= month) {
        throw conflict(
          `There is already a statement for ${monthLabel(isoMonth(latest.month))}. Statements are made month by month in order.`,
        );
      }
      // Lock what goes on the statement so nothing is billed twice.
      const lines = await unbilledLines(trx, MONTH_END_SQL, first).forUpdate('l').select(lineColumns);
      const credits = await unbilledCredits(trx, MONTH_END_SQL, first).forUpdate('r').select('r.id', 'r.credit_paisa');
      if (!lines.length && !credits.length)
        throw conflict('Nothing was delivered up to the end of this month that is not already on a statement.');
      const gross = lines.reduce((s, l) => s + l.vendor_cost_paisa, 0);
      const creditTotal = credits.reduce((s, r) => s + r.credit_paisa, 0);
      const {
        rows: [{ end }],
      } = await trx.raw(`SELECT ${MONTH_END_SQL} AS end`, [first]);
      const [statement] = await trx('vendor_statements')
        .insert({
          month: first,
          period_end: end,
          line_count: lines.length,
          pages: lines.reduce((s, l) => s + l.page_count, 0),
          gross_paisa: gross,
          credits_paisa: creditTotal,
          total_paisa: gross - creditTotal,
          edited_line_count: lines.filter((l) => l.edited_after_pickup || l.edited_after_payment).length,
          created_by: req.user.id,
        })
        .returning('*');
      await trx('order_lines')
        .whereIn(
          'id',
          lines.map((l) => l.id),
        )
        .update({ vendor_statement_id: statement.id });
      await trx('reissues')
        .whereIn(
          'id',
          credits.map((r) => r.id),
        )
        .update({ vendor_statement_id: statement.id });
      await audit(trx, {
        req,
        action: 'vendor_statement_created',
        entityType: 'vendor_statement',
        entityId: statement.id,
        after: {
          month,
          lines: lines.length,
          grossPaisa: gross,
          creditsPaisa: creditTotal,
          totalPaisa: gross - creditTotal,
        },
      });
      return statement.id;
    });
  }

  async function getStatement(id) {
    const s = await statementsWithBalance().where('s.id', id).first();
    if (!s) throw notFound(STATEMENT_NOT_FOUND);
    const lines = await db('order_lines as l')
      .join('orders as o', 'o.id', 'l.order_id')
      .join('campuses as c', 'c.id', 'o.campus_id')
      .leftJoin('users as rb', 'rb.id', 'l.delivered_by')
      .where('l.vendor_statement_id', id)
      .orderBy('l.delivered_at')
      .select(lineColumns);
    const credits = await db('reissues as r')
      .join('orders as o', 'o.id', 'r.order_id')
      .join('campuses as c', 'c.id', 'r.campus_id')
      .where('r.vendor_statement_id', id)
      .orderBy('r.created_at')
      .select(creditColumns);
    const payments = await db('vendor_payments as p')
      .join('users as u', 'u.id', 'p.recorded_by')
      .where('p.statement_id', id)
      .orderBy('p.paid_at')
      .select('p.*', 'u.full_name as recorded_by_name');
    return {
      ...statementView(s),
      lines: lines.map(lineView),
      credits: credits.map(creditView),
      payments: payments.map((p) => ({
        id: p.id,
        amountPaisa: p.amount_paisa,
        method: p.method,
        reference: p.reference,
        note: p.note,
        paidAt: p.paid_at,
        recordedByName: p.recorded_by_name,
      })),
    };
  }

  async function recordPayment(req, statementId, { amountPaisa, method, reference, note }) {
    await db.transaction(async (trx) => {
      // Statements are read-only for the app (no UPDATE right, so no row lock); an advisory lock
      // stops two payments on the same statement from both passing the "not more than owed" check.
      await trx.raw("SELECT pg_advisory_xact_lock(hashtext('vendor_statement'), ?)", [statementId]);
      const s = await trx('vendor_statements').where({ id: statementId }).first();
      if (!s) throw notFound(STATEMENT_NOT_FOUND);
      const { paid } = await trx('vendor_payments')
        .where({ statement_id: statementId })
        .sum({ paid: 'amount_paisa' })
        .first();
      const balance = s.total_paisa - Number(paid ?? 0);
      if (amountPaisa > balance) {
        const message = `That is more than what is still owed on this statement (${formatPaisa(Math.max(0, balance))}).`;
        throw conflict(message, { amountPaisa: message });
      }
      const [payment] = await trx('vendor_payments')
        .insert({
          statement_id: statementId,
          amount_paisa: amountPaisa,
          method,
          reference: reference || null,
          note: note || null,
          recorded_by: req.user.id,
        })
        .returning('*');
      await audit(trx, {
        req,
        action: 'vendor_payment_recorded',
        entityType: 'vendor_statement',
        entityId: statementId,
        after: { paymentId: payment.id, amountPaisa, method, reference: reference || null },
      });
    });
    return getStatement(statementId);
  }

  async function statementPdf(id) {
    const s = await getStatement(id);
    const doc = createDocument({ title: `Vendor statement — ${s.monthLabel}`, subtitle: 'SKANS — all campuses' });
    keyValues(doc, [
      ['Books delivered', s.lineCount],
      ['Pages', s.pages],
      ['Printing cost', formatPaisa(s.grossPaisa)],
      ...(s.creditsPaisa ? [['Credits (vendor fault)', formatPaisa(s.creditsPaisa)]] : []),
      ['Total payable', formatPaisa(s.totalPaisa)],
      ['Paid so far', formatPaisa(s.paidPaisa)],
      ['Still owed', formatPaisa(s.balancePaisa)],
      ['Lines changed after pickup/payment (marked *)', s.editedLineCount],
    ]);
    heading(doc, 'Delivered books');
    table(
      doc,
      [
        { header: 'Delivered', value: (l) => formatDate(l.deliveredAt), width: 1.1 },
        { header: 'Order', value: (l) => `${l.orderNumber}${l.edited ? ' *' : ''}`, width: 1.3 },
        { header: 'Book', value: (l) => `${l.courseCode} ${l.title}`, width: 2.3 },
        { header: 'Received by', value: (l) => l.receivedByName ?? '', width: 1.3 },
        { header: 'Pages', key: 'pageCount', width: 0.6, align: 'right' },
        { header: 'Rate', value: (l) => formatPaisa(l.vendorRatePaisa, { symbol: false }), width: 0.7, align: 'right' },
        { header: 'Cost', value: (l) => formatPaisa(l.vendorCostPaisa, { symbol: false }), width: 1, align: 'right' },
      ],
      s.lines,
      {
        fontSize: 8,
        totals: {
          deliveredAt: 'Total',
          pageCount: s.pages,
          vendorCostPaisa: formatPaisa(s.grossPaisa, { symbol: false }),
        },
      },
    );
    if (s.credits.length) {
      heading(doc, 'Credits for vendor mistakes');
      table(
        doc,
        [
          { header: 'Date', value: (r) => formatDate(r.createdAt), width: 1 },
          { header: 'Order', key: 'orderNumber', width: 1.2 },
          { header: 'Reason', value: (r) => `${CREDIT_REASON_LABELS[r.reason]}: ${r.note}`, width: 3.5 },
          { header: 'Credit', value: (r) => formatPaisa(r.creditPaisa, { symbol: false }), width: 1, align: 'right' },
        ],
        s.credits,
        { fontSize: 8 },
      );
    }
    if (s.payments.length) {
      heading(doc, 'Payments made');
      table(
        doc,
        [
          { header: 'Date', value: (p) => formatDateTime(p.paidAt), width: 1.5 },
          { header: 'How', value: (p) => VENDOR_PAYMENT_METHOD_LABELS[p.method], width: 1 },
          { header: 'Reference', value: (p) => p.reference ?? '', width: 1.5 },
          { header: 'Amount', value: (p) => formatPaisa(p.amountPaisa, { symbol: false }), width: 1, align: 'right' },
        ],
        s.payments,
        { fontSize: 8 },
      );
    }
    return finish(doc);
  }

  async function statementXlsx(id) {
    const s = await getStatement(id);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'SKANS';
    const money = '#,##0.00';
    const rupees = (paisa) => paisa / 100; // display only; the database keeps whole paisa

    const sum = wb.addWorksheet('Summary');
    sum.columns = [{ width: 42 }, { width: 18 }];
    sum.addRows([
      [`Vendor statement — ${s.monthLabel}`],
      [],
      ['Books delivered', s.lineCount],
      ['Pages', s.pages],
      ['Printing cost (Rs)', rupees(s.grossPaisa)],
      ['Credits for vendor mistakes (Rs)', rupees(s.creditsPaisa)],
      ['Total payable (Rs)', rupees(s.totalPaisa)],
      ['Paid so far (Rs)', rupees(s.paidPaisa)],
      ['Still owed (Rs)', rupees(s.balancePaisa)],
      ['Lines changed after pickup or payment', s.editedLineCount],
    ]);
    sum.getRow(1).font = { bold: true, size: 14 };
    for (const r of [5, 6, 7, 8, 9]) sum.getCell(`B${r}`).numFmt = money;

    const lines = wb.addWorksheet('Delivered books');
    lines.columns = [
      { header: 'Delivered', key: 'deliveredAt', width: 14 },
      { header: 'Campus', key: 'campusCode', width: 8 },
      { header: 'Order', key: 'orderNumber', width: 14 },
      { header: 'Course code', key: 'courseCode', width: 12 },
      { header: 'Title', key: 'title', width: 40 },
      { header: 'Pages printed', key: 'pageRanges', width: 24 },
      { header: 'Page count', key: 'pageCount', width: 11 },
      { header: 'Vendor rate (Rs)', key: 'rate', width: 15, style: { numFmt: money } },
      { header: 'Cost (Rs)', key: 'cost', width: 13, style: { numFmt: money } },
      { header: 'Received by', key: 'receivedByName', width: 20 },
      { header: 'Changed after pickup/payment', key: 'edited', width: 26 },
    ];
    for (const l of s.lines) {
      lines.addRow({
        ...l,
        deliveredAt: formatDate(l.deliveredAt),
        rate: rupees(l.vendorRatePaisa),
        cost: rupees(l.vendorCostPaisa),
        edited: l.edited ? 'CHANGED' : '',
      });
    }
    lines.getRow(1).font = { bold: true };
    lines.views = [{ state: 'frozen', ySplit: 1 }];

    // Only when credits are on record (reprints can no longer be made).
    const credits = wb.addWorksheet('Credits');
    credits.columns = [
      { header: 'Date', key: 'date', width: 14 },
      { header: 'Campus', key: 'campusCode', width: 8 },
      { header: 'Order', key: 'orderNumber', width: 14 },
      { header: 'Reason', key: 'reason', width: 12 },
      { header: 'Note', key: 'note', width: 50 },
      { header: 'Credit (Rs)', key: 'credit', width: 13, style: { numFmt: money } },
    ];
    for (const r of s.credits) {
      credits.addRow({
        ...r,
        date: formatDate(r.createdAt),
        reason: CREDIT_REASON_LABELS[r.reason],
        credit: rupees(r.creditPaisa),
      });
    }
    credits.getRow(1).font = { bold: true };
    if (!s.credits.length) wb.removeWorksheet(credits.id);

    const payments = wb.addWorksheet('Payments');
    payments.columns = [
      { header: 'Date', key: 'date', width: 20 },
      { header: 'How', key: 'how', width: 14 },
      { header: 'Reference', key: 'reference', width: 20 },
      { header: 'Amount (Rs)', key: 'amount', width: 14, style: { numFmt: money } },
      { header: 'Recorded by', key: 'recordedByName', width: 20 },
    ];
    for (const p of s.payments) {
      payments.addRow({
        ...p,
        date: formatDateTime(p.paidAt),
        how: VENDOR_PAYMENT_METHOD_LABELS[p.method],
        amount: rupees(p.amountPaisa),
      });
    }
    payments.getRow(1).font = { bold: true };

    return { buffer: await wb.xlsx.writeBuffer(), name: `vendor-statement-${s.month}.xlsx` };
  }

  // Every book received back from the vendor, newest first, with who received it, plus a total per person.
  async function receivedBooks({ campusId, staffId, page, pageSize }) {
    const base = db('order_lines as l')
      .join('orders as o', 'o.id', 'l.order_id')
      .join('campuses as c', 'c.id', 'o.campus_id')
      .join('users as rb', 'rb.id', 'l.delivered_by')
      .whereIn('l.line_status', DELIVERED)
      .modify((q) => campusId && q.where('o.campus_id', campusId));
    const people = await base
      .clone()
      .groupBy('rb.id', 'rb.full_name', 'c.code')
      .orderBy('c.code')
      .orderBy('rb.full_name')
      .select(
        'rb.id',
        'rb.full_name',
        'c.code as campus_code',
        db.raw('count(*)::int AS books'),
        db.raw('sum(l.page_count)::int AS pages'),
        db.raw('sum(l.vendor_cost_paisa)::bigint AS cost'),
      );
    const list = base.clone().modify((q) => staffId && q.where('l.delivered_by', staffId));
    const [{ count }] = await list.clone().count({ count: '*' });
    const rows = await list
      .leftJoin('vendor_pickups as p', 'p.id', 'l.pickup_id')
      .leftJoin('vendor_statements as s', 's.id', 'l.vendor_statement_id')
      .orderBy('l.delivered_at', 'desc')
      .orderBy('l.id', 'desc')
      .limit(pageSize)
      .offset((page - 1) * pageSize)
      .select([...lineColumns, 'p.pickup_number', 'p.vendor_person', 's.month as statement_month']);
    return {
      people: people.map((r) => ({
        staffId: r.id,
        fullName: r.full_name,
        campusCode: r.campus_code,
        books: r.books,
        pages: r.pages,
        costPaisa: r.cost,
      })),
      total: Number(count),
      page,
      pageSize,
      items: rows.map((l) => ({
        ...lineView(l),
        pickupNumber: l.pickup_number,
        vendorPerson: l.vendor_person,
        statementMonth: l.statement_month ? monthLabel(isoMonth(l.statement_month)) : null,
      })),
    };
  }

  return {
    summary,
    preview,
    createStatement,
    getStatement,
    recordPayment,
    statementPdf,
    statementXlsx,
    receivedBooks,
  };
}
