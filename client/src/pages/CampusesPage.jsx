// The master adds and edits campuses (name, address, phones). The code (used in order numbers) never changes.
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Field, Input, Loading, Modal, PageHeader, Table, Textarea } from '../components/ui.jsx';
import { api } from '../lib/api.js';

// Remounted (new key) each time it opens, so it always starts fresh.
function CampusModal({ campus, onClose, onSaved }) {
  const adding = !campus;
  const [form, setForm] = useState({
    code: campus?.code ?? '',
    name: campus?.name ?? '',
    address: campus?.address ?? '',
    phones: [0, 1, 2].map((i) => campus?.phones?.[i] ?? ''),
  });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const setPhone = (i) => (e) =>
    setForm({ ...form, phones: form.phones.map((p, k) => (k === i ? e.target.value : p)) });

  async function save(e) {
    e?.preventDefault();
    setBusy(true);
    setError('');
    setErrors({});
    try {
      const body = { name: form.name, address: form.address, phones: form.phones.filter((p) => p.trim()) };
      const res = adding
        ? await api('/master/campuses', { method: 'POST', body: { code: form.code, ...body } })
        : await api(`/master/campuses/${campus.id}`, { method: 'PATCH', body });
      onSaved(res.campus, adding);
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
      title={adding ? 'Add campus' : `Edit ${campus.code}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            {adding ? 'Add campus' : 'Save'}
          </Button>
        </>
      }
    >
      <form onSubmit={save} className="space-y-4" noValidate>
        {error && <Alert kind="error">{error}</Alert>}
        {adding && (
          <Field
            label="Campus code"
            hint="Letters and numbers, up to 10, e.g. ZITM or 12. It is printed in order numbers and can never be changed."
            error={errors.code}
          >
            {({ id, error: e }) => (
              <Input
                id={id}
                autoFocus
                autoCapitalize="characters"
                spellCheck={false}
                value={form.code}
                onChange={(ev) => setForm({ ...form, code: ev.target.value.toUpperCase() })}
                error={e}
              />
            )}
          </Field>
        )}
        <Field label="Campus name" hint="Printed at the top of the Short Course receipt." error={errors.name}>
          {({ id, error: e }) => (
            <Input id={id} autoFocus={!adding} value={form.name} onChange={set('name')} error={e} />
          )}
        </Field>
        <Field label="Address" hint="One or two lines. Printed at the bottom of the receipt." error={errors.address}>
          {({ id, error: e }) => (
            <Textarea
              id={id}
              rows={2}
              value={form.address}
              onChange={set('address')}
              error={e}
              placeholder="Opposite SS Model Town, Main Chakri Road, Rawalpindi"
            />
          )}
        </Field>
        <div>
          <div className="mb-1.5 text-sm font-medium text-slate-700">Phone numbers (up to 3)</div>
          <div className="grid gap-3 sm:grid-cols-3">
            {form.phones.map((phone, i) => (
              <Input
                key={i}
                aria-label={`Phone ${i + 1}`}
                inputMode="tel"
                placeholder={i === 0 ? '0300-1234567' : '(optional)'}
                value={phone}
                onChange={setPhone(i)}
                error={i === 0 ? errors.phones : undefined}
              />
            ))}
          </div>
          {errors.phones && <p className="mt-1.5 text-sm font-medium text-red-700">{errors.phones}</p>}
        </div>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export default function CampusesPage() {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState(null); // { campus } (campus null = adding)

  const load = useCallback(() => {
    api('/master/campuses')
      .then((r) => setItems(r.items))
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const columns = [
    { key: 'code', label: 'Code', render: (c) => <span className="font-semibold">{c.code}</span> },
    { key: 'name', label: 'Name' },
    {
      key: 'phones',
      label: 'Phones',
      render: (c) => c.phones.join(', ') || <span className="text-muted">Not set</span>,
    },
    { key: 'admins', label: 'Campus admins', render: (c) => c.admins },
    { key: 'staff', label: 'Staff', render: (c) => c.staff },
    {
      key: 'actions',
      label: <span className="sr-only">Actions</span>,
      align: 'right',
      render: (c) => (
        <Button size="sm" variant="secondary" onClick={() => setDialog({ campus: c })}>
          Edit
        </Button>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Campuses"
        subtitle="Add a campus with its address and phones, then add its campus admins on the Accounts screen. Short Course receipts read these details."
        actions={<Button onClick={() => setDialog({ campus: null })}>Add campus</Button>}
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
      <Card padded={false}>
        {items ? <Table columns={columns} rows={items} empty="No campuses yet." /> : <Loading />}
      </Card>
      {dialog && (
        <CampusModal
          key={dialog.campus?.id ?? 'new'}
          campus={dialog.campus}
          onClose={() => setDialog(null)}
          onSaved={(c, added) => {
            setDialog(null);
            setNotice(
              added ? `Campus ${c.code} added. Now add its campus admin on the Accounts screen.` : `Saved: ${c.code}.`,
            );
            load();
          }}
        />
      )}
    </>
  );
}
