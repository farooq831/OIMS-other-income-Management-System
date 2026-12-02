// Campus sales sent to the accounts office. The campus admin picks days and attaches receipts;
// the accountant checks them and clears the dues.
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DEPOSIT_RECEIPT_KINDS,
  DEPOSIT_STATUS_LABELS,
  ROLES,
  formatDate,
  formatDateTime,
  formatPaisa,
} from '@skans/shared';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  FilePicker,
  Input,
  Loading,
  Modal,
  PageHeader,
  Pagination,
  Select,
  Table,
  cx,
} from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { ModuleContext, ModuleTabs, useModule, useMoneyModule, withModule } from '../lib/moneyModule.jsx';

const dayText = (d) => formatDate(`${d}T12:00:00+05:00`);
const STATUS_TONE = { pending: 'amber', approved: 'green', rejected: 'red' };
const MAX_RECEIPTS = 5;
const downloadClass =
  'inline-flex h-9 items-center rounded-xl border border-edge bg-white px-4 text-sm font-semibold shadow-sm hover:border-slate-400';

// "1,250.50" -> 125050 (whole paisa). Returns null when it is not a valid amount.
function rupeesToPaisa(text) {
  const clean = String(text).replace(/[,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const [whole, frac = ''] = clean.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

function Tile({ label, value, tone }) {
  return (
    <div className="rounded-2xl border border-line bg-white p-4 shadow-sm">
      <div className="text-sm font-semibold text-muted">{label}</div>
      <div className={cx('mt-1 text-2xl font-bold', tone)}>{value}</div>
    </div>
  );
}

// One deposit with its days, receipts and (for the accountant) the decision buttons.
function DepositCard({ deposit, onDecide }) {
  const [look, setLook] = useState(null);
  return (
    <div className="rounded-2xl border border-line bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-lg font-bold">
            {formatPaisa(deposit.totalPaisa)} · {deposit.campusCode}
          </div>
          <div className="text-sm text-muted">
            Sent {formatDateTime(deposit.submittedAt)} by {deposit.submittedByName}
          </div>
        </div>
        <Badge tone={STATUS_TONE[deposit.status]}>{DEPOSIT_STATUS_LABELS[deposit.status]}</Badge>
      </div>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <div>
          <div className="mb-1 text-sm font-semibold text-muted">Days (click a day to check it)</div>
          <ul>
            {deposit.days.map((d) => (
              <li key={d.day} className="flex justify-between gap-4">
                <button
                  type="button"
                  className="inline-flex min-h-11 items-center text-left text-brand-800 underline"
                  onClick={() => setLook(d)}
                >
                  {dayText(d.day)}
                </button>
                <span className="tabular-nums">{formatPaisa(d.amountPaisa)}</span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <div className="mb-1 text-sm font-semibold text-muted">Receipts</div>
          <ul>
            {deposit.receipts.map((r) => (
              <li key={r.id} className="flex justify-between gap-4">
                <a
                  className="inline-flex min-h-11 items-center text-brand-800 underline"
                  href={`/api/deposits/receipts/${r.id}/picture`}
                  target="_blank"
                  rel="noopener"
                >
                  {DEPOSIT_RECEIPT_KINDS[r.kind]}
                  {r.reference && ` · ${r.reference}`}
                </a>
                <span className="tabular-nums">{formatPaisa(r.amountPaisa)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      {deposit.note && <p className="mt-3 text-sm">Note: {deposit.note}</p>}
      {deposit.status !== 'pending' && (
        <p className={cx('mt-3 text-sm', deposit.status === 'rejected' && 'text-red-800')}>
          {deposit.status === 'approved' ? 'Approved' : 'Sent back'} by {deposit.reviewedByName},{' '}
          {formatDateTime(deposit.reviewedAt)}
          {deposit.reviewNote && ` · ${deposit.reviewNote}`}
        </p>
      )}
      {onDecide && deposit.status === 'pending' && (
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={() => onDecide(deposit, 'rejected')}>
            Send back
          </Button>
          <Button onClick={() => onDecide(deposit, 'approved')}>Approve</Button>
        </div>
      )}
      {look && (
        <StaffModal
          day={look.day}
          campusId={deposit.campusId}
          sentPaisa={look.amountPaisa}
          onClose={() => setLook(null)}
        />
      )}
    </div>
  );
}

// The deposits that cover one day: receipts, who sent them and who approved them.
function DayDepositsModal({ day, onClose }) {
  const module = useModule();
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api(withModule(`/deposits/days/${day}/deposits`, module))
      .then((r) => setItems(r.items))
      .catch((e) => setError(e.message));
  }, [day, module]);
  return (
    <Modal open wide onClose={onClose} title={`Receipts for ${dayText(day)}`}>
      {error && <Alert kind="error">{error}</Alert>}
      {!items && !error ? (
        <Loading />
      ) : (
        <div className="space-y-3">
          {(items ?? []).map((d) => (
            <DepositCard key={d.id} deposit={d} />
          ))}
          {items && !items.length && <p className="text-muted">Nothing has been sent for this day yet.</p>}
        </div>
      )}
    </Modal>
  );
}

// The orders of one day (student name and VU ID), so the amount can be checked against the money sent.
function StaffModal({ day, campusId, sentPaisa, onClose }) {
  const module = useModule();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api(withModule(`/deposits/days/${day}/orders${campusId ? `?campusId=${campusId}` : ''}`, module))
      .then((r) => setRows(r.items))
      .catch((e) => setError(e.message));
  }, [day, campusId, module]);
  const total = (rows ?? []).reduce((t, r) => t + r.amountPaisa, 0);
  return (
    <Modal
      open
      onClose={onClose}
      title={`Sales of ${dayText(day)}`}
      subtitle={rows ? `${rows.length} order${rows.length === 1 ? '' : 's'}` : ''}
      wide
      footer={
        rows && (
          <div className="mr-auto text-lg">
            Total <b>{formatPaisa(total)}</b>
            {sentPaisa != null && (
              <>
                {' '}
                · sent in this deposit <b>{formatPaisa(sentPaisa)}</b>
              </>
            )}
          </div>
        )
      }
    >
      {error && <Alert kind="error">{error}</Alert>}
      {!rows && !error ? (
        <Loading />
      ) : (
        <Table
          rows={rows ?? []}
          rowKey={(r) => r.orderId}
          empty="No sales."
          columns={[
            { key: 'o', label: 'Order', className: 'whitespace-nowrap', render: (r) => <b>{r.orderNumber}</b> },
            {
              key: 's',
              label: 'Student',
              render: (r) => (
                <>
                  <div className="font-medium">{r.studentName}</div>
                  <div className="text-sm text-muted">{r.vuId}</div>
                </>
              ),
            },
            { key: 'by', label: 'Taken by', render: (r) => r.takenBy },
            ...((rows ?? []).some((r) => r.scrapId)
              ? [
                  {
                    key: 'mail',
                    label: 'Mail attachment',
                    render: (r) =>
                      r.scrapId ? (
                        <a
                          className="inline-flex min-h-11 items-center font-semibold text-brand-800 underline"
                          href={`/api/scrap/bookings/${r.scrapId}/mail`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Open the PDF
                        </a>
                      ) : null,
                  },
                ]
              : []),
            { key: 'a', label: 'Amount', align: 'right', render: (r) => <b>{formatPaisa(r.amountPaisa)}</b> },
          ]}
        />
      )}
    </Modal>
  );
}

const emptyReceipt = () => ({ key: crypto.randomUUID(), kind: 'bank_deposit', amount: '', reference: '', file: null });

function SendModal({ days, total, onClose, onDone }) {
  const module = useModule();
  const [receipts, setReceipts] = useState([emptyReceipt()]);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const change = (key, patch) => setReceipts((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const paisa = receipts.map((r) => rupeesToPaisa(r.amount));
  const sum = paisa.reduce((t, p) => t + (p ?? 0), 0);
  const complete = receipts.every((r, i) => paisa[i] > 0 && r.file);
  const same = sum === total;

  async function send() {
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      form.append(
        'data',
        JSON.stringify({
          module,
          days,
          note,
          receipts: receipts.map((r, i) => ({ kind: r.kind, amountPaisa: paisa[i], reference: r.reference })),
        }),
      );
      for (const r of receipts) form.append('receipts', r.file);
      await api('/deposits', { method: 'POST', form });
      onDone();
    } catch (err) {
      setError(err.fields?.receipts ?? err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title="Send to accounts"
      subtitle={`${days.length} day${days.length === 1 ? '' : 's'} · ${formatPaisa(total)} to send`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={send} loading={busy} disabled={!complete || !same}>
            Send {formatPaisa(total)}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Alert kind="error">{error}</Alert>}
        <p>
          Add the receipts for this money: the bank deposit slip for the cash, and the transfer screenshots for the bank
          transfers. Their amounts must add up to <b>{formatPaisa(total)}</b>.
        </p>
        {receipts.map((r, i) => (
          <div key={r.key} className="space-y-3 rounded-xl border border-line p-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Receipt">
                {({ id }) => (
                  <Select id={id} value={r.kind} onChange={(e) => change(r.key, { kind: e.target.value })}>
                    {Object.entries(DEPOSIT_RECEIPT_KINDS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field
                label="Amount (Rs)"
                error={r.amount && paisa[i] == null ? 'Enter an amount like 2500 or 2500.50' : undefined}
              >
                {({ id }) => (
                  <Input
                    id={id}
                    inputMode="decimal"
                    value={r.amount}
                    onChange={(e) => change(r.key, { amount: e.target.value })}
                  />
                )}
              </Field>
              <Field label="Slip or reference number" optional>
                {({ id }) => (
                  <Input id={id} value={r.reference} onChange={(e) => change(r.key, { reference: e.target.value })} />
                )}
              </Field>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <FilePicker
                file={r.file}
                aria-label={`Picture of receipt ${i + 1}`}
                label="Attach receipt picture"
                onChange={(file) => change(r.key, { file })}
              />
              {receipts.length > 1 && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setReceipts((rs) => rs.filter((x) => x.key !== r.key))}
                >
                  Remove
                </Button>
              )}
            </div>
          </div>
        ))}
        {receipts.length < MAX_RECEIPTS && (
          <Button variant="secondary" onClick={() => setReceipts((rs) => [...rs, emptyReceipt()])}>
            + Add another receipt
          </Button>
        )}
        <div
          className={cx(
            'flex justify-between rounded-xl p-3 font-semibold',
            same ? 'bg-green-50 text-green-900' : 'bg-amber-50 text-amber-900',
          )}
        >
          <span>Receipts: {formatPaisa(sum)}</span>
          <span>{same ? 'Matches' : `Still to match: ${formatPaisa(Math.abs(total - sum))}`}</span>
        </div>
        <Field label="Note" optional>
          {({ id }) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
      </div>
    </Modal>
  );
}

function AdminView() {
  const module = useModule();
  const [data, setData] = useState(null);
  const [history, setHistory] = useState(null);
  const [sentBack, setSentBack] = useState([]);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(new Set());
  const [staffDay, setStaffDay] = useState(null);
  const [receiptDay, setReceiptDay] = useState(null);
  const [filter, setFilter] = useState('all');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(() => {
    api(withModule('/deposits/days', module))
      .then(setData)
      .catch((e) => setError(e.message));
    api(withModule('/deposits?status=rejected&page=1&pageSize=20', module))
      .then((r) => setSentBack(r.items))
      .catch((e) => setError(e.message));
    api(withModule(`/deposits?page=${page}&pageSize=10`, module))
      .then(setHistory)
      .catch((e) => setError(e.message));
  }, [page, module]);
  useEffect(load, [load]);

  const dueDays = useMemo(() => (data?.days ?? []).filter((d) => d.duePaisa > 0), [data]);
  // A sent-back deposit stays on top until its days have been sent again.
  const openSentBack = sentBack.filter((d) => d.days.some((x) => dueDays.some((due) => due.day === x.day)));
  const shownDays = (data?.days ?? []).filter((d) => filter === 'all' || d.state === filter);
  const chosen = dueDays.filter((d) => selected.has(d.day));
  const total = chosen.reduce((t, d) => t + d.duePaisa, 0);
  const toggle = (day) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(day)) next.delete(day);
      else next.add(day);
      return next;
    });

  const stateBadge = (d) =>
    d.state === 'due' ? (
      <Badge tone="red">{d.pendingPaisa + d.approvedPaisa > 0 ? 'More to send' : 'To send'}</Badge>
    ) : d.state === 'pending' ? (
      <Badge tone="amber">Waiting for accounts</Badge>
    ) : (
      <Badge tone="green">Cleared</Badge>
    );

  return (
    <>
      <PageHeader
        title="Send sales to accounts"
        subtitle="Collect the sales from your staff, pay them to the bank, and send the receipts here."
      />
      {notice && (
        <Alert kind="success" className="mb-4">
          {notice}
        </Alert>
      )}
      {error && (
        <Alert kind="error" className="mb-4">
          {error}
        </Alert>
      )}
      {openSentBack.map((d) => (
        <Alert key={d.id} kind="error" title={`Sent back by accounts: ${formatPaisa(d.totalPaisa)}`} className="mb-4">
          <p className="font-semibold">Reason: {d.reviewNote}</p>
          <p>
            {d.days.map((x) => dayText(x.day)).join(', ')} · {d.reviewedByName}, {formatDateTime(d.reviewedAt)}
          </p>
          <p>Please fix it and send those days again. They show as "To send" below.</p>
        </Alert>
      ))}
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Tile label="Still to send" value={formatPaisa(data?.duePaisa ?? 0)} tone="text-red-800" />
        <Tile label="Waiting for accounts" value={formatPaisa(data?.pendingPaisa ?? 0)} tone="text-amber-900" />
        <Tile label="Approved" value={formatPaisa(data?.approvedPaisa ?? 0)} tone="text-green-800" />
      </div>

      <Card
        title="Daily sales"
        subtitle="Tick the days you are sending. The amount is added up for you."
        padded={false}
        className="mb-6"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <a className={downloadClass} href={`/api/deposits/export.xlsx?state=${filter}&module=${module}`}>
              Excel
            </a>
            <a
              className={downloadClass}
              href={`/api/deposits/export.pdf?state=${filter}&module=${module}`}
              target="_blank"
              rel="noopener"
            >
              PDF
            </a>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                setSelected(selected.size === dueDays.length ? new Set() : new Set(dueDays.map((d) => d.day)))
              }
              disabled={!dueDays.length}
            >
              {selected.size === dueDays.length && dueDays.length ? 'Untick all' : 'Tick all days to send'}
            </Button>
          </div>
        }
      >
        <div className="flex flex-wrap gap-2 border-b border-line px-4 py-3" role="tablist" aria-label="Show days">
          {[
            ['all', 'All days'],
            ['due', 'To send'],
            ['pending', 'Waiting for accounts'],
            ['cleared', 'Cleared'],
          ].map(([key, label]) => (
            <button
              key={key}
              role="tab"
              aria-selected={filter === key}
              onClick={() => setFilter(key)}
              className={cx(
                'h-10 rounded-lg border-2 px-4 font-semibold',
                filter === key
                  ? 'border-brand-800 bg-brand-800 text-white'
                  : 'border-line bg-white hover:border-slate-500',
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <Table
          rowKey={(d) => d.day}
          rows={shownDays}
          empty={data ? (filter === 'all' ? 'No sales yet.' : 'No days here.') : 'Loading…'}
          columns={[
            {
              key: 'pick',
              label: <span className="sr-only">Choose</span>,
              render: (d) =>
                d.duePaisa > 0 ? (
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-brand-800"
                    aria-label={`Send ${dayText(d.day)}`}
                    checked={selected.has(d.day)}
                    onChange={() => toggle(d.day)}
                  />
                ) : null,
            },
            { key: 'day', label: 'Day', className: 'whitespace-nowrap', render: (d) => <b>{dayText(d.day)}</b> },
            { key: 'cash', label: 'Cash', align: 'right', render: (d) => formatPaisa(d.cashPaisa) },
            { key: 'tr', label: 'Bank transfer', align: 'right', render: (d) => formatPaisa(d.transferPaisa) },
            { key: 'sales', label: 'Total sales', align: 'right', render: (d) => formatPaisa(d.salesPaisa) },
            {
              key: 'sent',
              label: 'Already sent',
              align: 'right',
              render: (d) => formatPaisa(d.pendingPaisa + d.approvedPaisa),
            },
            { key: 'due', label: 'To send', align: 'right', render: (d) => <b>{formatPaisa(d.duePaisa)}</b> },
            { key: 'state', label: 'Status', render: stateBadge },
            {
              key: 'staff',
              label: <span className="sr-only">Orders</span>,
              align: 'right',
              render: (d) => (
                <div className="flex justify-end gap-2">
                  {d.pendingPaisa + d.approvedPaisa > 0 && (
                    <Button size="sm" variant="secondary" onClick={() => setReceiptDay(d.day)}>
                      Receipts
                    </Button>
                  )}
                  <Button size="sm" variant="secondary" onClick={() => setStaffDay(d.day)}>
                    Orders
                  </Button>
                </div>
              ),
            },
          ]}
        />
        {chosen.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-brand-50 px-4 py-3">
            <span className="text-lg">
              <b>{chosen.length}</b> day{chosen.length === 1 ? '' : 's'} chosen · <b>{formatPaisa(total)}</b>
            </span>
            <Button onClick={() => setSending(true)}>Add receipts and send</Button>
          </div>
        )}
      </Card>

      <h2 className="mb-3 text-xl font-semibold">Sent to accounts</h2>
      <div className="space-y-3">
        {(history?.items ?? []).map((d) => (
          <DepositCard key={d.id} deposit={d} />
        ))}
        {history && !history.items.length && <p className="text-muted">Nothing sent yet.</p>}
      </div>
      {history && <Pagination page={history.page} pageSize={history.pageSize} total={history.total} onPage={setPage} />}

      {staffDay && <StaffModal day={staffDay} onClose={() => setStaffDay(null)} />}
      {receiptDay && <DayDepositsModal day={receiptDay} onClose={() => setReceiptDay(null)} />}
      {sending && (
        <SendModal
          days={chosen.map((d) => d.day)}
          total={total}
          onClose={() => setSending(false)}
          onDone={() => {
            setSending(false);
            setSelected(new Set());
            setNotice('Sent. The accounts office will check your receipts.');
            load();
          }}
        />
      )}
    </>
  );
}

function AccountantView() {
  const module = useModule();
  const [summary, setSummary] = useState(null);
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [backing, setBacking] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api(withModule('/deposits/summary', module))
      .then(setSummary)
      .catch((e) => setError(e.message));
    api(withModule(`/deposits?status=${status}&page=${page}&pageSize=10`, module))
      .then(setData)
      .catch((e) => setError(e.message));
  }, [status, page, module]);
  useEffect(load, [load]);

  async function decide(deposit, decision, text = '') {
    setBusy(true);
    setError('');
    try {
      await api(`/deposits/${deposit.id}/review`, { method: 'POST', body: { decision, note: text } });
      setNotice(
        decision === 'approved'
          ? `Approved ${formatPaisa(deposit.totalPaisa)} from ${deposit.campusCode}.`
          : `Sent back to ${deposit.campusCode}. Those days are due again.`,
      );
      setBacking(null);
      setNote('');
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Deposits"
        subtitle="Receipts sent by the campus admins for the campus sales. Check them, then approve or send back."
      />
      {notice && (
        <Alert kind="success" className="mb-4">
          {notice}
        </Alert>
      )}
      {error && (
        <Alert kind="error" className="mb-4">
          {error}
        </Alert>
      )}
      <div className="mb-6 grid gap-4 sm:grid-cols-2">
        {(summary?.items ?? []).map((c) => (
          <Card key={c.campusId} title={c.name}>
            <dl className="grid grid-cols-3 gap-3">
              <div>
                <dt className="text-sm font-semibold text-muted">Not yet sent</dt>
                <dd className="text-xl font-bold text-red-800">{formatPaisa(c.duePaisa)}</dd>
              </div>
              <div>
                <dt className="text-sm font-semibold text-muted">Waiting for you</dt>
                <dd className="text-xl font-bold text-amber-900">{formatPaisa(c.pendingPaisa)}</dd>
              </div>
              <div>
                <dt className="text-sm font-semibold text-muted">Approved</dt>
                <dd className="text-xl font-bold text-green-800">{formatPaisa(c.approvedPaisa)}</dd>
              </div>
            </dl>
          </Card>
        ))}
      </div>
      <div className="mb-4 flex flex-wrap gap-2" role="tablist">
        {[
          ['pending', `Waiting for you${summary ? ` (${summary.pendingCount})` : ''}`],
          ['all', 'All deposits'],
        ].map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={status === key}
            onClick={() => {
              setStatus(key);
              setPage(1);
            }}
            className={cx(
              'h-11 rounded-lg border-2 px-4 font-semibold',
              status === key
                ? 'border-brand-800 bg-brand-800 text-white'
                : 'border-line bg-white hover:border-slate-500',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="space-y-3">
        {(data?.items ?? []).map((d) => (
          <DepositCard
            key={d.id}
            deposit={d}
            onDecide={(dep, decision) => (decision === 'approved' ? decide(dep, 'approved') : setBacking(dep))}
          />
        ))}
        {data && !data.items.length && <p className="text-muted">Nothing here.</p>}
      </div>
      {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      <Modal
        open={Boolean(backing)}
        onClose={() => setBacking(null)}
        title="Send back"
        footer={
          <>
            <Button variant="secondary" onClick={() => setBacking(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={busy}
              disabled={note.trim().length < 3}
              onClick={() => decide(backing, 'rejected', note)}
            >
              Send back
            </Button>
          </>
        }
      >
        {backing && (
          <div className="space-y-3">
            <p>
              {formatPaisa(backing.totalPaisa)} from {backing.campusCode}. Those days become due again.
            </p>
            <Field label="Why is it sent back?" hint="For example: slip is unclear, amount does not match the bank.">
              {({ id }) => <Input id={id} autoFocus value={note} onChange={(e) => setNote(e.target.value)} />}
            </Field>
          </div>
        )}
      </Modal>
    </>
  );
}

export default function DepositsPage() {
  const { user } = useAuth();
  const { module, setModule, options } = useMoneyModule(user);
  return (
    <ModuleContext.Provider value={module}>
      <ModuleTabs module={module} options={options} onChange={setModule} />
      {user.role === ROLES.ACCOUNTANT ? <AccountantView key={module} /> : <AdminView key={module} />}
    </ModuleContext.Provider>
  );
}
