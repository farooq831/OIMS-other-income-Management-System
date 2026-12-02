// One-screen scrap sale: the buyer's name, the items with a price each, the PDF of the mail attachment, the payment,
// then save and print. Item names suggest the ones used before.
// Enter = next box · Ctrl+Enter = save and print · Alt+A = add an item · Esc = clear.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PAYMENT_METHODS, createScrapBookingSchema, formatPaisa } from '@skans/shared';
import { Icon } from '../components/Icon.jsx';
import { Alert, Button, Card, Field, Input, Kbd, cx } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { printReceipt } from '../lib/print.jsx';

const MAX_LINES = 6; // more would not fit on the receipt sheet
const uid = () => crypto.randomUUID();
const blankLine = () => ({ uid: uid(), itemName: '', amount: '' });
const blank = () => ({
  key: uid(),
  buyerName: '',
  lines: [blankLine()],
  method: PAYMENT_METHODS.CASH,
  reference: '',
});
const DRAFT = (userId) => `oims.scrapDraft.${userId}`;
const toPaisa = (rupees) => {
  const n = Number(String(rupees).replace(/,/g, ''));
  return rupees === '' || Number.isNaN(n) ? undefined : Math.round(n * 100);
};

function loadDraft(userId) {
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT(userId)) ?? 'null');
    if (saved && Array.isArray(saved.lines) && saved.lines.length) return { ...blank(), ...saved };
  } catch {
    /* no draft */
  }
  return blank();
}

