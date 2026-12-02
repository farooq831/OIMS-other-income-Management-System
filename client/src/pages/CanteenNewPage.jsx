// One-screen canteen payment: pick the canteen, add the bills (rent and/or electricity, each with its picture or
// PDF attached), take the payment, save and print.
// Enter = next box · Ctrl+Enter = save and print · Alt+A = add a bill · Esc = clear.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BILL_TYPES, PAYMENT_METHODS, createCanteenBookingSchema, formatPaisa, pakistanDay } from '@skans/shared';
import Combobox from '../components/Combobox.jsx';
import { Icon } from '../components/Icon.jsx';
import { Alert, Button, Card, Field, Input, Kbd, cx } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { printReceipt } from '../lib/print.jsx';

const MAX_LINES = 5; // more would not fit on the receipt sheet
const uid = () => crypto.randomUUID();
const thisMonth = () => pakistanDay().slice(0, 7);
const blankLine = (billType = 'rent', month = thisMonth()) => ({ uid: uid(), billType, month, amount: '' });
const blank = () => ({
  key: uid(),
  canteenText: '',
  canteenId: null,
  lines: [blankLine()],
  method: PAYMENT_METHODS.CASH,
  reference: '',
});
const DRAFT = (userId) => `oims.canteenDraft.${userId}`;
const toPaisa = (rupees) => {
  const n = Number(String(rupees).replace(/,/g, ''));
  return rupees === '' || Number.isNaN(n) ? undefined : Math.round(n * 100);
};
const FILE_TYPES = 'image/jpeg,image/png,application/pdf';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthText = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1] ?? ''} ${m.slice(0, 4)}`;

function loadDraft(userId) {
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT(userId)) ?? 'null');
    if (saved && Array.isArray(saved.lines) && saved.lines.length) return { ...blank(), ...saved };
  } catch {
    /* no draft */
  }
  return blank();
}

// The small preview of an attached bill: the picture itself, or a PDF label.
function BillPreview({ file }) {
  const url = useMemo(() => (file && file.type.startsWith('image/') ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => url && URL.revokeObjectURL(url), [url]);
  if (!file) return null;
  return url ? (
    <img src={url} alt="Attached bill" className="h-14 w-14 rounded-lg border border-line object-cover" />
  ) : (
    <span className="inline-flex h-14 w-14 items-center justify-center rounded-lg border border-line bg-slate-50 text-sm font-bold">
      PDF
    </span>
  );
}

export default function CanteenNewPage() {
  const { user } = useAuth();
  const [form, setForm] = useState(() => loadDraft(user.id));
  const [files, setFiles] = useState({}); // line uid -> File (files cannot be kept in a draft)
  const [canteens, setCanteens] = useState(null);
  const [proof, setProof] = useState(null);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saved, setSaved] = useState(null);
  const [saving, setSaving] = useState(false);
  const [undo, setUndo] = useState(null);
  const root = useRef(null);

  // A reload never loses the typing (the attached files must be chosen again).
  useEffect(() => {
    try {
      localStorage.setItem(DRAFT(user.id), JSON.stringify(form));
    } catch {
      /* private window */
    }
  }, [form, user.id]);

  const loadCanteens = useCallback(() => {
    api('/canteen/canteens')
      .then((r) => setCanteens(r.items))
      .catch((e) => setFormError(e.message));
  }, []);
  useEffect(loadCanteens, [loadCanteens]);

  const focus = useCallback((name) => {
    const el = root.current?.querySelector(`[data-field="${name}"]`);
    el?.focus();
    return Boolean(el);
  }, []);
  useEffect(() => {
    focus('canteen');
  }, [focus]);

  const canteen = canteens?.find((c) => c.id === form.canteenId);

  // Bills already paid for the chosen canteen and months: a warning, never a block.
  const [paid, setPaid] = useState({}); // "canteenId|month" -> receipts
  const asked = useRef(new Set());
  const months = [...new Set(form.lines.map((l) => l.month).filter((m) => /^\d{4}-\d{2}$/.test(m)))].join(',');
  useEffect(() => {
    if (!form.canteenId) return;
    for (const month of months.split(',').filter(Boolean)) {
      const key = `${form.canteenId}|${month}`;
      if (asked.current.has(key)) continue;
      asked.current.add(key);
      api(`/canteen/paid?month=${month}&canteenId=${form.canteenId}`)
        .then((r) => setPaid((p) => ({ ...p, [key]: r.items })))
        .catch(() => asked.current.delete(key));
    }
  }, [form.canteenId, months]);
  const earlier = (line) => (paid[`${form.canteenId}|${line.month}`] ?? []).filter((p) => p.billType === line.billType);
  const amountOf = (l) => toPaisa(l.amount) ?? 0;
  const totalPaisa = form.lines.reduce((t, l) => t + amountOf(l), 0);

  // A red message goes away as soon as the person corrects that box.
  const clearError = (...keys) =>
    setErrors((e) => (keys.some((k) => e[k]) ? { ...e, ...Object.fromEntries(keys.map((k) => [k, undefined])) } : e));
  const set = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    clearError(k === 'reference' ? 'payment.reference' : k);
  };
  const setLine = (lineUid, patch) => {
    setForm((f) => ({ ...f, lines: f.lines.map((l) => (l.uid === lineUid ? { ...l, ...patch } : l)) }));
    clearError(`type-${lineUid}`, `month-${lineUid}`, `amount-${lineUid}`);
  };
  const addLine = useCallback(() => {
    // The next bill is usually the other kind, for the same month.
    const line = (f) => {
      const last = f.lines[f.lines.length - 1];
      return blankLine(last?.billType === 'rent' ? 'electricity' : 'rent', last?.month);
    };
    let added;
    setForm((f) => {
      if (f.lines.length >= MAX_LINES) return f;
      added = line(f);
      return { ...f, lines: [...f.lines, added] };
    });
    setTimeout(() => added && focus(`month-${added.uid}`), 0);
  }, [focus]);
  const removeLine = (lineUid) => {
    setForm((f) => ({ ...f, lines: f.lines.length > 1 ? f.lines.filter((l) => l.uid !== lineUid) : f.lines }));
    setFiles((fs) => Object.fromEntries(Object.entries(fs).filter(([k]) => k !== lineUid)));
  };
  const chooseFile = (lineUid, file) => {
    setFiles((fs) => ({ ...fs, [lineUid]: file ?? undefined }));
    clearError(`file-${lineUid}`, 'bills');
  };

  // Type to search: the owner's name or the campus, best matches first.
  const search = useCallback(
    async (q) => {
      const t = q.trim().toLowerCase();
      return (canteens ?? [])
        .filter((c) => `${c.ownerName} ${c.campus.code} ${c.campus.name}`.toLowerCase().includes(t))
        .sort(
          (a, b) =>
            Number(!a.ownerName.toLowerCase().startsWith(t)) - Number(!b.ownerName.toLowerCase().startsWith(t)) ||
            a.ownerName.localeCompare(b.ownerName),
        )
        .slice(0, 8)
        .map((c) => ({ key: `c${c.id}`, label: c.ownerName, sub: `${c.campus.code} - ${c.campus.name}`, canteen: c }));
    },
    [canteens],
  );

  const payload = () => ({
    idempotencyKey: form.key,
    // A canteen that is no longer on the list (switched off, or from an old draft) counts as not chosen.
    canteenId: canteens?.some((c) => c.id === form.canteenId) ? form.canteenId : undefined,
    lines: form.lines.map((l) => ({ billType: l.billType, month: l.month, amountPaisa: toPaisa(l.amount) })),
    payment:
      form.method === PAYMENT_METHODS.CASH
        ? { method: PAYMENT_METHODS.CASH }
        : { method: PAYMENT_METHODS.BANK_TRANSFER, reference: form.reference },
  });

  // Errors use paths like "lines.1.amountPaisa"; the screen keys them by box.
  const toScreen = (fields) => {
    const out = {};
    const names = { billType: 'type', month: 'month', amountPaisa: 'amount' };
    for (const [path, message] of Object.entries(fields)) {
      const m = /^lines\.(\d+)\.(\w+)/.exec(path);
      if (m && form.lines[Number(m[1])]) out[`${names[m[2]] ?? 'amount'}-${form.lines[Number(m[1])].uid}`] ??= message;
      else out[path.split('.').slice(0, 2).join('.')] ??= message;
    }
    return out;
  };

  const firstError = (screen) => {
    const order = [
      'canteenId',
      ...form.lines.flatMap((l) => [`type-${l.uid}`, `month-${l.uid}`, `amount-${l.uid}`, `file-${l.uid}`]),
      'payment.reference',
      'proof',
    ];
    const key = order.find((k) => screen[k]);
    if (!key) return;
    const map = { canteenId: 'canteen', 'payment.reference': 'reference', proof: 'proofButton' };
    const [kind, ...rest] = key.split('-');
    focus(map[key] ?? `${kind === 'type' ? 'month' : kind}-${rest.join('-')}`);
  };

  async function save() {
    if (saving) return;
    setFormError('');
    setSaved(null);
    const check = createCanteenBookingSchema.safeParse(payload());
    const found = {};
    if (!check.success) {
      const fields = {};
      for (const issue of check.error.issues) fields[issue.path.join('.')] ??= issue.message;
      Object.assign(found, toScreen(fields));
    }
    for (const l of form.lines) {
      const f = files[l.uid];
      if (!f) found[`file-${l.uid}`] = 'Attach the picture or PDF of this bill.';
      else if (!FILE_TYPES.split(',').includes(f.type) && !/\.(jpe?g|png|pdf)$/i.test(f.name)) {
        found[`file-${l.uid}`] = 'The bill must be a JPG or PNG picture, or a PDF.';
      }
    }
    if (form.method === PAYMENT_METHODS.BANK_TRANSFER && !proof) {
      found.proof = 'Attach a photo or screenshot of the bank transfer.';
    }
    if (Object.keys(found).length) {
      setErrors(found);
      setFormError('Please fix the boxes marked in red.');
      firstError(found);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      const data = new FormData();
      data.append('data', JSON.stringify(check.data));
      for (const l of form.lines) data.append('bills', files[l.uid]);
      if (form.method === PAYMENT_METHODS.BANK_TRANSFER) data.append('proof', proof);
      const res = await api('/canteen/bookings', { method: 'POST', form: data });
      setSaved(res.booking);
      setUndo(null);
      printReceipt(res.booking);
      setForm(blank());
      asked.current.clear(); // the next payment asks again, so it sees this one
      setPaid({});
      setFiles({});
      setProof(null);
      setTimeout(() => focus('canteen'), 0);
    } catch (err) {
      const screen = toScreen({ ...err.fields });
      if (err.fields?.bills) screen[`file-${form.lines[0].uid}`] = err.fields.bills;
      setErrors(screen);
      setFormError(err.message);
      firstError(screen);
    } finally {
      setSaving(false);
    }
  }

  const isEmpty = () => !form.canteenText && form.lines.every((l) => !l.amount) && Object.keys(files).length === 0;

  function clearForm() {
    if (isEmpty() && !proof) return focus('canteen');
    setUndo({ form, files, proof });
    setForm(blank());
    setFiles({});
    setProof(null);
    setErrors({});
    setFormError('');
    setTimeout(() => focus('canteen'), 0);
  }

  function onKeyDown(e) {
    if (e.key === 'Enter' && e.ctrlKey) {
      e.preventDefault();
      save();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      clearForm();
    } else if (e.altKey && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      addLine();
    } else if (e.key === 'Enter' && !e.altKey && !e.shiftKey) {
      const target = e.target;
      const isText =
        target.tagName === 'INPUT'
          ? !['file', 'checkbox', 'radio'].includes(target.type)
          : target.tagName === 'TEXTAREA';
      if (!isText) return;
      e.preventDefault();
      const all = [...(root.current?.querySelectorAll('[data-field]') ?? [])];
      const here = all.indexOf(target.closest('[data-field]') ?? target);
      all[here + 1]?.focus();
    }
  }

  const proofUrl = useMemo(() => (proof ? URL.createObjectURL(proof) : null), [proof]);
  useEffect(() => () => proofUrl && URL.revokeObjectURL(proofUrl), [proofUrl]);

  return (
    <div ref={root} onKeyDown={onKeyDown}>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight">New canteen payment</h1>
        <p className="mt-1 text-muted">
          Choose the canteen, add the rent and electricity bills with their pictures or PDFs, take the payment, then
          save.
        </p>
      </div>

      {saved && (
        <Alert
          kind="success"
          className="mb-5 text-lg"
          title={`Saved: ${saved.number}`}
          action={
            <Button size="sm" variant="secondary" onClick={() => printReceipt(saved)}>
              Print again
            </Button>
          }
        >
          {saved.canteen.ownerName} · {saved.bills.summary} · {formatPaisa(saved.totalPaisa)}
        </Alert>
      )}
      {undo && (
        <Alert
          kind="info"
          className="mb-5"
          action={
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setForm(undo.form);
                setFiles(undo.files);
                setProof(undo.proof);
                setUndo(null);
                setTimeout(() => focus('canteen'), 0);
              }}
            >
              Undo
            </Button>
          }
        >
          The form was cleared.
        </Alert>
      )}
      {formError && (
        <Alert kind="error" className="mb-5">
          {formError}
        </Alert>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-6">
          <Card title="Canteen" step="1">
            <Field
              label="Canteen owner"
              error={errors.canteenId}
              hint={
                canteen
                  ? `Campus: ${canteen.campus.code} - ${canteen.campus.name}`
                  : canteens?.length === 0
                    ? 'No canteens yet. Please ask your campus admin to add them.'
                    : ''
              }
            >
              {({ id }) => (
                <Combobox
                  id={id}
                  data-field="canteen"
                  error={errors.canteenId}
                  placeholder={canteens ? 'Start typing the owner name…' : 'Loading…'}
                  autoHighlight
                  delay={0}
                  value={form.canteenText}
                  onChange={(v) => {
                    setForm((f) => ({ ...f, canteenText: v, canteenId: null }));
                    clearError('canteenId');
                  }}
                  search={search}
                  onPick={(o) => {
                    setForm((f) => ({ ...f, canteenText: o.canteen.ownerName, canteenId: o.canteen.id }));
                    setTimeout(() => {
                      const all = [...(root.current?.querySelectorAll('[data-field]') ?? [])];
                      const here = all.findIndex((el) => el.dataset.field === 'canteen');
                      all[here + 1]?.focus();
                    }, 0);
                  }}
                />
              )}
            </Field>
          </Card>

          <Card title="Bills" step="2">
            <div className="space-y-4">
              {form.lines.map((line, index) => (
                <div
                  key={line.uid}
                  className={cx('rounded-xl', form.lines.length > 1 && 'border border-line bg-slate-50/70 p-4')}
                >
                  {form.lines.length > 1 && (
                    <div className="mb-3 flex items-center justify-between">
                      <span className="text-sm font-semibold text-muted">Bill {index + 1}</span>
                      <Button size="sm" variant="ghost" onClick={() => removeLine(line.uid)} tabIndex={-1}>
                        Remove
                      </Button>
                    </div>
                  )}
                  <fieldset className="mb-4">
                    <legend className="sr-only">Which bill is it?</legend>
                    <div className="grid grid-cols-2 gap-2">
                      {Object.entries(BILL_TYPES).map(([value, label]) => (
                        <label
                          key={value}
                          className={cx(
                            'flex h-12 cursor-pointer items-center justify-center rounded-xl border font-semibold transition-colors has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-brand-100',
                            line.billType === value
                              ? 'border-brand-700 bg-brand-700 text-white shadow-sm'
                              : 'border-edge bg-white text-ink hover:border-slate-400',
                          )}
                        >
                          <input
                            type="radio"
                            name={`type-${line.uid}`}
                            value={value}
                            className="sr-only"
                            checked={line.billType === value}
                            onChange={() => setLine(line.uid, { billType: value })}
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Month of the bill" error={errors[`month-${line.uid}`]}>
                      {({ id }) => (
                        <Input
                          id={id}
                          data-field={`month-${line.uid}`}
                          error={errors[`month-${line.uid}`]}
                          type="month"
                          value={line.month}
                          onChange={(e) => setLine(line.uid, { month: e.target.value })}
                        />
                      )}
                    </Field>
                    <Field
                      label="Amount (Rs)"
                      error={errors[`amount-${line.uid}`]}
                      hint={
                        line.billType === 'rent' && canteen?.agreedRentPaisa
                          ? `Agreed monthly rent: ${formatPaisa(canteen.agreedRentPaisa)}`
                          : ''
                      }
                    >
                      {({ id }) => (
                        <Input
                          id={id}
                          data-field={`amount-${line.uid}`}
                          error={errors[`amount-${line.uid}`]}
                          inputMode="decimal"
                          autoComplete="off"
                          placeholder="25000"
                          value={line.amount}
                          onChange={(e) => setLine(line.uid, { amount: e.target.value })}
                        />
                      )}
                    </Field>
                  </div>
                  {earlier(line).length > 0 && (
                    <Alert kind="warning" className="mt-4">
                      {BILL_TYPES[line.billType]} for {monthText(line.month)} was already paid:{' '}
                      {earlier(line)
                        .map((p) => `${p.number} (${formatPaisa(p.amountPaisa)})`)
                        .join(', ')}
                      . You can still save if this is another payment.
                    </Alert>
                  )}
                  <Field
                    className="mt-4"
                    label="Picture or PDF of the bill"
                    error={errors[`file-${line.uid}`]}
                    hint="JPG, PNG or PDF. It is saved with the receipt."
                  >
                    {() => (
                      <div className="flex items-center gap-3">
                        <label className="inline-flex h-11 cursor-pointer items-center rounded-xl border border-edge bg-white px-4 font-semibold shadow-sm hover:border-slate-400 has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-brand-100">
                          <Icon name="upload" className="mr-2 h-5 w-5 text-brand-800" />
                          {files[line.uid] ? 'Change file' : 'Attach bill'}
                          <input
                            data-field={`file-${line.uid}`}
                            type="file"
                            accept={FILE_TYPES}
                            className="sr-only"
                            onChange={(e) => chooseFile(line.uid, e.target.files?.[0])}
                          />
                        </label>
                        <BillPreview file={files[line.uid]} />
                        {files[line.uid] && (
                          <span className="min-w-0 truncate text-sm text-muted">{files[line.uid].name}</span>
                        )}
                      </div>
                    )}
                  </Field>
                </div>
              ))}
            </div>
            <Button
              variant="soft"
              className="mt-4 w-full border-2 border-dashed border-brand-200"
              onClick={addLine}
              disabled={form.lines.length >= MAX_LINES}
            >
              + Add another bill
            </Button>
          </Card>
        </div>

        <div className="space-y-4 lg:sticky lg:top-6">
          <Card title="Payment" step="3">
            <fieldset>
              <legend className="sr-only">How did the owner pay?</legend>
              <div className="grid grid-cols-2 gap-2">
                {[
                  [PAYMENT_METHODS.CASH, 'Cash', 'cash'],
                  [PAYMENT_METHODS.BANK_TRANSFER, 'Bank transfer', 'card'],
                ].map(([value, label, icon]) => (
                  <label
                    key={value}
                    className={cx(
                      'flex h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border font-semibold transition-colors has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-brand-100',
                      form.method === value
                        ? 'border-brand-700 bg-brand-700 text-white shadow-sm'
                        : 'border-edge bg-white text-ink hover:border-slate-400',
                    )}
                  >
                    <input
                      type="radio"
                      name="method"
                      value={value}
                      className="sr-only"
                      checked={form.method === value}
                      onChange={() => setForm((f) => ({ ...f, method: value }))}
                    />
                    <Icon name={icon} className="h-5 w-5" />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>

            {form.method === PAYMENT_METHODS.BANK_TRANSFER && (
              <div className="mt-4 space-y-4">
                <Field label="Bank reference number" optional error={errors['payment.reference']}>
                  {({ id }) => (
                    <Input
                      id={id}
                      data-field="reference"
                      error={errors['payment.reference']}
                      autoComplete="off"
                      spellCheck={false}
                      value={form.reference}
                      onChange={set('reference')}
                    />
                  )}
                </Field>
                <Field label="Picture of the transfer" error={errors.proof}>
                  {() => (
                    <div className="flex items-center gap-3">
                      <label className="inline-flex h-11 cursor-pointer items-center rounded-xl border border-edge bg-white px-4 font-semibold shadow-sm hover:border-slate-400 has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-brand-100">
                        <Icon name="upload" className="mr-2 h-5 w-5 text-brand-800" />
                        {proof ? 'Change picture' : 'Choose picture'}
                        <input
                          data-field="proofButton"
                          type="file"
                          accept="image/jpeg,image/png"
                          className="sr-only"
                          onChange={(e) => {
                            setProof(e.target.files?.[0] ?? null);
                            clearError('proof');
                          }}
                        />
                      </label>
                      {proofUrl && (
                        <img
                          src={proofUrl}
                          alt="Transfer picture"
                          className="h-14 w-14 rounded-lg border border-line object-cover"
                        />
                      )}
                    </div>
                  )}
                </Field>
              </div>
            )}

            <div className="mt-5 rounded-xl bg-slate-50 p-4">
              {form.lines.some((l) => amountOf(l) > 0) ? (
                <ul className="mb-3 space-y-1 border-b border-line pb-3 text-sm">
                  {form.lines
                    .filter((l) => amountOf(l) > 0)
                    .map((l) => (
                      <li key={l.uid} className="flex justify-between gap-3">
                        <span className="min-w-0 truncate text-slate-700">{BILL_TYPES[l.billType]}</span>
                        <span className="whitespace-nowrap tabular-nums">{formatPaisa(amountOf(l))}</span>
                      </li>
                    ))}
                </ul>
              ) : (
                <p className="mb-3 border-b border-line pb-3 text-sm text-muted">
                  The bills you add will be listed here with their amounts.
                </p>
              )}
              <div className="flex items-baseline justify-between">
                <span className="text-lg font-medium">Total to pay</span>
                <span className="text-3xl font-bold tabular-nums text-brand-800" data-testid="booking-total">
                  {formatPaisa(totalPaisa)}
                </span>
              </div>
            </div>

            <div className="mt-5 space-y-2">
              <Button data-field="save" size="xl" className="w-full" loading={saving} onClick={save}>
                <Icon name="printer" className="h-6 w-6" />
                Save and print
              </Button>
              <Button variant="ghost" className="w-full" onClick={clearForm} tabIndex={-1}>
                Clear form
              </Button>
            </div>
          </Card>

          <div
            className="flex flex-wrap justify-center gap-x-4 gap-y-1 px-2 text-sm text-muted"
            aria-label="Keyboard shortcuts"
          >
            <span>
              <Kbd>Enter</Kbd> next box
            </span>
            <span>
              <Kbd>Ctrl</Kbd>+<Kbd>Enter</Kbd> save
            </span>
            <span>
              <Kbd>Alt</Kbd>+<Kbd>A</Kbd> add bill
            </span>
            <span>
              <Kbd>Esc</Kbd> clear
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
