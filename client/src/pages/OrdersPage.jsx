import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { PAYMENT_METHOD_LABELS, ROLES, formatDate, formatDateTime, formatPaisa, pakistanDay } from '@skans/shared';
import { Icon } from '../components/Icon.jsx';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Input,
  Modal,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  Spinner,
  Table,
} from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';

const downloadClass =
  'inline-flex h-11 items-center gap-2 rounded-xl border border-edge bg-white px-4 font-semibold shadow-sm hover:border-slate-400';

// Details of a deleted order, taken from the locked note kept when it was deleted.
function DeletedOrderDetails({ order, onClose }) {
  return (
    <Modal
      open={Boolean(order)}
      onClose={onClose}
      wide
      title={order ? `${order.orderNumber} · Cancelled` : ''}
      subtitle={order ? `Taken by ${order.takenBy} · ${formatDateTime(order.createdAt)}` : ''}
      footer={<Button onClick={onClose}>Close</Button>}
    >
      {order && (
        <div className="space-y-4 px-6 pb-2">
          <div className="rounded-xl bg-red-50 p-4 text-red-900">
            <div className="font-semibold">Why it was deleted</div>
            <div>{order.reason}</div>
            <div className="mt-1 text-sm">
              {order.deletedBy} · {formatDateTime(order.deletedAt)}
            </div>
          </div>
          <div>
            <div className="font-semibold">{order.studentName}</div>
            <div className="text-muted">{order.vuId}</div>
          </div>
          <ul className="divide-y divide-line rounded-xl border border-line">
            {order.lines.map((l, i) => (
              <li key={i} className="flex items-start justify-between gap-4 p-3">
                <div>
                  <div className="font-medium">
                    {l.courseCode}
                    {l.title && ` · ${l.title}`}
                  </div>
                  <div className="text-sm text-muted">Pages {l.pageRanges}</div>
                </div>
                <div className="whitespace-nowrap">{formatPaisa(l.amountPaisa)}</div>
              </li>
            ))}
          </ul>
          <div className="flex justify-between font-semibold">
            <span>
              {order.totalPages} pages · paid by {order.payments.map((p) => PAYMENT_METHOD_LABELS[p.method]).join(', ')}
              {order.payments.some((p) => p.reference) &&
                ` (${order.payments
                  .map((p) => p.reference)
                  .filter(Boolean)
                  .join(', ')})`}
            </span>
            <span>{formatPaisa(order.totalPaisa)}</span>
          </div>
        </div>
      )}
    </Modal>
  );
}

