import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  LINE_STATUS,
  PAYMENT_METHOD_LABELS,
  ROLES,
  formatDateTime,
  formatPaisa,
  parsePageRanges,
  roundUpToStep,
} from '@skans/shared';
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
  Table,
  Textarea,
} from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { printReceipt } from '../lib/print.jsx';

const LOCKED = [LINE_STATUS.DELIVERED, LINE_STATUS.HANDED_OVER];

function EditOrder({ order, onSaved, onCancel }) {
  const [form, setForm] = useState({
    name: order.student.name,
    phone: order.student.phone ?? '',
    reason: '',
    lines: order.lines.map((l) => ({
      id: l.id,
      courseCode: l.courseCode,
      title: l.title,
      pageRanges: l.pageRanges,
      pageCount: l.pageCount,
      bookTotalPages: l.bookTotalPages ?? null,
      ratePaisa: l.studentRatePaisa,
      fixedPrice: Boolean(l.override),
      locked: LOCKED.includes(l.status),
    })),
  });
  const [cashTaken, setCashTaken] = useState(false);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const setLine = (i, patch) =>
    setForm((f) => ({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));

  // Pages can be added after payment (the student pays the difference in cash); never fewer (no refunds).
  const checked = form.lines.map((l) => {
    const parsed = parsePageRanges(l.pageRanges, { totalPages: l.bookTotalPages ?? undefined });
    const added = parsed.ok ? parsed.pageCount - l.pageCount : 0;
    let problem = '';
    if (!parsed.ok && l.pageRanges) problem = parsed.error;
    else if (added < 0)
      problem = `This is ${parsed.pageCount} pages. It is paid for ${l.pageCount}, and money cannot be given back. Choose at least ${l.pageCount} pages.`;
    else if (added > 0 && l.fixedPrice)
      problem = `This book has a fixed price, so it must stay ${l.pageCount} pages. Make a new order for extra pages.`;
    return { parsed, added, problem, extraPaisa: added > 0 && !l.fixedPrice ? added * l.ratePaisa : 0 };
  });
  // The total stays a whole Rs 10: the rounding already paid can cover a few extra pages.
  const exactExtra = checked.reduce((s, c) => s + c.extraPaisa, 0);
  const extraPaisa = roundUpToStep(order.totalPaisa - order.roundingPaisa + exactExtra) - order.totalPaisa;

  async function save(e) {
    e.preventDefault();
    if (extraPaisa > 0 && !cashTaken) {
      setError(`Take ${formatPaisa(extraPaisa)} in cash from the student and tick the box before saving.`);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await api(`/orders/${order.id}`, {
        method: 'PUT',
        body: {
          student: { name: form.name, phone: form.phone },
          lines: form.lines.map(({ id, courseCode, title, pageRanges, bookTotalPages }) => ({
            id,
            courseCode,
            title,
            pageRanges,
            bookTotalPages,
          })),
          reason: form.reason,
          extraCashPaisa: extraPaisa,
        },
      });
      onSaved(res.order);
    } catch (err) {
      setErrors(err.fields);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Change order">
      <form onSubmit={save} className="space-y-5" noValidate>
        <Alert kind="info">
          You can fix the student’s name and phone, the book, and the pages. Extra pages are paid in cash now; fewer
          pages are not possible because money cannot be given back. Every change is recorded.
        </Alert>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Student name" error={errors['student.name']}>
            {({ id }) => (
              <Input
                id={id}
                autoFocus
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                error={errors['student.name']}
              />
            )}
          </Field>
          <Field label="Phone" optional error={errors['student.phone']}>
            {({ id }) => (
              <Input
                id={id}
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                error={errors['student.phone']}
              />
            )}
          </Field>
        </div>
        {form.lines.map((l, i) => {
          const { parsed, added, problem, extraPaisa: lineExtra } = checked[i];
          const err = errors[`lines.${i}.pageRanges`];
          return (
            <fieldset
              key={l.id}
              disabled={l.locked}
              className="grid gap-4 rounded-lg border border-slate-200 p-4 md:grid-cols-[minmax(0,0.7fr)_minmax(0,1.6fr)_minmax(0,1.2fr)]"
            >
              <legend className="px-1 text-sm font-semibold text-muted">
                Book {i + 1}
                {l.locked && ' — already delivered, cannot be changed'}
              </legend>
              <Field label="Course code">
                {({ id }) => (
                  <Input
                    id={id}
                    value={l.courseCode}
                    onChange={(e) => setLine(i, { courseCode: e.target.value })}
                    className="uppercase"
                  />
                )}
              </Field>
              <Field label="Book title">
                {({ id }) => <Input id={id} value={l.title} onChange={(e) => setLine(i, { title: e.target.value })} />}
              </Field>
              <Field
                label={`Pages (paid: ${l.pageCount})`}
                error={err ?? problem}
                hint={
                  parsed.ok && added > 0 && !problem
                    ? `${parsed.pageCount} pages: ${added} extra = ${formatPaisa(lineExtra)} to pay`
                    : parsed.ok
                      ? `${parsed.pageCount} pages`
                      : ''
                }
              >
                {({ id }) => (
                  <Input id={id} value={l.pageRanges} onChange={(e) => setLine(i, { pageRanges: e.target.value })} />
                )}
              </Field>
            </fieldset>
          );
        })}
        <Field label="Why is it being changed?" error={errors.reason}>
          {({ id }) => (
            <Input
              id={id}
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
              error={errors.reason}
              placeholder="e.g. Student gave the wrong pages"
            />
          )}
        </Field>
        {extraPaisa > 0 && (
          <Alert kind="warning" title={`Extra to pay: ${formatPaisa(extraPaisa)} in cash`}>
            <label className="mt-2 flex cursor-pointer items-center gap-3 text-base">
              <input
                type="checkbox"
                className="h-5 w-5"
                checked={cashTaken}
                onChange={(e) => setCashTaken(e.target.checked)}
              />
              I have received {formatPaisa(extraPaisa)} in cash from the student
            </label>
          </Alert>
        )}
        {(error || errors.extraCashPaisa) && <Alert kind="error">{errors.extraCashPaisa ?? error}</Alert>}
        <div className="flex gap-3">
          <Button type="submit" loading={busy}>
            {extraPaisa > 0 ? `Save and take ${formatPaisa(extraPaisa)}` : 'Save changes'}
          </Button>
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

// A campus admin deletes an order that has not gone to the vendor. A reason is needed and is kept privately.
function DeleteOrder({ order, open, onClose, onDeleted }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    setError('');
    try {
      await api(`/orders/${order.id}`, { method: 'DELETE', body: { reason } });
      onDeleted();
    } catch (err) {
      setError(err.fields?.reason ?? err.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Delete order ${order.orderNumber}?`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            No, keep it
          </Button>
          <Button
            onClick={remove}
            loading={busy}
            disabled={reason.trim().length < 3}
            className="!bg-red-700 hover:!bg-red-800 disabled:!bg-slate-300"
          >
            Yes, delete this order
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p>
          The order, its books and its payment of <b>{formatPaisa(order.totalPaisa)}</b> will be removed from the
          system, from every list and report. Give back the student’s money yourself if needed. This cannot be undone.
        </p>
        {error && <Alert kind="error">{error}</Alert>}
        <Field label="Why is it being deleted?" hint="For example: student cancelled, cash returned.">
          {({ id }) => (
            <Textarea
              id={id}
              rows={3}
              maxLength={300}
              autoFocus
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </Field>
      </div>
    </Modal>
  );
}

export default function OrderPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [order, setOrder] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    api(`/orders/${id}`)
      .then((r) => setOrder(r.order))
      .catch((e) => setError(e.message));
  }, [id]);

  if (error)
    return (
      <Alert kind="error">
        {error}{' '}
        <Link className="underline" to="/orders">
          Back to orders
        </Link>
      </Alert>
    );
  if (!order) return <Loading />;

  const canEdit =
    [ROLES.STAFF, ROLES.CAMPUS_ADMIN].includes(user.role) && order.lines.some((l) => !LOCKED.includes(l.status));
  // Only a campus admin, and only while no book has gone to the vendor (the server checks it again).
  const canDelete = user.role === ROLES.CAMPUS_ADMIN && order.lines.every((l) => l.status === LINE_STATUS.BOOKED);
  const columns = [
    {
      key: 'book',
      label: 'Book',
      render: (l) => (
        <>
          <div className="font-semibold">{l.courseCode}</div>
          <div>{l.title}</div>
        </>
      ),
    },
    {
      key: 'pages',
      label: 'Pages',
      render: (l) => (
        <>
          <div>{l.pageRanges}</div>
          <div className="text-sm text-muted">{l.pageCount} pages</div>
        </>
      ),
    },
    {
      key: 'amount',
      label: 'Amount',
      align: 'right',
      render: (l) => (
        <>
          <div className="font-semibold">{formatPaisa(l.amountPaisa)}</div>
          {l.override && <div className="text-sm text-amber-800">was {formatPaisa(l.override.originalPaisa)}</div>}
        </>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title={order.orderNumber}
        subtitle={`${formatDateTime(order.createdAt)} · taken by ${order.staffName} · ${order.campus.name}`}
        actions={
          <>
            <Button onClick={() => printReceipt(order)}>Print receipt</Button>
            <a
              href={`/api/orders/${order.id}/receipt.pdf`}
              target="_blank"
              rel="noopener"
              className="inline-flex h-12 items-center rounded-lg border-2 border-line bg-white px-5 font-semibold hover:border-slate-500"
            >
              Download PDF
            </a>
            {canEdit && !editing && (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                Change order
              </Button>
            )}
            {canDelete && !editing && (
              <Button
                variant="secondary"
                className="!border-red-300 !text-red-700 hover:!bg-red-50"
                onClick={() => setDeleting(true)}
              >
                Delete order
              </Button>
            )}
          </>
        }
      />
      {canDelete && (
        <DeleteOrder
          order={order}
          open={deleting}
          onClose={() => setDeleting(false)}
          onDeleted={() => navigate('/orders', { replace: true, state: { deleted: order.orderNumber } })}
        />
      )}
      {notice && (
        <Alert kind="success" className="mb-4">
          {notice}
        </Alert>
      )}
      {editing ? (
        <EditOrder
          order={order}
          onCancel={() => setEditing(false)}
          onSaved={(o) => {
            const paidMore = o.totalPaisa !== order.totalPaisa;
            setOrder(o);
            setEditing(false);
            if (paidMore) {
              setNotice(
                `The order was changed and the extra cash was recorded. New total: ${formatPaisa(o.totalPaisa)}.`,
              );
              printReceipt(o); // the student needs a receipt for the extra money
            } else {
              setNotice('The order was changed. Print a new receipt if the student needs one.');
            }
          }}
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <Card title="Books" padded={false}>
            <Table columns={columns} rows={order.lines} />
            {order.lines
              .filter((l) => l.override)
              .map((l) => (
                <p key={l.id} className="border-t border-line px-4 py-3 text-sm text-amber-900">
                  Special price for {l.courseCode}: {formatPaisa(l.override.originalPaisa)} →{' '}
                  {formatPaisa(l.override.newPaisa)} by {l.override.byName}. Reason: “{l.override.reason}”
                </p>
              ))}
          </Card>
          <div className="space-y-5">
            <Card title="Student">
              <p className="text-lg font-semibold">{order.student.name}</p>
              <p>{order.student.vuId}</p>
              <p>{order.student.phone ?? <span className="text-muted">No phone number</span>}</p>
            </Card>
            <Card title="Payment">
              <div className="flex items-baseline justify-between">
                <span>{order.totalPages} pages</span>
                <span className="text-2xl font-bold">{formatPaisa(order.totalPaisa)}</span>
              </div>
              {order.roundingPaisa > 0 && (
                <p className="text-right text-sm text-muted">
                  includes {formatPaisa(order.roundingPaisa)} round-off to a whole Rs 10
                </p>
              )}
              {order.payments.map((payment) => (
                <div key={payment.id} className="mt-3 space-y-2 border-t border-line pt-3">
                  <p>
                    {{ extra_pages: 'Extra pages' }[payment.purpose] ?? 'Paid'}:{' '}
                    <b>{formatPaisa(payment.amountPaisa)}</b> by <b>{PAYMENT_METHOD_LABELS[payment.method]}</b>
                    {payment.reference && (
                      <>
                        {' '}
                        · ref <b>{payment.reference}</b>
                      </>
                    )}
                  </p>
                  <p>Received and checked by {payment.receivedByName}</p>
                  {payment.hasProof && (
                    <p>
                      <a
                        className="font-semibold text-brand-800 underline"
                        href={`/api/payments/${payment.id}/proof`}
                        target="_blank"
                        rel="noopener"
                      >
                        See transfer picture
                      </a>
                    </p>
                  )}
                </div>
              ))}
              {order.editedAfterPayment && (
                <p className="mt-3">
                  <Badge tone="amber">Changed {order.editCount} time(s) after payment</Badge>
                </p>
              )}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
