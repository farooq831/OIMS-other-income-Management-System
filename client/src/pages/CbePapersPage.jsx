// Campus admin: the CBE Unfreeze Paper list of their own team (paper code, paper name and a fixed fee).
// Deleted papers are never lost: the "Deleted" view shows them with who deleted them and when.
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
    code: paper?.code ?? '',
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
      const body = { code: form.code, name: form.name, pricePaisa: toPaisa(form.price), active: form.active };
      const res = await api(editing ? `/cbe/papers/${paper.id}` : '/cbe/papers', {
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
      title={editing ? 'Edit paper' : 'Add paper'}
      subtitle="The fee is in rupees."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy} disabled={!form.code.trim() || !form.name.trim() || !form.price}>
            {editing ? 'Save changes' : 'Add paper'}
          </Button>
        </>
      }
    >
      <form onSubmit={save} className="space-y-5" noValidate>
        {error && <Alert kind="error">{error}</Alert>}
        <div className="grid gap-4 sm:grid-cols-[160px_minmax(0,1fr)]">
          <Field label="Paper code" error={errors.code}>
            {({ id, error: e }) => (
              <Input id={id} autoFocus value={form.code} onChange={set('code')} error={e} placeholder="FA1" />
            )}
          </Field>
          <Field label="Paper name" error={errors.name}>
            {({ id, error: e }) => (
              <Input
                id={id}
                value={form.name}
                onChange={set('name')}
                error={e}
                placeholder="Recording Financial Transactions"
              />
            )}
          </Field>
        </div>
        <Field label="Fee (Rs)" error={errors.pricePaisa}>
          {({ id, error: e }) => (
            <Input
              id={id}
              inputMode="decimal"
              value={form.price}
              onChange={set('price')}
              error={e}
              placeholder="2000"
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
            Staff can choose this paper
          </label>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export default function CbePapersPage() {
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
    api('/cbe/papers?all=1')
      .then((r) => setItems(r.items))
      .catch((e) => setError(e.message));
    api('/cbe/papers/deleted')
      .then((r) => setDeleted(r.items))
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  async function removePaper() {
    setRemoveBusy(true);
    setRemoveError('');
    try {
      await api(`/cbe/papers/${removing.id}`, { method: 'DELETE' });
      setNotice(`Deleted ${removing.code} - ${removing.name}. You can see it under “Deleted”.`);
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
  const matches = (p) => !term || `${p.code} ${p.name}`.toLowerCase().includes(term);
  const shown = (showDeleted ? (deleted ?? []) : (items ?? [])).filter(matches);

  const columns = [
    {
      key: 'code',
      label: 'Code',
      className: 'whitespace-nowrap',
      render: (p) => <span className="font-semibold">{p.code}</span>,
    },
    { key: 'name', label: 'Paper name', render: (p) => p.name },
    { key: 'price', label: 'Fee', className: 'whitespace-nowrap', render: (p) => formatPaisa(p.pricePaisa) },
    ...(showDeleted
      ? [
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
        ]),
  ];

  return (
    <>
      <PageHeader
        title="CBE papers"
        subtitle={
          showDeleted
            ? 'Papers that were deleted, kept so you can check them later.'
            : 'Add the papers your staff can register students for, each with its fee.'
        }
        actions={
          <>
            <Button
              variant={showDeleted ? 'primary' : 'secondary'}
              aria-pressed={showDeleted}
              onClick={() => setShowDeleted(!showDeleted)}
            >
              {showDeleted ? 'Showing deleted papers' : `Deleted${deleted?.length ? ` (${deleted.length})` : ''}`}
            </Button>
            <Button onClick={() => setDialog({ paper: null })}>Add paper</Button>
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
        placeholder="Search by code or name…"
        aria-label="Search papers"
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
                ? 'No paper matches your search.'
                : showDeleted
                  ? 'No deleted papers.'
                  : 'No papers yet. Add the first one.'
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
          title="Delete paper"
          footer={
            <>
              <Button variant="secondary" onClick={closeRemove}>
                Cancel
              </Button>
              <Button variant="danger" onClick={removePaper} loading={removeBusy}>
                Delete paper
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
            Delete{' '}
            <b>
              {removing.code} - {removing.name}
            </b>
            ? Staff will no longer see it. It stays on old receipts, and you can always find it under “Deleted”.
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
            setNotice(added ? `Added ${p.code} - ${p.name}. Staff can now choose it.` : `Saved ${p.code} - ${p.name}.`);
            load();
          }}
        />
      )}
    </>
  );
}
