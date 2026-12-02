// One-screen CBE Unfreeze Paper registration, laid out like the other modules: student, papers, payment.
// Enter = next box · Ctrl+Enter = save and print · Alt+A = add a paper · Esc = clear.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PAYMENT_METHODS, createCbeBookingSchema, formatDate, formatPaisa, pakistanDay } from '@skans/shared';
import Combobox from '../components/Combobox.jsx';
import { Icon } from '../components/Icon.jsx';
import { Alert, Button, Card, Field, Input, Kbd, cx } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { printReceipt } from '../lib/print.jsx';

const MAX_LINES = 5; // more would not fit on the receipt sheet
const uid = () => crypto.randomUUID();
const paperLabel = (p) => p.code + ' - ' + p.name;
const blankLine = () => ({ uid: uid(), text: '', paperId: null, nextDate: '' });
const blank = () => ({
  key: uid(),
  regNo: '',
  name: '',
  lines: [blankLine()],
  method: PAYMENT_METHODS.CASH,
  reference: '',
});
const DRAFT = (userId) => `oims.cbeDraft.${userId}`;

function loadDraft(userId) {
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT(userId)) ?? 'null');
    if (saved && Array.isArray(saved.lines) && saved.lines.length) return { ...blank(), ...saved };
  } catch {
    /* no draft */
  }
  return blank();
}

