// Campus admin: the short courses of their own team (name, price, optional approved discount).
import { useCallback, useEffect, useState } from 'react';
import { formatDateTime, formatPaisa } from '@skans/shared';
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
  SearchInput,
  Table,
} from '../components/ui.jsx';
import { api } from '../lib/api.js';

const toPaisa = (rupees) => {
  const n = Number(String(rupees).replace(/,/g, ''));
  return rupees === '' || Number.isNaN(n) ? null : Math.round(n * 100);
};
const toRupees = (paisa) => (paisa == null ? '' : String(paisa / 100));

// Remounted (new key) each time it opens, so it always starts fresh.
function CourseModal({ course, onClose, onSaved }) {
  const editing = Boolean(course);
  const [form, setForm] = useState({
    name: course?.name ?? '',
    price: toRupees(course?.pricePaisa),
    discount: toRupees(course?.discountPaisa),
    active: course?.active ?? true,
  });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function save(e) {
    e?.preventDefault();
    setBusy(true);
    setError('');
    setErrors({});
    try {
      const body = {
        name: form.name,
        pricePaisa: toPaisa(form.price),
        discountPaisa: toPaisa(form.discount),
        active: form.active,
      };
      const res = await api(editing ? `/short/courses/${course.id}` : '/short/courses', {
        method: editing ? 'PUT' : 'POST',
        body,
      });
      onSaved(res.course, !editing);
    } catch (err) {
      setErrors(err.fields ?? {});
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? 'Edit course' : 'Add a course'}
      subtitle="Prices are in rupees. The approved discount is optional."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy} disabled={!form.name.trim() || !form.price}>
            {editing ? 'Save changes' : 'Add course'}
          </Button>
        </>
      }
    >
      <form onSubmit={save} className="space-y-5" noValidate>
        {error && <Alert kind="error">{error}</Alert>}
        <Field label="Course name" error={errors.name}>
          {({ id, error: e }) => (
            <Input id={id} autoFocus value={form.name} onChange={set('name')} error={e} placeholder="Graphic Design" />
          )}
        </Field>
        <Field label="Price (Rs)" error={errors.pricePaisa}>
          {({ id, error: e }) => (
            <Input
              id={id}
              inputMode="decimal"
              value={form.price}
              onChange={set('price')}
              error={e}
              placeholder="5000"
            />
          )}
        </Field>
        <Field
          label="Approved discount (Rs)"
          optional
          hint="The most that can be taken off the price. Staff tick one box to give it."
          error={errors.discountPaisa}
        >
          {({ id, error: e }) => (
            <Input
              id={id}
              inputMode="decimal"
              value={form.discount}
              onChange={set('discount')}
              error={e}
              placeholder="500"
            />
          )}
        </Field>
        {editing && (
          <label className="flex items-center gap-3 text-base">
            <input
              type="checkbox"
              className="h-5 w-5"
              checked={form.active}
              onChange={(e) => setForm({ ...form, active: e.target.checked })}
            />
            Staff can choose this course
          </label>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export default function ShortCoursesPage() {
  const [items, setItems] = useState(null);
  const [deleted, setDeleted] = useState(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState(null); // { course } (course null = adding)
  const [q, setQ] = useState('');
  const [removing, setRemoving] = useState(null);
  const [removeError, setRemoveError] = useState('');
  const [removeBusy, setRemoveBusy] = useState(false);

  async function removeCourse() {
    setRemoveBusy(true);
    setRemoveError('');
    try {
      await api(`/short/courses/${removing.id}`, { method: 'DELETE' });
      setNotice(`Deleted “${removing.name}”. You can see it under “Deleted”.`);
      setRemoving(null);
      load();
    } catch (err) {
      setRemoveError(err.message);
    } finally {
      setRemoveBusy(false);
    }
  }

  const load = useCallback(() => {
    api('/short/courses?all=1')
      .then((r) => setItems(r.items))
      .catch((e) => setError(e.message));
    api('/short/courses/deleted')
      .then((r) => setDeleted(r.items))
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const term = q.trim().toLowerCase();
  const shown = (showDeleted ? (deleted ?? []) : (items ?? [])).filter(
    (c) => !term || c.name.toLowerCase().includes(term),
  );

  const columns = showDeleted
    ? [
        { key: 'name', label: 'Course', render: (c) => <span className="font-semibold">{c.name}</span> },
        { key: 'price', label: 'Price', render: (c) => formatPaisa(c.pricePaisa) },
        {
          key: 'discount',
          label: 'Approved discount',
          render: (c) =>
            c.discountPaisa == null ? <span className="text-muted">None</span> : formatPaisa(c.discountPaisa),
        },
        {
          key: 'deleted',
          label: 'Deleted',
          render: (c) => (
            <>
              {formatDateTime(c.deletedAt)}
              <div className="text-sm text-muted">by {c.deletedByName}</div>
            </>
          ),
        },
      ]
    : [
        { key: 'name', label: 'Course', render: (c) => <span className="font-semibold">{c.name}</span> },
        { key: 'price', label: 'Price', render: (c) => formatPaisa(c.pricePaisa) },
        {
          key: 'discount',
          label: 'Approved discount',
          render: (c) =>
            c.discountPaisa == null ? <span className="text-muted">None</span> : formatPaisa(c.discountPaisa),
        },
        {
          key: 'active',
          label: 'Status',
          render: (c) => (c.active ? <Badge tone="green">In use</Badge> : <Badge>Not in use</Badge>),
        },
        {
          key: 'actions',
          label: <span className="sr-only">Actions</span>,
          align: 'right',
          render: (c) => (
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="secondary" onClick={() => setDialog({ course: c })}>
                Edit
              </Button>
              <Button size="sm" variant="danger" onClick={() => setRemoving(c)}>
                Delete
              </Button>
            </div>
          ),
        },
      ];

  return (
    <>
      <PageHeader
        title="Short courses"
        subtitle={
          showDeleted
            ? 'Courses that were deleted, kept so you can check them later.'
            : 'Add the courses your staff can book students into.'
        }
        actions={
          <>
            <Button
              variant={showDeleted ? 'primary' : 'secondary'}
              aria-pressed={showDeleted}
              onClick={() => setShowDeleted(!showDeleted)}
            >
              {showDeleted ? 'Showing deleted courses' : `Deleted${deleted?.length ? ` (${deleted.length})` : ''}`}
            </Button>
            <Button onClick={() => setDialog({ course: null })}>Add course</Button>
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
        placeholder="Search courses…"
        aria-label="Search courses"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <Card padded={false}>
        {(showDeleted ? deleted : items) ? (
          <Table
            columns={columns}
            rows={shown}
            empty={
              q.trim()
                ? 'No course matches your search.'
                : showDeleted
                  ? 'No deleted courses.'
                  : 'No courses yet. Add the first one.'
            }
          />
        ) : (
          <Loading />
        )}
      </Card>
      {removing && (
        <Modal
          open
          onClose={() => {
            setRemoving(null);
            setRemoveError('');
          }}
          title="Delete course"
          footer={
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setRemoving(null);
                  setRemoveError('');
                }}
              >
                Cancel
              </Button>
              <Button variant="danger" onClick={removeCourse} loading={removeBusy}>
                Delete course
              </Button>
            </>
          }
        >
          {removeError && (
            <Alert kind="error" className="mb-3">
              {removeError}
            </Alert>
          )}
          <p>
            Delete <b>{removing.name}</b>? Staff will no longer see it. It stays on old receipts, and you can always
            find it under “Deleted”.
          </p>
        </Modal>
      )}
      {dialog && (
        <CourseModal
          key={dialog.course?.id ?? 'new'}
          course={dialog.course}
          onClose={() => setDialog(null)}
          onSaved={(c, added) => {
            setDialog(null);
            setNotice(added ? `Added “${c.name}”. Staff can now choose it.` : `Saved “${c.name}”.`);
            load();
          }}
        />
      )}
    </>
  );
}