export default function OrdersPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const deletedNumber = useLocation().state?.deleted;
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') || 1);
  const isAccountant = user.role === ROLES.ACCOUNTANT;
  // Counter staff see only their own orders (the server enforces it). Admins and the accountant see more.
  const isStaff = user.role === ROLES.STAFF;
  const mine = isStaff || (!isAccountant && params.get('mine') === '1');
  const campusId = isAccountant ? (params.get('campus') ?? '') : '';
  const staffId = mine ? '' : (params.get('staff') ?? '');
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const today = pakistanDay();
  const [text, setText] = useState(q);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [openDeleted, setOpenDeleted] = useState(null);
  const [campuses, setCampuses] = useState([]);
  const [takers, setTakers] = useState([]);
  // Campus admins can switch to the list of deleted orders (shown as "Cancelled", never in money pages).
  const deletedView = params.get('deleted') === '1';
  const requestKey = `${q}|${page}|${mine}|${campusId}|${staffId}|${from}|${to}|${deletedView}`;
  const loading = result?.key !== requestKey && !error;
  const data = result?.data;

  const update = (patch) => {
    const next = {
      q,
      page: String(page),
      mine: mine ? '1' : '0',
      campus: campusId,
      staff: staffId,
      from,
      to,
      deleted: deletedView ? '1' : '',
      ...patch,
    };
    setParams(Object.fromEntries(Object.entries(next).filter(([, v]) => v !== '')), { replace: true });
  };

  useEffect(() => {
    if (!isStaff)
      api('/orders/takers')
        .then((d) => setTakers(d.items))
        .catch(() => {});
    if (isAccountant)
      api('/campuses')
        .then((d) => setCampuses(d.items))
        .catch(() => {});
  }, [isAccountant, isStaff]);

  // "Taken by" lists only the people of the chosen campus.
  const visibleTakers = takers.filter((t) => !campusId || String(t.campusId) === campusId);
  const takerValue = mine ? 'me' : staffId;
  const chooseTaker = (value) =>
    update({ mine: value === 'me' ? '1' : '0', staff: value === 'me' ? '' : value, page: '1' });
  const chooseCampus = (value) => {
    const keep = takers.some((t) => String(t.id) === staffId && String(t.campusId) === value);
    update({ campus: value, staff: keep || !value ? staffId : '', page: '1' });
  };

  // Search as you type (short pause so every key press does not hit the server).
  useEffect(() => {
    if (text === q) return;
    const t = setTimeout(() => update({ q: text, page: '1' }), 200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  useEffect(() => {
    let current = true;
    const qs = new URLSearchParams({ q, page: String(page), pageSize: '25', mine: mine ? '1' : '0' });
    if (campusId) qs.set('campusId', campusId);
    if (staffId) qs.set('staffId', staffId);
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    api(`/orders${deletedView ? '/deleted' : ''}?${qs}`)
      .then((d) => {
        if (!current) return;
        setResult({ key: `${q}|${page}|${mine}|${campusId}|${staffId}|${from}|${to}|${deletedView}`, data: d });
        setError('');
      })
      .catch((e) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [q, page, mine, campusId, staffId, from, to, deletedView]);

  const campusName = campuses.find((c) => String(c.id) === campusId)?.name;

  // The downloads use exactly what is on the screen: same search, person, campus and dates.
  const downloadQuery = new URLSearchParams({
    ...(q && { q }),
    ...(mine && { mine: '1' }),
    ...(campusId && { campusId }),
    ...(staffId && { staffId }),
    ...(from && { from }),
    ...(to && { to }),
  }).toString();

  const deletedColumns = [
    {
      key: 'number',
      label: 'Order',
      className: 'whitespace-nowrap',
      render: (o) => (
        <>
          <div className="font-semibold">{o.orderNumber}</div>
          <div className="text-sm text-muted">{formatDateTime(o.createdAt)}</div>
        </>
      ),
    },
    {
      key: 'student',
      label: 'Student',
      render: (o) => (
        <>
          <div className="font-medium">{o.studentName}</div>
          <div className="whitespace-nowrap text-sm text-muted">{o.vuId}</div>
        </>
      ),
    },
    { key: 'pages', label: 'Pages', align: 'right', render: (o) => o.totalPages },
    {
      key: 'amount',
      label: 'Amount',
      align: 'right',
      className: 'whitespace-nowrap',
      render: (o) => formatPaisa(o.totalPaisa),
    },
    { key: 'status', label: 'Status', render: () => <Badge tone="red">Cancelled</Badge> },
    {
      key: 'why',
      label: 'Deleted',
      render: (o) => (
        <>
          <div className="text-sm">
            {formatDateTime(o.deletedAt)} · {o.deletedBy}
          </div>
          <div className="text-sm text-muted">{o.reason}</div>
        </>
      ),
    },
    { key: 'staff', label: 'Taken by', className: 'whitespace-nowrap', render: (o) => o.takenBy },
  ];

  const columns = [
    {
      key: 'number',
      label: 'Order',
      className: 'whitespace-nowrap',
      render: (o) => (
        <>
          <div className="font-semibold">{o.orderNumber}</div>
          <div className="text-sm text-muted">{formatDateTime(o.createdAt)}</div>
          {(o.editedAfterPayment || o.hasPriceOverride) && (
            <div className="mt-1 flex flex-wrap gap-1.5">
              {o.editedAfterPayment && <Badge tone="amber">Changed</Badge>}
              {o.hasPriceOverride && <Badge tone="amber">Special price</Badge>}
            </div>
          )}
        </>
      ),
    },
    {
      key: 'student',
      label: 'Student',
      render: (o) => (
        <>
          <div className="font-medium">{o.studentName}</div>
          <div className="whitespace-nowrap text-sm text-muted">
            {o.vuId}
            {o.studentPhone && ` · ${o.studentPhone}`}
          </div>
        </>
      ),
    },
    { key: 'pages', label: 'Pages', align: 'right', render: (o) => o.totalPages },
    {
      key: 'amount',
      label: 'Amount',
      align: 'right',
      className: 'whitespace-nowrap',
      render: (o) => formatPaisa(o.totalPaisa),
    },
    {
      key: 'paid',
      label: 'Paid by',
      className: 'whitespace-nowrap',
      render: (o) => PAYMENT_METHOD_LABELS[o.paymentMethod],
    },
    ...(user.role !== ROLES.STAFF || !mine
      ? [{ key: 'staff', label: 'Taken by', className: 'whitespace-nowrap', render: (o) => o.staffName }]
      : []),
  ];

  return (
    <>
      <PageHeader
        title="Orders"
        subtitle={
          isAccountant ? (campusName ?? 'All campuses') : isStaff ? `My orders · ${user.campusName}` : user.campusName
        }
        actions={
          deletedView ? null : (
            <>
              <a className={downloadClass} href={`/api/orders/export.xlsx?${downloadQuery}`}>
                <Icon name="ledger" className="h-5 w-5" />
                Excel
              </a>
              <a
                className={downloadClass}
                href={`/api/orders/export.pdf?${downloadQuery}`}
                target="_blank"
                rel="noopener"
              >
                <Icon name="printer" className="h-5 w-5" />
                PDF
              </a>
            </>
          )
        }
      />
      <DeletedOrderDetails order={openDeleted} onClose={() => setOpenDeleted(null)} />
      {deletedNumber && (
        <Alert kind="success" className="mb-4">
          Order {deletedNumber} was deleted.
        </Alert>
      )}
      <Card padded={false}>
        <div className="p-4 pb-3">
          <div className="relative w-full">
            <SearchInput
              autoFocus
              placeholder="Search by order number, VU ID, name or phone"
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label="Search orders"
            />
            {loading && <Spinner className="absolute right-3 top-3 h-6 w-6 text-muted" />}
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-4 bg-slate-50/70 px-4 py-3">
          {isAccountant && (
            <Field label="Campus" className="w-full sm:w-48">
              {({ id }) => (
                <Select id={id} value={campusId} onChange={(e) => chooseCampus(e.target.value)}>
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
                <Select id={id} value={takerValue} onChange={(e) => chooseTaker(e.target.value)}>
                  <option value="">Everyone</option>
                  {!isAccountant && <option value="me">Only my orders</option>}
                  {visibleTakers
                    .filter((t) => t.id !== user.id)
                    .map((t) => (
                      <option key={t.id} value={String(t.id)}>
                        {t.fullName}
                        {isAccountant && !campusId ? ` (${t.campusCode})` : ''}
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
                onChange={(e) => update({ from: e.target.value, page: '1' })}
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
                onChange={(e) => update({ to: e.target.value, page: '1' })}
              />
            )}
          </Field>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => update({ from: today, to: today, page: '1' })}>
              Today
            </Button>
            {(from || to) && (
              <Button variant="secondary" onClick={() => update({ from: '', to: '', page: '1' })}>
                All dates
              </Button>
            )}
            <Button
              variant={deletedView ? 'primary' : 'secondary'}
              aria-pressed={deletedView}
              onClick={() => update({ deleted: deletedView ? '' : '1', page: '1' })}
            >
              {deletedView ? 'Showing deleted orders' : 'Deleted'}
            </Button>
          </div>
        </div>
        {data && (from || to) && (
          <div className="border-t border-line bg-brand-50 px-4 py-2 text-brand-900">
            <b>{data.total}</b> order{data.total === 1 ? '' : 's'}{' '}
            {from && from === to
              ? `on ${formatDate(from)}`
              : [from && `from ${formatDate(from)}`, to && `up to ${formatDate(to)}`].filter(Boolean).join(' ')}
          </div>
        )}
        {error && (
          <Alert kind="error" className="m-4">
            {error}
          </Alert>
        )}
        <Table
          columns={deletedView ? deletedColumns : columns}
          rows={data?.items ?? []}
          onRowClick={deletedView ? (o) => setOpenDeleted(o) : (o) => navigate(`/orders/${o.id}`)}
          empty={
            !data
              ? 'Loading…'
              : deletedView && !(q || from || to)
                ? 'No deleted orders.'
                : q || from || to || staffId || campusId || mine
                  ? 'No orders match your search or filters.'
                  : 'No orders yet.'
          }
        />
        {data && (
          <Pagination
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            onPage={(p) => update({ page: String(p) })}
          />
        )}
      </Card>
    </>
  );
}
