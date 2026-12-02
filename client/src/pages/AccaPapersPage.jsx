// Campus admin: the ACCA notes of their own team (name and a fixed price). Called "papers" in the code.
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
function PaperModal({ paper, onClose, onSaved }) {
  const editing = Boolean(paper);
  const [form, setForm] = useState({
    name: paper?.name ?? '',
    price: toRupees(paper?.pricePaisa),
    active: paper?.active ?? true,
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
      const body = { name: form.name, pricePaisa: toPaisa(form.price), active: form.active };
      const res = await api(editing ? `/acca/papers/${paper.id}` : '/acca/papers', {
        method: editing ? 'PUT' : 'POST',
        body,
      });
      onSaved(res.paper, !editing);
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
      title={editing ? 'Edit notes' : 'Add notes'}
      subtitle="The price is in rupees."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy} disabled={!form.name.trim() || !form.price}>
            {editing ? 'Save changes' : 'Add notes'}
          </Button>
        </>
      }
    >
      <form onSubmit={save} className="space-y-5" noValidate>
        {error && <Alert kind="error">{error}</Alert>}
        <Field label="Notes name" error={errors.name}>
          {({ id, error: e }) => (
            <Input id={id} autoFocus value={form.name} onChange={set('name')} error={e} placeholder="FR Notes" />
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
              placeholder="2500"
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
            Staff can choose these notes
          </label>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export default function AccaPapersPage() {
  const [items, setItems] = useState(null);
  const [deleted, setDeleted] = useState(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState(null); // { paper } (paper null = adding)
  const [q, setQ] = useState('');
  const [removing, setRemoving] = useState(null);
  const [removeError, setRemoveError] = useState('');
  const [removeBusy, setRemoveBusy] = useState(false);

  const load = useCallback(() => {
    api('/acca/papers?all=1')
      .then((r) => setItems(r.items))
      .catch((e) => setError(e.message));
    api('/acca/papers/deleted')
      .then((r) => setDeleted(r.items))
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  async function removePaper() {
    setRemoveBusy(true);
    setRemoveError('');
    try {
      await api(`/acca/papers/${removing.id}`, { method: 'DELETE' });
      setNotice(`Deleted “${removing.name}”. You can see it under “Deleted”.`);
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
    (p) => !term || p.name.toLowerCase().includes(term),
  );

  const columns = showDeleted
    ? [
        { key: 'name', label: 'Notes', render: (p) => <span className="font-semibold">{p.name}</span> },
        { key: 'price', label: 'Price', render: (p) => formatPaisa(p.pricePaisa) },
        {
          key: 'deleted',
          label: 'Deleted',
          render: (p) => (
            <>
              {formatDateTime(p.deletedAt)}
              <div className="text-sm text-muted">by {p.deletedByName}</div>
            </>
          ),
        },
      ]
    : [
        { key: 'name', label: 'Notes', render: (p) => <span className="font-semibold">{p.name}</span> },
        { key: 'price', label: 'Price', render: (p) => formatPaisa(p.pricePaisa) },
        {
          key: 'active',
          label: 'Status',
          render: (p) => (p.active ? <Badge tone="green">In use</Badge> : <Badge>Not in use</Badge>),
        },
        {
          key: 'actions',
          label: <span className="sr-only">Actions</span>,
          align: 'right',
          render: (p) => (
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="secondary" onClick={() => setDialog({ paper: p })}>
                Edit
              </Button>
              <Button size="sm" variant="danger" onClick={() => setRemoving(p)}>
                Delete
              </Button>
            </div>
          ),
        },
      ];

  return (
    <>
      <PageHeader
        title="ACCA notes"
        subtitle={
          showDeleted
            ? 'Notes that were deleted, kept so you can check them later.'
            : 'Add the notes your staff can sell, each with its price.'
        }
        actions={
          <>
            <Button
              variant={showDeleted ? 'primary' : 'secondary'}
              aria-pressed={showDeleted}
              onClick={() => setShowDeleted(!showDeleted)}
            >
              {showDeleted ? 'Showing deleted notes' : `Deleted${deleted?.length ? ` (${deleted.length})` : ''}`}
            </Button>
            <Button onClick={() => setDialog({ paper: null })}>Add notes</Button>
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
        placeholder="Search notes…"
        aria-label="Search notes"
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
                ? 'No notes match your search.'
                : showDeleted
                  ? 'No deleted notes.'
                  : 'No notes yet. Add the first one.'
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
          title="Delete notes"
          footer={
            <>
              <Button variant="secondary" onClick={closeRemove}>
                Cancel
              </Button>
              <Button variant="danger" onClick={removePaper} loading={removeBusy}>
                Delete notes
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
        <PaperModal
          key={dialog.paper?.id ?? 'new'}
          paper={dialog.paper}
          onClose={() => setDialog(null)}
          onSaved={(p, added) => {
            setDialog(null);
            setNotice(added ? `Added “${p.name}”. Staff can now choose it.` : `Saved “${p.name}”.`);
            load();
          }}
        />
      )}
    </>
  );
}