export default function CbeNewPage() {
  const { user } = useAuth();
  const [form, setForm] = useState(() => loadDraft(user.id));
  const [papers, setPapers] = useState(null);
  const [proof, setProof] = useState(null);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saved, setSaved] = useState(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');
  const [undo, setUndo] = useState(null);
  const root = useRef(null);
  const lastLookup = useRef('');
  const today = pakistanDay();

  // A reload never loses the typing.
  useEffect(() => {
    try {
      localStorage.setItem(DRAFT(user.id), JSON.stringify(form));
    } catch {
      /* private window */
    }
  }, [form, user.id]);

  const loadPapers = useCallback(() => {
    api('/cbe/papers')
      .then((r) => setPapers(r.items))
      .catch((e) => setFormError(e.message));
  }, []);
  useEffect(loadPapers, [loadPapers]);

  const focus = useCallback((name) => {
    const el = root.current?.querySelector(`[data-field="${name}"]`);
    el?.focus();
    return Boolean(el);
  }, []);
  useEffect(() => {
    focus('regNo');
  }, [focus]);

  const priced = useMemo(
    () =>
      form.lines.map((l) => {
        const paper = papers?.find((p) => p.id === l.paperId);
        return paper ? { paper, amount: paper.pricePaisa } : null;
      }),
    [form.lines, papers],
  );
  const totalPaisa = priced.reduce((t, p) => t + (p?.amount ?? 0), 0);

  // Has this reg no already got one of these papers? A warning, never a block.
  const chosenIds = form.lines
    .map((l) => l.paperId)
    .filter(Boolean)
    .join(',');
  const dupKey = `${form.regNo.trim().toUpperCase()}|${chosenIds}`;
  const [dups, setDups] = useState({ key: '', items: [] });
  useEffect(() => {
    const regNo = form.regNo.trim();
    if (!regNo || !chosenIds) return;
    const timer = setTimeout(() => {
      api(`/cbe/duplicates?regNo=${encodeURIComponent(regNo)}&paperIds=${chosenIds}`)
        .then((r) => setDups({ key: dupKey, items: r.items }))
        .catch(() => {});
    }, 300);
    return () => clearTimeout(timer);
  }, [form.regNo, chosenIds, dupKey]);
  const earlier = (line) => (dups.key === dupKey ? dups.items.filter((d) => d.paperId === line.paperId) : []);

  // A red message goes away as soon as the person corrects that box.
  const clearError = (...keys) =>
    setErrors((e) => (keys.some((k) => e[k]) ? { ...e, ...Object.fromEntries(keys.map((k) => [k, undefined])) } : e));
  const set = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    clearError(`student.${k}`, 'payment.reference');
  };
  const setLine = (lineUid, patch) => {
    setForm((f) => ({ ...f, lines: f.lines.map((l) => (l.uid === lineUid ? { ...l, ...patch } : l)) }));
    clearError(`line-${lineUid}`, `date-${lineUid}`);
  };
  const addLine = useCallback(() => {
    const line = blankLine();
    setForm((f) => (f.lines.length >= MAX_LINES ? f : { ...f, lines: [...f.lines, line] }));
    setTimeout(() => focus(`paper-${line.uid}`), 0);
  }, [focus]);
  const removeLine = (lineUid) =>
    setForm((f) => ({ ...f, lines: f.lines.length > 1 ? f.lines.filter((l) => l.uid !== lineUid) : f.lines }));

  // Type to search: the paper code or name, best matches first, papers already on the receipt left out.
  const search = useCallback(
    async (q) => {
      const t = q.trim().toLowerCase();
      const taken = new Set(form.lines.map((l) => l.paperId));
      return (papers ?? [])
        .filter((p) => !taken.has(p.id) && `${p.code} ${p.name}`.toLowerCase().includes(t))
        .sort(
          (a, b) =>
            Number(!a.code.toLowerCase().startsWith(t)) - Number(!b.code.toLowerCase().startsWith(t)) ||
            a.code.localeCompare(b.code),
        )
        .slice(0, 8)
        .map((p) => ({ key: `p${p.id}`, label: paperLabel(p), sub: formatPaisa(p.pricePaisa), paper: p }));
    },
    [papers, form.lines],
  );
  // A returning student is found by registration number: the name fills in.
  async function lookup() {
    const regNo = form.regNo.trim();
    if (!regNo || lastLookup.current === regNo) return;
    lastLookup.current = regNo;
    try {
      const { student } = await api(`/cbe/students/lookup?regNo=${encodeURIComponent(regNo)}`);
      if (!student) return setNote('');
      setForm((f) => ({ ...f, name: f.name || student.name }));
      setNote('We know this student. Please check the name.');
    } catch {
      /* the lookup is only a convenience */
    }
  }

  const payload = () => ({
    idempotencyKey: form.key,
    student: { regNo: form.regNo, name: form.name },
    // A paper that is no longer on the list (switched off, or from an old draft) counts as not chosen.
    lines: form.lines.map((l) => ({
      paperId: papers?.some((p) => p.id === l.paperId) ? l.paperId : undefined,
      nextDate: l.nextDate || undefined,
    })),
    payment:
      form.method === PAYMENT_METHODS.CASH
        ? { method: PAYMENT_METHODS.CASH }
        : { method: PAYMENT_METHODS.BANK_TRANSFER, reference: form.reference },
    expectedTotalPaisa: totalPaisa || undefined,
  });

  // Server and form errors use paths like "lines.1.paperId"; the screen keys them by box.
  const toScreen = (fields) => {
    const out = {};
    for (const [path, message] of Object.entries(fields)) {
      const m = /^lines\.(\d+)\.(\w+)/.exec(path);
      if (m && form.lines[Number(m[1])]) {
        const lineUid = form.lines[Number(m[1])].uid;
        out[`${m[2] === 'nextDate' ? 'date' : 'line'}-${lineUid}`] ??= message;
      } else out[path.split('.').slice(0, 2).join('.')] ??= message;
    }
    return out;
  };

  const firstError = (screen) => {
    const order = [
      'student.regNo',
      'student.name',
      ...form.lines.flatMap((l) => [`line-${l.uid}`, `date-${l.uid}`]),
      'payment.reference',
      'proof',
    ];
    const key = order.find((k) => screen[k]);
    if (!key) return;
    const map = {
      'student.regNo': 'regNo',
      'student.name': 'name',
      'payment.reference': 'reference',
      proof: 'proofButton',
    };
    focus(map[key] ?? (key.startsWith('date-') ? `date-${key.slice(5)}` : `paper-${key.slice(5)}`));
  };

  async function save() {
    if (saving) return;
    setFormError('');
    setSaved(null);
    const check = createCbeBookingSchema.safeParse(payload());
    const found = {};
    if (!check.success) {
      const fields = {};
      for (const issue of check.error.issues) fields[issue.path.join('.')] ??= issue.message;
      Object.assign(found, toScreen(fields));
    }
    form.lines.forEach((l) => {
      if (l.nextDate && l.nextDate < today)
        found[`date-${l.uid}`] = 'The date of the next paper cannot be in the past.';
    });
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
      let res;
      if (form.method === PAYMENT_METHODS.BANK_TRANSFER) {
        const data = new FormData();
        data.append('data', JSON.stringify(check.data));
        data.append('proof', proof);
        res = await api('/cbe/bookings', { method: 'POST', form: data });
      } else {
        res = await api('/cbe/bookings', { method: 'POST', body: check.data });
      }
      setSaved(res.booking);
      setUndo(null);
      printReceipt(res.booking);
      setForm(blank());
      setProof(null);
      setNote('');
      lastLookup.current = '';
      setTimeout(() => focus('regNo'), 0);
    } catch (err) {
      const fields = { ...err.fields };
      if (fields.rates) {
        loadPapers(); // show the new fee at once
        delete fields.rates;
      }
      const screen = toScreen(fields);
      setErrors(screen);
      setFormError(err.message);
      firstError(screen);
    } finally {
      setSaving(false);
    }
  }

  const isEmpty = () => !form.regNo && !form.name && form.lines.every((l) => !l.text && !l.nextDate);

  function clearForm() {
    if (isEmpty() && !proof) return focus('regNo');
    setUndo({ form, proof });
    setForm(blank());
    setProof(null);
    setErrors({});
    setFormError('');
    setNote('');
    lastLookup.current = '';
    setTimeout(() => focus('regNo'), 0);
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
  const returning = note.startsWith('We know');
  const summary = priced.map((p, i) => ({ p, i })).filter(({ p }) => p);

  return (
    <div ref={root} onKeyDown={onKeyDown}>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight">New registration</h1>
        <p className="mt-1 text-muted">Fill in the student and the papers, take the payment, then save.</p>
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
          {saved.student.name} · {saved.paper.name} · {formatPaisa(saved.totalPaisa)}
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
                setProof(undo.proof);
                setUndo(null);
                setTimeout(() => focus('regNo'), 0);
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
          <Card title="Student" step="1">
            <div className="grid gap-4 md:grid-cols-2">
              <Field
                label="ACCA registration number"
                error={errors['student.regNo']}
                hint={
                  note && (
                    <span className={cx('inline-flex items-center gap-1.5', returning && 'font-medium text-green-700')}>
                      {returning && <Icon name="tick" className="h-4 w-4" />}
                      {note}
                    </span>
                  )
                }
              >
                {({ id }) => (
                  <Input
                    id={id}
                    data-field="regNo"
                    error={errors['student.regNo']}
                    autoFocus
                    autoComplete="off"
                    spellCheck={false}
                    value={form.regNo}
                    onChange={(e) => {
                      set('regNo')(e);
                      setNote('');
                    }}
                    onBlur={lookup}
                  />
                )}
              </Field>
              <Field label="Student name" error={errors['student.name']}>
                {({ id }) => (
                  <Input
                    id={id}
                    data-field="name"
                    error={errors['student.name']}
                    autoComplete="off"
                    value={form.name}
                    onChange={set('name')}
                  />
                )}
              </Field>
            </div>
          </Card>

          <Card title="Papers" step="2">
            <div className="space-y-4">
              {form.lines.map((line, index) => {
                const p = priced[index];
                return (
                  <div
                    key={line.uid}
                    className={cx('rounded-xl', form.lines.length > 1 && 'border border-line bg-slate-50/70 p-4')}
                  >
                    {form.lines.length > 1 && (
                      <div className="mb-3 flex items-center justify-between">
                        <span className="text-sm font-semibold text-muted">Paper {index + 1}</span>
                        <Button size="sm" variant="ghost" onClick={() => removeLine(line.uid)} tabIndex={-1}>
                          Remove
                        </Button>
                      </div>
                    )}
                    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_200px]">
                      <Field
                        label="Paper"
                        error={errors[`line-${line.uid}`]}
                        hint={papers?.length === 0 ? 'No papers yet. Please ask your campus admin to add them.' : ''}
                      >
                        {({ id }) => (
                          <Combobox
                            id={id}
                            data-field={`paper-${line.uid}`}
                            error={errors[`line-${line.uid}`]}
                            placeholder={papers ? 'Start typing the code or name…' : 'Loading…'}
                            autoHighlight
                            delay={0}
                            value={line.text}
                            onChange={(v) => setLine(line.uid, { text: v, paperId: null })}
                            search={search}
                            onPick={(o) => {
                              setLine(line.uid, { text: paperLabel(o.paper), paperId: o.paper.id });
                              setTimeout(() => focus(`date-${line.uid}`), 0);
                            }}
                          />
                        )}
                      </Field>
                      <Field label="Date of next paper" optional error={errors[`date-${line.uid}`]}>
                        {({ id }) => (
                          <Input
                            id={id}
                            data-field={`date-${line.uid}`}
                            error={errors[`date-${line.uid}`]}
                            type="date"
                            min={today}
                            value={line.nextDate}
                            onChange={(e) => setLine(line.uid, { nextDate: e.target.value })}
                          />
                        )}
                      </Field>
                    </div>
                    {earlier(line).length > 0 && (
                      <Alert kind="warning" className="mt-3">
                        This reg no already has this paper:{' '}
                        {earlier(line)
                          .map((d) => `${d.number} (${formatDate(d.createdAt)})`)
                          .join(', ')}
                        . You can still save if the student is registering again.
                      </Alert>
                    )}
                    {p && (
                      <div className="mt-3 flex justify-end" aria-live="polite">
                        <span className="inline-flex items-center rounded-lg bg-brand-50 px-3 py-1.5 text-base text-brand-900">
                          <b>{formatPaisa(p.amount)}</b>
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <Button
              variant="soft"
              className="mt-4 w-full border-2 border-dashed border-brand-200"
              onClick={addLine}
              disabled={form.lines.length >= MAX_LINES}
            >
              + Add another paper
            </Button>
          </Card>
        </div>

        <div className="space-y-4 lg:sticky lg:top-6">
          <Card title="Payment" step="3">
            <fieldset>
              <legend className="sr-only">How did the student pay?</legend>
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
                          onChange={(e) => setProof(e.target.files?.[0] ?? null)}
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
              {summary.length > 0 ? (
                <ul className="mb-3 space-y-1 border-b border-line pb-3 text-sm">
                  {summary.map(({ p, i }) => (
                    <li key={form.lines[i].uid} className="flex justify-between gap-3">
                      <span className="min-w-0 truncate text-slate-700">{paperLabel(p.paper)}</span>
                      <span className="whitespace-nowrap tabular-nums">{formatPaisa(p.amount)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mb-3 border-b border-line pb-3 text-sm text-muted">
                  The papers you add will be listed here with their fee.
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
              <Kbd>Alt</Kbd>+<Kbd>A</Kbd> add paper
            </span>
            <span>
              <Kbd>Esc</Kbd> clear
            </span>
          </div>
          <p className="text-center text-sm text-muted">Fee once paid shall not be refunded for any reason.</p>
        </div>
      </div>
    </div>
  );
}
