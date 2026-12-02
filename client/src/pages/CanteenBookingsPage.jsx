// Canteen receipts: search, open one (the bills can be opened again), print the receipt, (admin) delete.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BILL_TYPES,
  PAYMENT_METHOD_LABELS,
  ROLES,
  formatDate,
  formatDateTime,
  formatPaisa,
  pakistanDay,
} from '@skans/shared';
import { Icon } from '../components/Icon.jsx';
import {
  Alert,
  Button,
  Card,
  Field,
  Input,
  Loading,
  Modal,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  Table,
  Textarea,
} from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { printReceipt } from '../lib/print.jsx';

const PAGE_SIZE = 25;
const downloadClass =
  'inline-flex h-11 items-center gap-2 rounded-xl border border-edge bg-white px-4 font-semibold shadow-sm hover:border-slate-400';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthText = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const linkClass =
  'inline-flex h-9 items-center rounded-lg px-3 text-sm font-semibold text-brand-800 underline underline-offset-2';

function BookingModal({ id, onClose, onChanged }) {
  const { user } = useAuth();
  const [booking, setBooking] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [reason, setReason] = useState('');
  const isAdmin = user.role === ROLES.CAMPUS_ADMIN;

  useEffect(() => {
    api(`/canteen/bookings/${id}`)
      .then((r) => setBooking(r.booking))
      .catch((e) => setError(e.message));
  }, [id]);

  async function remove() {
    setBusy(true);
    setError('');
    try {
      await api(`/canteen/bookings/${id}`, { method: 'DELETE', body: { reason } });
      onChanged(`Deleted ${booking.number}. You can see it under “Deleted”.`, true);
    } catch (err) {
      setError(err.fields?.reason ?? err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={booking ? `Receipt ${booking.number}` : 'Receipt'}
      subtitle={booking && `${formatDateTime(booking.createdAt)} · taken by ${booking.staffName}`}
      footer={
        booking && (
          <>
            {isAdmin && !deleting && (
              <Button variant="secondary" onClick={() => setDeleting(true)}>
                Delete receipt
              </Button>
            )}
            <Button variant="secondary" onClick={() => printReceipt(booking)}>
              Print receipt
            </Button>
            <a
              className="inline-flex h-12 items-center rounded-xl border border-edge bg-white px-5 font-semibold shadow-sm hover:border-slate-400"
              href={`/api/canteen/bookings/${booking.id}/receipt.pdf`}
              target="_blank"
              rel="noreferrer"
            >
              Download PDF
            </a>
          </>
        )
      }
    >
      {!booking && !error && <Loading />}
      {error && (
        <Alert kind="error" className="mb-4">
          {error}
        </Alert>
      )}
      {booking && (
        <div className="space-y-5">
          <div className="grid gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-3">
            <div>
              <div className="text-sm text-muted">Canteen owner</div>
              <div className="font-semibold">{booking.canteen.ownerName}</div>
            </div>
            <div>
              <div className="text-sm text-muted">Canteen campus</div>
              <div className="font-semibold">{booking.canteen.campusName}</div>
            </div>
            <div>
              <div className="text-sm text-muted">Payment</div>
              <div className="font-semibold">
                {PAYMENT_METHOD_LABELS[booking.payment.method]}
                {booking.payment.reference && ` (ref ${booking.payment.reference})`}
              </div>
              {booking.payment.hasProof && (
                <a
                  className="text-sm font-semibold text-brand-800 underline"
                  href={`/api/canteen/bookings/${booking.id}/proof`}
                  target="_blank"
                  rel="noreferrer"
                >
                  View transfer picture
                </a>
              )}
            </div>
          </div>
          <Table
            rows={booking.lines}
            rowKey={(l) => l.lineNo}
            empty="No bills."
            columns={[
              {
                key: 'bill',
                label: 'Bill',
                render: (l) => <span className="font-semibold">{BILL_TYPES[l.billType]}</span>,
              },
              { key: 'month', label: 'Month', render: (l) => monthText(l.month) },
              { key: 'amount', label: 'Amount', align: 'right', render: (l) => formatPaisa(l.amountPaisa) },
              {
                key: 'file',
                label: 'Attached bill',
                align: 'right',
                render: (l) => (
                  <a
                    className={linkClass}
                    href={`/api/canteen/bookings/${booking.id}/bills/${l.lineNo}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {l.billMime === 'application/pdf' ? 'Open PDF' : 'Open picture'}
                  </a>
                ),
              },
            ]}
          />
          <div className="text-right text-lg">
            Total paid: <b>{formatPaisa(booking.totalPaisa)}</b>
          </div>
          {deleting && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4">
              <Field label="Why is this receipt being deleted?">
                {({ id: i }) => <Textarea id={i} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}
              </Field>
              <div className="mt-3 flex gap-3">
                <Button variant="danger" onClick={remove} loading={busy} disabled={reason.trim().length < 3}>
                  Yes, delete it
                </Button>
                <Button variant="secondary" onClick={() => setDeleting(false)}>
                  Keep it
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

export default function CanteenBookingsPage() {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [openId, setOpenId] = useState(null);
  const timer = useRef(null);
  const [term, setTerm] = useState('');
  const { user } = useAuth();
  const isStaff = user.role === ROLES.STAFF;
  const today = pakistanDay();
  const [staffId, setStaffId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [takers, setTakers] = useState([]);
  const [deletedView, setDeletedView] = useState(false);
  const [campusId, setCampusId] = useState('');
  const [campuses, setCampuses] = useState([]);
  const isAccountant = user.role === ROLES.ACCOUNTANT;

  useEffect(() => {
    if (!isStaff)
      api('/canteen/takers')
        .then((d) => setTakers(d.items))
        .catch(() => {});
  }, [isStaff]);
  useEffect(() => {
    if (isAccountant)
      api('/campuses')
        .then((d) => setCampuses(d.items))
        .catch(() => {});
  }, [isAccountant]);

  // The same search, person and dates are used for the list and for the Excel / PDF downloads.
  const filterQuery = new URLSearchParams({
    ...(term && { q: term }),
    ...(staffId === 'me' && { mine: '1' }),
    ...(staffId && staffId !== 'me' && { staffId }),
    ...(from && { from }),
    ...(to && { to }),
    ...(campusId && { campusId }),
  }).toString();

  const load = useCallback(() => {
    api(
      `/canteen/bookings${deletedView ? '/deleted' : ''}?${filterQuery}${filterQuery ? '&' : ''}page=${page}&pageSize=${PAGE_SIZE}`,
    )
      .then((d) => {
        setData(d);
        setError('');
      })
      .catch((e) => setError(e.message));
  }, [filterQuery, page, deletedView]);
  useEffect(load, [load]);

  const filter = (setter) => (value) => {
    setter(value);
    setPage(1);
  };

  function onSearch(value) {
    setQ(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setTerm(value);
      setPage(1);
    }, 250);
  }

  // The Deleted view: what was deleted, by whom, when and why (kept for audit).
  const deletedColumns = [
    { key: 'number', label: 'Receipt', render: (b) => <span className="font-semibold">{b.number}</span> },
    {
      key: 'deleted',
      label: 'Deleted',
      render: (b) => (
        <>
          {formatDateTime(b.deletedAt)}
          <div className="text-sm text-muted">by {b.deletedByName}</div>
        </>
      ),
    },
    { key: 'reason', label: 'Why', render: (b) => b.deleteReason },
    { key: 'student', label: 'Canteen owner', render: (b) => b.canteen.ownerName },
    { key: 'item', label: 'Bills', render: (b) => b.bills.summary },
    { key: 'total', label: 'Paid', align: 'right', render: (b) => formatPaisa(b.totalPaisa) },
    { key: 'staff', label: 'Taken by', render: (b) => b.staffName },
  ];
  const columns = deletedView
    ? deletedColumns
    : [
        { key: 'number', label: 'Receipt', render: (b) => <span className="font-semibold">{b.number}</span> },
        { key: 'date', label: 'Date', render: (b) => formatDateTime(b.createdAt) },
        { key: 'owner', label: 'Canteen owner', render: (b) => b.canteen.ownerName },
        { key: 'campus', label: 'Canteen campus', render: (b) => b.canteen.campusCode },
        { key: 'bills', label: 'Bills', render: (b) => b.bills.summary },
        {
          key: 'total',
          label: 'Paid',
          align: 'right',
          render: (b) => formatPaisa(b.totalPaisa),
        },
        { key: 'staff', label: 'Taken by', render: (b) => b.staffName },
      ];

  return (
    <>
      <PageHeader
        title="Canteen receipts"
        subtitle="Search by receipt number, owner or bill."
        actions={
          <>
            <a
              className={deletedView ? 'hidden' : downloadClass}
              href={`/api/canteen/bookings/export.xlsx?${filterQuery}`}
            >
              <Icon name="ledger" className="h-5 w-5" />
              Excel
            </a>
            <a
              className={deletedView ? 'hidden' : downloadClass}
              href={`/api/canteen/bookings/export.pdf?${filterQuery}`}
              target="_blank"
              rel="noopener"
            >
              <Icon name="printer" className="h-5 w-5" />
              PDF
            </a>
          </>
        }
      />
      {notice && (
        <Alert
          kind="success"
          className="mb-4"
          action={
            <Button size="sm" variant="ghost" onClick={() => setNotice('')}>
              Close
            </Button>
          }
        >
          {notice}
        </Alert>
      )}
      {error && (
        <Alert kind="error" className="mb-4">
          {error}
        </Alert>
      )}
      <SearchInput
        className="mb-4 max-w-xl"
        placeholder="Search…"
        aria-label="Search receipts"
        value={q}
        onChange={(e) => onSearch(e.target.value)}
      />
      <div className="mb-4 flex flex-wrap items-end gap-4">
        {isAccountant && (
          <Field label="Campus" className="w-full sm:w-48">
            {({ id }) => (
              <Select
                id={id}
                value={campusId}
                onChange={(e) => {
                  setCampusId(e.target.value);
                  setStaffId('');
                  setPage(1);
                }}
              >
                <option value="">All campuses</option>
                {campuses.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.code}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        {!isStaff && !deletedView && (
          <Field label="Taken by" className="w-full sm:w-64">
            {({ id }) => (
              <Select id={id} value={staffId} onChange={(e) => filter(setStaffId)(e.target.value)}>
                <option value="">Everyone</option>
                {user.role !== ROLES.ACCOUNTANT && <option value="me">Only my receipts</option>}
                {takers
                  .filter((t) => t.id !== user.id && (!campusId || String(t.campusId) === campusId))
                  .map((t) => (
                    <option key={t.id} value={String(t.id)}>
                      {t.fullName}
                      {t.active ? '' : ' (turned off)'}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
        )}
        <Field label="From" className="w-full sm:w-44">
          {({ id }) => (
            <Input
              id={id}
              type="date"
              value={from}
              max={to || today}
              onChange={(e) => filter(setFrom)(e.target.value)}
            />
          )}
        </Field>
        <Field label="To" className="w-full sm:w-44">
          {({ id }) => (
            <Input
              id={id}
              type="date"
              value={to}
              min={from || undefined}
              max={today}
              onChange={(e) => filter(setTo)(e.target.value)}
            />
          )}
        </Field>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              setFrom(today);
              setTo(today);
              setPage(1);
            }}
          >
            Today
          </Button>
          {(from || to) && (
            <Button
              variant="secondary"
              onClick={() => {
                setFrom('');
                setTo('');
                setPage(1);
              }}
            >
              All dates
            </Button>
          )}
          <Button
            variant={deletedView ? 'primary' : 'secondary'}
            aria-pressed={deletedView}
            onClick={() => {
              setDeletedView(!deletedView);
              setPage(1);
            }}
          >
            {deletedView ? 'Showing deleted' : 'Deleted'}
          </Button>
        </div>
      </div>
      {data && (from || to) && (
        <p className="mb-3 text-brand-900">
          <b>{data.total}</b> receipt{data.total === 1 ? '' : 's'}{' '}
          {from && from === to
            ? `on ${formatDate(from)}`
            : [from && `from ${formatDate(from)}`, to && `up to ${formatDate(to)}`].filter(Boolean).join(' ')}
        </p>
      )}
      <Card padded={false}>
        {data ? (
          <>
            <Table
              columns={columns}
              rows={data.items}
              onRowClick={deletedView ? undefined : (b) => setOpenId(b.id)}
              empty={
                deletedView && !(term || from || to)
                  ? 'Nothing was deleted.'
                  : term || from || to || staffId
                    ? 'No receipt matches your search or filters.'
                    : 'No receipts yet.'
              }
            />
            <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} onPage={setPage} />
          </>
        ) : (
          <Loading />
        )}
      </Card>
      {openId && (
        <BookingModal
          key={openId}
          id={openId}
          onClose={() => setOpenId(null)}
          onChanged={(message, closed) => {
            setNotice(message);
            if (closed) setOpenId(null);
            load();
          }}
        />
      )}
    </>
  );
}
