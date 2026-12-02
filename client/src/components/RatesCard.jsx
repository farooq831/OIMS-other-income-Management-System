import { useEffect, useState } from 'react';
import { formatDateTime, formatPaisa, parseRupeesToPaisa } from '@skans/shared';
import { api } from '../lib/api.js';
import { Alert, Button, Card, Field, Input, Table } from './ui.jsx';

const rupees = (paisa) => formatPaisa(paisa, { symbol: false });

// Price per page for students and the vendor's rate. Campus admins change them; the accountant
// sees the same rates and every change (who, when, from what to what).
export default function RatesCard({ canEdit, className }) {
  const [rates, setRates] = useState(null);
  const [history, setHistory] = useState([]);
  const [form, setForm] = useState({ student: '', vendor: '' });
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    Promise.all([api('/settings/rates'), api('/settings/rates/history')])
      .then(([r, h]) => {
        if (!live) return;
        setRates(r);
        setForm({ student: rupees(r.studentRatePaisa), vendor: rupees(r.vendorRatePaisa) });
        setHistory(h.items);
      })
      .catch((err) => live && setMessage({ kind: 'error', text: err.message }));
    return () => {
      live = false;
    };
  }, [reload]);

  async function save(e) {
    e.preventDefault();
    const studentRatePaisa = parseRupeesToPaisa(form.student);
    const vendorRatePaisa = parseRupeesToPaisa(form.vendor);
    const next = {};
    if (!studentRatePaisa) next.studentRatePaisa = 'Enter the price in rupees, for example 2 or 2.50.';
    if (!vendorRatePaisa) next.vendorRatePaisa = 'Enter the rate in rupees, for example 1.80.';
    setErrors(next);
    setMessage(null);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      await api('/settings/rates', { method: 'PUT', body: { studentRatePaisa, vendorRatePaisa } });
      setMessage({ kind: 'success', text: 'Saved. New orders at both campuses now use these rates.' });
      setReload((n) => n + 1);
    } catch (err) {
      setErrors(err.fields ?? {});
      setMessage({ kind: 'error', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  const unchanged =
    rates &&
    parseRupeesToPaisa(form.student) === Number(rates.studentRatePaisa) &&
    parseRupeesToPaisa(form.vendor) === Number(rates.vendorRatePaisa);

  return (
    <Card title="Rates per page" className={className}>
      <p className="mb-4 text-muted">
        One price list for both campuses. A change applies to new orders only; orders already taken keep their price.
      </p>
      {rates && canEdit && (
        <form onSubmit={save} className="grid max-w-xl gap-4 sm:grid-cols-2">
          <Field label="Student price per page (Rs)" error={errors.studentRatePaisa}>
            {({ id, error }) => (
              <Input
                id={id}
                error={error}
                inputMode="decimal"
                value={form.student}
                onChange={(e) => setForm({ ...form, student: e.target.value })}
              />
            )}
          </Field>
          <Field label="Vendor rate per page (Rs)" error={errors.vendorRatePaisa}>
            {({ id, error }) => (
              <Input
                id={id}
                error={error}
                inputMode="decimal"
                value={form.vendor}
                onChange={(e) => setForm({ ...form, vendor: e.target.value })}
              />
            )}
          </Field>
          <div className="sm:col-span-2">
            <Button type="submit" loading={busy} disabled={unchanged}>
              Save rates
            </Button>
          </div>
        </form>
      )}
      {rates && !canEdit && (
        <div className="flex flex-wrap gap-8 text-lg">
          <div>
            Student price: <b>{formatPaisa(rates.studentRatePaisa)}</b> per page
          </div>
          <div>
            Vendor rate: <b>{formatPaisa(rates.vendorRatePaisa)}</b> per page
          </div>
        </div>
      )}
      {message && (
        <Alert kind={message.kind} className="mt-4">
          {message.text}
        </Alert>
      )}
      <h3 className="mt-6 mb-2 font-semibold">Changes</h3>
      <Table
        empty="The rates have not been changed yet."
        rows={history}
        columns={[
          { key: 'at', label: 'When', render: (r) => formatDateTime(r.at) },
          {
            key: 'by',
            label: 'Changed by',
            render: (r) => `${r.byName ?? ''}${r.campusCode ? ` (${r.campusCode})` : ''}`,
          },
          {
            key: 'student',
            label: 'Student price',
            render: (r) => `${formatPaisa(r.before?.studentRatePaisa)} → ${formatPaisa(r.after?.studentRatePaisa)}`,
          },
          {
            key: 'vendor',
            label: 'Vendor rate',
            render: (r) => `${formatPaisa(r.before?.vendorRatePaisa)} → ${formatPaisa(r.after?.vendorRatePaisa)}`,
          },
        ]}
      />
    </Card>
  );
}
