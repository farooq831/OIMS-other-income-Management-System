// Short-course bookings: search, open one, print the receipt, fix the student's details, (admin) delete.
import { useCallback, useEffect, useRef, useState } from 'react';
import { PAYMENT_METHOD_LABELS, ROLES, formatDate, formatDateTime, formatPaisa, pakistanDay } from '@skans/shared';
import { Icon } from '../components/Icon.jsx';
import {
  Alert,
  Badge,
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

function BookingModal({ id, onClose, onChanged }) {
  const { user } = useAuth();
  const [booking, setBooking] = useState(null);
  const [form, setForm] = useState(null);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [reason, setReason] = useState('');
  const isAdmin = user.role === ROLES.CAMPUS_ADMIN;
  const canEdit = user.role !== ROLES.ACCOUNTANT;

  useEffect(() => {
    api(`/short/bookings/${id}`)
      .then((r) => {
        setBooking(r.booking);
        setForm(r.booking.student);
      })
      .catch((e) => setError(e.message));
  }, [id]);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function save() {
    setBusy(true);
    setError('');
    setErrors({});
    try {
      const r = await api(`/short/bookings/${id}`, { method: 'PUT', body: { student: form } });
      setBooking(r.booking);
      setForm(r.booking.student);
      onChanged('Saved. The details are updated.');
    } catch (err) {
      setErrors(err.fields ?? {});
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError('');
    try {
      await api(`/short/bookings/${id}`, { method: 'DELETE', body: { reason } });
      onChanged(`Deleted ${booking.number}.`, true);
    } catch (err) {
      setError(err.fields?.reason ?? err.message);
    } finally {
      setBusy(false);
    }
  }

  const changed = booking && form && JSON.stringify(form) !== JSON.stringify(booking.student);

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={booking ? `Booking ${booking.number}` : 'Booking'}
      subtitle={booking && `${formatDateTime(booking.createdAt)} · taken by ${booking.staffName}`}
      footer={
        booking && (
          <>
            {isAdmin && !deleting && (
              <Button variant="secondary" onClick={() => setDeleting(true)}>
                Delete booking
              </Button>
            )}
            <Button variant="secondary" onClick={() => printReceipt(booking)}>
              Print receipt
            </Button>
            <a
              className="inline-flex h-12 items-center rounded-xl border border-edge bg-white px-5 font-semibold shadow-sm hover:border-slate-400"
              href={`/api/short/bookings/${booking.id}/receipt.pdf`}
              target="_blank"
              rel="noreferrer"
            >
              Download PDF
            </a>
            {canEdit && (
              <Button onClick={save} loading={busy} disabled={!changed}>
                Save changes
              </Button>
            )}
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
      {booking && form && (
        <div className="space-y-5">
          <div className="grid gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-3">
            <div>
              <div className="text-sm text-muted">{booking.lines.length > 1 ? 'Courses' : 'Course'}</div>
              {booking.lines.map((l) => (
                <div key={l.courseId} className="font-semibold">
                  {l.courseName}
                  {booking.lines.length > 1 && (
                    <span className="ml-1 text-sm font-normal text-muted">{formatPaisa(l.amountPaisa)}</span>
                  )}
                </div>
              ))}
            </div>
            <div>
              <div className="text-sm text-muted">Paid</div>
              <div className="font-semibold">
                {formatPaisa(booking.totalPaisa)}
                {booking.discountPaisa > 0 && (
                  <span className="ml-1 text-sm font-normal text-muted">
                    (discount {formatPaisa(booking.discountPaisa)})
                  </span>
                )}
              </div>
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
                  href={`/api/short/bookings/${booking.id}/proof`}
                  target="_blank"
                  rel="noreferrer"
                >
                  View transfer picture
                </a>
              )}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Student name" error={errors['student.name']}>
              {({ id: i, error: e }) => (
                <Input id={i} value={form.name} onChange={set('name')} error={e} disabled={!canEdit} />
              )}
            </Field>
            <Field label="Father name" error={errors['student.fatherName']}>
              {({ id: i, error: e }) => (
                <Input id={i} value={form.fatherName} onChange={set('fatherName')} error={e} disabled={!canEdit} />
              )}
            </Field>
            <Field label="Date of birth" error={errors['student.dob']}>
              {({ id: i, error: e }) => (
                <Input id={i} type="date" value={form.dob} onChange={set('dob')} error={e} disabled={!canEdit} />
              )}
            </Field>
            <Field label="Mobile number" error={errors['student.mobile']}>
              {({ id: i, error: e }) => (
                <Input id={i} value={form.mobile} onChange={set('mobile')} error={e} disabled={!canEdit} />
              )}
            </Field>
            <Field label="Address" className="sm:col-span-2" error={errors['student.address']}>
              {({ id: i, error: e }) => (
                <Textarea
                  id={i}
                  rows={2}
                  value={form.address}
                  onChange={set('address')}
                  error={e}
                  disabled={!canEdit}
                />
              )}
            </Field>
          </div>
          {deleting && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4">
              <Field label="Why is this booking being deleted?">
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

export default function ShortBookingsPage() {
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
      api('/short/takers')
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
      `/short/bookings${deletedView ? '/deleted' : ''}?${filterQuery}${filterQuery ? '&' : ''}page=${page}&pageSize=${PAGE_SIZE}`,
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
    { key: 'student', label: 'Student', render: (b) => b.student.name },
    { key: 'item', label: 'Course', render: (b) => b.course.name },
    { key: 'total', label: 'Paid', align: 'right', render: (b) => formatPaisa(b.totalPaisa) },
    { key: 'staff', label: 'Taken by', render: (b) => b.staffName },
  ];
  const columns = deletedView
    ? deletedColumns
    : [
        { key: 'number', label: 'Receipt', render: (b) => <span className="font-semibold">{b.number}</span> },
        { key: 'date', label: 'Date', render: (b) => formatDateTime(b.createdAt) },
        { key: 'student', label: 'Student', render: (b) => b.student.name },
        { key: 'mobile', label: 'Mobile', render: (b) => b.student.mobile },
        { key: 'course', label: 'Course', render: (b) => b.course.name },
        {
          key: 'total',
          label: 'Paid',
          align: 'right',
          render: (b) => (
            <>
              {formatPaisa(b.totalPaisa)} {b.discountPaisa > 0 && <Badge tone="amber">Discount</Badge>}
            </>
          ),
        },
        { key: 'staff', label: 'Taken by', render: (b) => b.staffName },
      ];

  return (
    <>
      <PageHeader
        title="Short course bookings"
        subtitle="Search by receipt number, name, mobile or course."
        actions={
          <>
            <a
              className={deletedView ? 'hidden' : downloadClass}
              href={`/api/short/bookings/export.xlsx?${filterQuery}`}
            >
              <Icon name="ledger" className="h-5 w-5" />
              Excel
            </a>
            <a
              className={deletedView ? 'hidden' : downloadClass}
              href={`/api/short/bookings/export.pdf?${filterQuery}`}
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
        aria-label="Search bookings"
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
                {user.role !== ROLES.ACCOUNTANT && <option value="me">Only my bookings</option>}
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
          <b>{data.total}</b> booking{data.total === 1 ? '' : 's'}{' '}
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
                    ? 'No booking matches your search or filters.'
                    : 'No bookings yet.'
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