export default function ScrapNewPage() {
  const { user } = useAuth();
  const [form, setForm] = useState(() => loadDraft(user.id));
  const [mail, setMail] = useState(null); // the PDF (a file cannot be kept in a draft)
  const [proof, setProof] = useState(null);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saved, setSaved] = useState(null);
  const [saving, setSaving] = useState(false);
  const [undo, setUndo] = useState(null);
  const [suggestions, setSuggestions] = useState([]);
  const root = useRef(null);

  // A reload never loses the typing (the PDF must be chosen again).
  useEffect(() => {
    try {
      localStorage.setItem(DRAFT(user.id), JSON.stringify(form));
    } catch {
      /* private window */
    }
  }, [form, user.id]);

  const focus = useCallback((name) => {
    const el = root.current?.querySelector(`[data-field="${name}"]`);
    el?.focus();
    return Boolean(el);
  }, []);
  useEffect(() => {
    focus('buyer');
  }, [focus]);

  // Item names used before, for the box being typed in (a short pause so every key press does not hit the server).
  const [typing, setTyping] = useState('');
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      api(`/scrap/items?q=${encodeURIComponent(typing)}`)
        .then((r) => current && setSuggestions(r.items))
        .catch(() => {});
    }, 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [typing]);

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
    clearError(`item-${lineUid}`, `amount-${lineUid}`);
  };
  const addLine = useCallback(() => {
    const line = blankLine();
    setForm((f) => (f.lines.length >= MAX_LINES ? f : { ...f, lines: [...f.lines, line] }));
    setTimeout(() => focus(`item-${line.uid}`), 0);
  }, [focus]);
  const removeLine = (lineUid) =>
    setForm((f) => ({ ...f, lines: f.lines.length > 1 ? f.lines.filter((l) => l.uid !== lineUid) : f.lines }));

  const payload = () => ({
    idempotencyKey: form.key,
    buyerName: form.buyerName,
    lines: form.lines.map((l) => ({ itemName: l.itemName, amountPaisa: toPaisa(l.amount) })),
    payment:
      form.method === PAYMENT_METHODS.CASH
        ? { method: PAYMENT_METHODS.CASH }
        : { method: PAYMENT_METHODS.BANK_TRANSFER, reference: form.reference },
  });

  // Errors use paths like "lines.1.amountPaisa"; the screen keys them by box.
  const toScreen = (fields) => {
    const out = {};
    for (const [path, message] of Object.entries(fields)) {
      const m = /^lines\.(\d+)\.(\w+)/.exec(path);
      if (m && form.lines[Number(m[1])]) {
        out[`${m[2] === 'itemName' ? 'item' : 'amount'}-${form.lines[Number(m[1])].uid}`] ??= message;
      } else out[path.split('.').slice(0, 2).join('.')] ??= message;
    }
    return out;
  };

  const firstError = (screen) => {
    const order = [
      'buyerName',
      ...form.lines.flatMap((l) => [`item-${l.uid}`, `amount-${l.uid}`]),
      'mail',
      'payment.reference',
      'proof',
    ];
    const key = order.find((k) => screen[k]);
    if (!key) return;
    focus({ buyerName: 'buyer', mail: 'mail', 'payment.reference': 'reference', proof: 'proofButton' }[key] ?? key);
  };

  async function save() {
    if (saving) return;
    setFormError('');
    setSaved(null);
    const check = createScrapBookingSchema.safeParse(payload());
    const found = {};
    if (!check.success) {
      const fields = {};
      for (const issue of check.error.issues) fields[issue.path.join('.')] ??= issue.message;
      Object.assign(found, toScreen(fields));
    }
    if (!mail) found.mail = 'Attach the PDF of the mail attachment.';
    else if (mail.type !== 'application/pdf' && !/\.pdf$/i.test(mail.name))
      found.mail = 'The mail attachment must be a PDF.';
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
      data.append('mail', mail);
      if (form.method === PAYMENT_METHODS.BANK_TRANSFER) data.append('proof', proof);
      const res = await api('/scrap/bookings', { method: 'POST', form: data });
      setSaved(res.booking);
      setUndo(null);
      printReceipt(res.booking);
      setForm(blank());
      setMail(null);
      setProof(null);
      setTimeout(() => focus('buyer'), 0);
    } catch (err) {
      const screen = toScreen({ ...err.fields });
      if (err.fields?.mail) screen.mail = err.fields.mail;
      setErrors(screen);
      setFormError(err.message);
      firstError(screen);
    } finally {
      setSaving(false);
    }
  }

  const isEmpty = () => !form.buyerName && form.lines.every((l) => !l.itemName && !l.amount) && !mail;

  function clearForm() {
    if (isEmpty() && !proof) return focus('buyer');
    setUndo({ form, mail, proof });
    setForm(blank());
    setMail(null);
    setProof(null);
    setErrors({});
    setFormError('');
    setTimeout(() => focus('buyer'), 0);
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
        <h1 className="text-2xl font-bold tracking-tight">New scrap sale</h1>
        <p className="mt-1 text-muted">
          Enter the buyer and the items with their prices, attach the mail PDF, take the payment, then save.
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
          {saved.buyer.name} · {saved.items.summary} · {formatPaisa(saved.totalPaisa)}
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
                setMail(undo.mail);
                setProof(undo.proof);
                setUndo(null);
                setTimeout(() => focus('buyer'), 0);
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

      <datalist id="scrap-item-names">
        {suggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-6">
          <Card title="Buyer" step="1">
            <Field label="Buyer name" error={errors.buyerName}>
              {({ id }) => (
                <Input
                  id={id}
                  data-field="buyer"
                  error={errors.buyerName}
                  autoFocus
                  autoComplete="off"
                  value={form.buyerName}
                  onChange={set('buyerName')}
                />
              )}
            </Field>
          </Card>

          <Card title="Items" step="2">
            <div className="space-y-4">
              {form.lines.map((line, index) => (
                <div
                  key={line.uid}
                  className={cx('rounded-xl', form.lines.length > 1 && 'border border-line bg-slate-50/70 p-4')}
                >
                  {form.lines.length > 1 && (
                    <div className="mb-3 flex items-center justify-between">
                      <span className="text-sm font-semibold text-muted">Item {index + 1}</span>
                      <Button size="sm" variant="ghost" onClick={() => removeLine(line.uid)} tabIndex={-1}>
                        Remove
                      </Button>
                    </div>
                  )}
                  <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_200px]">
                    <Field label="Item name" error={errors[`item-${line.uid}`]}>
                      {({ id }) => (
                        <Input
                          id={id}
                          data-field={`item-${line.uid}`}
                          error={errors[`item-${line.uid}`]}
                          list="scrap-item-names"
                          maxLength={50}
                          autoComplete="off"
                          placeholder="Old chairs"
                          value={line.itemName}
                          onFocus={() => setTyping(line.itemName)}
                          onChange={(e) => {
                            setLine(line.uid, { itemName: e.target.value });
                            setTyping(e.target.value);
                          }}
                        />
                      )}
                    </Field>
                    <Field label="Price (Rs)" error={errors[`amount-${line.uid}`]}>
                      {({ id }) => (
                        <Input
                          id={id}
                          data-field={`amount-${line.uid}`}
                          error={errors[`amount-${line.uid}`]}
                          inputMode="decimal"
                          autoComplete="off"
                          placeholder="12000"
                          value={line.amount}
                          onChange={(e) => setLine(line.uid, { amount: e.target.value })}
                        />
                      )}
                    </Field>
                  </div>
                </div>
              ))}
            </div>
            <Button
              variant="soft"
              className="mt-4 w-full border-2 border-dashed border-brand-200"
              onClick={addLine}
              disabled={form.lines.length >= MAX_LINES}
            >
              + Add another item
            </Button>
          </Card>

          <Card title="Mail attachment" step="3">
            <Field label="PDF of the mail attachment" error={errors.mail} hint="PDF only. It is saved with the sale.">
              {() => (
                <div className="flex items-center gap-3">
                  <label className="inline-flex h-11 cursor-pointer items-center rounded-xl border border-edge bg-white px-4 font-semibold shadow-sm hover:border-slate-400 has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-brand-100">
                    <Icon name="upload" className="mr-2 h-5 w-5 text-brand-800" />
                    {mail ? 'Change PDF' : 'Attach PDF'}
                    <input
                      data-field="mail"
                      type="file"
                      accept="application/pdf"
                      className="sr-only"
                      onChange={(e) => {
                        setMail(e.target.files?.[0] ?? null);
                        clearError('mail');
                      }}
                    />
                  </label>
                  {mail && (
                    <>
                      <span className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-line bg-slate-50 text-sm font-bold">
                        PDF
                      </span>
                      <span className="min-w-0 truncate text-sm text-muted">{mail.name}</span>
                    </>
                  )}
                </div>
              )}
            </Field>
          </Card>
        </div>

        <div className="space-y-4 lg:sticky lg:top-6">
          <Card title="Payment" step="4">
            <fieldset>
              <legend className="sr-only">How did the buyer pay?</legend>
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
                        <span className="min-w-0 truncate text-slate-700">{l.itemName || 'Item'}</span>
                        <span className="whitespace-nowrap tabular-nums">{formatPaisa(amountOf(l))}</span>
                      </li>
                    ))}
                </ul>
              ) : (
                <p className="mb-3 border-b border-line pb-3 text-sm text-muted">
                  The items you add will be listed here with their prices.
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
              <Kbd>Alt</Kbd>+<Kbd>A</Kbd> add item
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
