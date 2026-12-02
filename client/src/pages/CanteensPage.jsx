// Campus admin: the canteens of their own team (the owner's name and the campus the canteen is on).
// Deleted canteens are never lost: the "Deleted" view shows them with who deleted them and when.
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
import { useAuth } from '../lib/auth.jsx';

const toPaisa = (rupees) => {
  const n = Number(String(rupees).replace(/,/g, ''));
  return rupees === '' || Number.isNaN(n) ? null : Math.round(n * 100);
};

// Remounted (new key) each time it opens, so it always starts fresh.
function CanteenModal({ canteen, onClose, onSaved }) {
  const { user } = useAuth();
  const editing = Boolean(canteen);
  // The campus is never chosen: it is the admin's own (a canteen saved earlier keeps its campus).
  const campus = canteen?.campus ?? { code: user.campusCode, name: user.campusName };
  const [form, setForm] = useState({
    ownerName: canteen?.ownerName ?? '',
    agreedRent: canteen?.agreedRentPaisa == null ? '' : String(canteen.agreedRentPaisa / 100),
    active: canteen?.active ?? true,
  });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(e) {
    e?.preventDefault();
    setBusy(true);
    setError('');
    setErrors({});
    try {
      const body = {
        ownerName: form.ownerName,
        agreedRentPaisa: toPaisa(form.agreedRent),
        active: form.active,
      };
      const res = await api(editing ? `/canteen/canteens/${canteen.id}` : '/canteen/canteens', {
        method: editing ? 'PUT' : 'POST',
        body,
      });
      onSaved(res.canteen, !editing);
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
      title={editing ? 'Edit canteen' : 'Add canteen'}
      subtitle="The owner's name and the campus the canteen is on."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy} disabled={!form.ownerName.trim()}>
            {editing ? 'Save changes' : 'Add canteen'}
          </Button>
        </>
      }
    >
      <form onSubmit={save} className="space-y-5" noValidate>
        {error && <Alert kind="error">{error}</Alert>}
        <Field label="Owner name" error={errors.ownerName}>
          {({ id, error: e }) => (
            <Input
              id={id}
              autoFocus
              value={form.ownerName}
              onChange={(ev) => setForm({ ...form, ownerName: ev.target.value })}
              error={e}
              placeholder="Kamal Hussain"
            />
          )}
        </Field>
        <div>
          <div className="mb-1.5 text-base font-medium">Campus</div>
          <div
            className="flex h-12 items-center rounded-xl border border-line bg-slate-50 px-4 text-base"
            data-testid="canteen-campus"
          >
            {campus.code} - {campus.name}
          </div>
          <p className="mt-1.5 text-sm text-muted">A canteen is always on your own campus.</p>
          {errors.campusId && <p className="mt-1.5 text-sm font-medium text-red-700">{errors.campusId}</p>}
        </div>{' '}
        <Field
          label="Agreed monthly rent (Rs)"
          optional
          hint="Shown to staff as a hint, and the Who has paid page marks a part payment."
          error={errors.agreedRentPaisa}
        >
          {({ id, error: e }) => (
            <Input
              id={id}
              inputMode="decimal"
              value={form.agreedRent}
              onChange={(ev) => setForm({ ...form, agreedRent: ev.target.value })}
              error={e}
              placeholder="30000"
            />
          )}
        </Field>
        {editing && (
          <label className="flex items-center gap-3 text-base">
            <input
              type="checkbox"
              className="h-5 w-5"
              checked={form.active}
              onChange={(ev) => setForm({ ...form, active: ev.target.checked })}
            />
            Staff can choose this canteen
          </label>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export default function CanteensPage() {
  const [items, setItems] = useState(null);
  const [deleted, setDeleted] = useState(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState(null); // { canteen } (canteen null = adding)
  const [q, setQ] = useState('');
  const [removing, setRemoving] = useState(null);
  const [removeError, setRemoveError] = useState('');
  const [removeBusy, setRemoveBusy] = useState(false);

  const load = useCallback(() => {
    api('/canteen/canteens?all=1')
      .then((r) => setItems(r.items))
      .catch((e) => setError(e.message));
    api('/canteen/canteens/deleted')
      .then((r) => setDeleted(r.items))
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  async function removeCanteen() {
    setRemoveBusy(true);
    setRemoveError('');
    try {
      await api(`/canteen/canteens/${removing.id}`, { method: 'DELETE' });
      setNotice(`Deleted ${removing.ownerName}. You can see it under “Deleted”.`);
      setRemoving(null);
      load();
    } catch (err) {
      setRemoveError(err.message);
    } finally {
      setRemoveBusy(false);
    }
  }
  const closeRemove = () => {
    setRemoving(null);
    setRemoveError('');
  };

  const term = q.trim().toLowerCase();
  const shown = (showDeleted ? (deleted ?? []) : (items ?? [])).filter(
    (c) => !term || `${c.ownerName} ${c.campus.code} ${c.campus.name}`.toLowerCase().includes(term),
  );

  const columns = [
    { key: 'owner', label: 'Owner', render: (c) => <span className="font-semibold">{c.ownerName}</span> },
    { key: 'campus', label: 'Campus', render: (c) => `${c.campus.code} - ${c.campus.name}` },
    {
      key: 'rent',
      label: 'Agreed rent',
      render: (c) =>
        c.agreedRentPaisa == null ? <span className="text-muted">-</span> : formatPaisa(c.agreedRentPaisa),
    },
    ...(showDeleted
      ? [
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
                <Button size="sm" variant="secondary" onClick={() => setDialog({ canteen: c })}>
                  Edit
                </Button>
                <Button size="sm" variant="danger" onClick={() => setRemoving(c)}>
                  Delete
                </Button>
              </div>
            ),
          },
        ]),
  ];

  return (
    <>
      <PageHeader
        title="Canteens"
        subtitle={
          showDeleted
            ? 'Canteens that were deleted, kept so you can check them later.'
            : 'Add each canteen once: the owner and the campus. Staff pick it when they take a payment.'
        }
        actions={
          <>
            <Button
              variant={showDeleted ? 'primary' : 'secondary'}
              aria-pressed={showDeleted}
              onClick={() => setShowDeleted(!showDeleted)}
            >
              {showDeleted ? 'Showing deleted canteens' : `Deleted${deleted?.length ? ` (${deleted.length})` : ''}`}
            </Button>
            <Button onClick={() => setDialog({ canteen: null })}>Add canteen</Button>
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
        placeholder="Search by owner or campus…"
        aria-label="Search canteens"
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
                ? 'No canteen matches your search.'
                : showDeleted
                  ? 'No deleted canteens.'
                  : 'No canteens yet. Add the first one.'
            }
          />
        ) : (
          <Loading />
        )}
      </Card>
      {removing && (
        <Modal
          open
          onClose={closeRemove}
          title="Delete canteen"
          footer={
            <>
              <Button variant="secondary" onClick={closeRemove}>
                Cancel
              </Button>
              <Button variant="danger" onClick={removeCanteen} loading={removeBusy}>
                Delete canteen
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
            Delete <b>{removing.ownerName}</b> ({removing.campus.code})? Staff will no longer see it. Old receipts keep
            it, and you can always find it under “Deleted”.
          </p>
        </Modal>
      )}
      {dialog && (
        <CanteenModal
          key={dialog.canteen?.id ?? 'new'}
          canteen={dialog.canteen}
          onClose={() => setDialog(null)}
          onSaved={(c, added) => {
            setDialog(null);
            setNotice(added ? `Added ${c.ownerName}. Staff can now choose it.` : `Saved ${c.ownerName}.`);
            load();
          }}
        />
      )}
    </>
  );
}
