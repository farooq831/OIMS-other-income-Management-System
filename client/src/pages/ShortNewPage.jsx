// One-screen short-course booking, laid out like the Book Sales order: student, courses, payment.
// Enter = next box · Ctrl+Enter = save and print · Alt+A = add a course · Esc = clear.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PAYMENT_METHODS, createShortBookingSchema, formatPaisa } from '@skans/shared';
import Combobox from '../components/Combobox.jsx';
import { Icon } from '../components/Icon.jsx';
import { Alert, Button, Card, Field, Input, Kbd, Textarea, cx } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { printReceipt } from '../lib/print.jsx';

const MAX_LINES = 5; // more would not fit on the receipt sheet
const uid = () => crypto.randomUUID();
const blankLine = () => ({ uid: uid(), text: '', courseId: null, applyDiscount: false });
const blank = () => ({
  key: uid(),
  name: '',
  fatherName: '',
  dob: '',
  mobile: '',
  address: '',
  lines: [blankLine()],
  method: PAYMENT_METHODS.CASH,
  reference: '',
});
const DRAFT = (userId) => `oims.shortDraft.${userId}`;

function loadDraft(userId) {
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT(userId)) ?? 'null');
    if (saved && Array.isArray(saved.lines) && saved.lines.length) return { ...blank(), ...saved };
  } catch {
    /* no draft */
  }
  return blank();
}

export default function ShortNewPage() {
  const { user } = useAuth();
  const [form, setForm] = useState(() => loadDraft(user.id));
  const [courses, setCourses] = useState(null);
  const [proof, setProof] = useState(null);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saved, setSaved] = useState(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');
  const [undo, setUndo] = useState(null);
  const root = useRef(null);
  const lastLookup = useRef('');

  // A reload never loses the typing.
  useEffect(() => {
    try {
      localStorage.setItem(DRAFT(user.id), JSON.stringify(form));
    } catch {
      /* private window */
    }
  }, [form, user.id]);

  const loadCourses = useCallback(() => {
    api('/short/courses')
      .then((r) => setCourses(r.items))
      .catch((e) => setFormError(e.message));
  }, []);
  useEffect(loadCourses, [loadCourses]);

  const focus = useCallback((name) => {
    const el = root.current?.querySelector(`[data-field="${name}"]`);
    el?.focus();
    return Boolean(el);
  }, []);
  useEffect(() => {
    focus('name');
  }, [focus]);

  const courseOf = (line) => courses?.find((c) => c.id === line.courseId);
  const priced = useMemo(
    () =>
      form.lines.map((l) => {
        const course = courses?.find((c) => c.id === l.courseId);
        if (!course) return null;
        const discount = l.applyDiscount && course.discountPaisa ? course.discountPaisa : 0;
        return { course, price: course.pricePaisa, discount, amount: course.pricePaisa - discount };
      }),
    [form.lines, courses],
  );
  const totalPaisa = priced.reduce((t, p) => t + (p?.amount ?? 0), 0);
  const discountPaisa = priced.reduce((t, p) => t + (p?.discount ?? 0), 0);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setLine = (lineUid, patch) =>
    setForm((f) => ({ ...f, lines: f.lines.map((l) => (l.uid === lineUid ? { ...l, ...patch } : l)) }));
  const addLine = useCallback(() => {
    const line = blankLine();
    setForm((f) => (f.lines.length >= MAX_LINES ? f : { ...f, lines: [...f.lines, line] }));
    setTimeout(() => focus(`course-${line.uid}`), 0);
  }, [focus]);
  const removeLine = (lineUid) =>
    setForm((f) => ({ ...f, lines: f.lines.length > 1 ? f.lines.filter((l) => l.uid !== lineUid) : f.lines }));

  // Type to search: the course name, best matches first, courses already on the receipt left out.
  const search = useCallback(
    async (q) => {
      const t = q.trim().toLowerCase();
      const taken = new Set(form.lines.map((l) => l.courseId));
      return (courses ?? [])
        .filter((c) => !taken.has(c.id) && c.name.toLowerCase().includes(t))
        .sort(
          (a, b) =>
            Number(!a.name.toLowerCase().startsWith(t)) - Number(!b.name.toLowerCase().startsWith(t)) ||
            a.name.localeCompare(b.name),
        )
        .slice(0, 8)
        .map((c) => ({
          key: `c${c.id}`,
          label: c.name,
          sub: `${formatPaisa(c.pricePaisa)}${c.discountPaisa ? ` · approved discount ${formatPaisa(c.discountPaisa)}` : ''}`,
          course: c,
        }));
    },
    [courses, form.lines],
  );

  // A returning student is found by mobile number: the other details fill in.
  async function lookup() {
    const mobile = form.mobile.replace(/[\s()-]/g, '');
    if (!/^\+?\d{7,15}$/.test(mobile) || lastLookup.current === mobile) return;
    lastLookup.current = mobile;
    try {
      const { student } = await api(`/short/students/lookup?mobile=${encodeURIComponent(mobile)}`);
      if (!student) return setNote('');
      setForm((f) => ({
        ...f,
        name: f.name || student.name,
        fatherName: f.fatherName || student.fatherName,
        dob: f.dob || student.dob,
        address: f.address || student.address,
      }));
      setNote('We know this student. Please check the details.');
    } catch {
      /* the lookup is only a convenience */
    }
  }

  const payload = () => ({
    idempotencyKey: form.key,
    student: {
      name: form.name,
      fatherName: form.fatherName,
      dob: form.dob,
      mobile: form.mobile,
      address: form.address,
    },
    // A course that is no longer on the list (switched off, or from an old draft) counts as not chosen.
    lines: form.lines.map((l) => ({
      courseId: courses?.some((c) => c.id === l.courseId) ? l.courseId : undefined,
      applyDiscount: l.applyDiscount,
    })),
    payment:
      form.method === PAYMENT_METHODS.CASH
        ? { method: PAYMENT_METHODS.CASH }
        : { method: PAYMENT_METHODS.BANK_TRANSFER, reference: form.reference },
    expectedTotalPaisa: totalPaisa || undefined,
  });

  // Server and form errors use paths like "lines.1.courseId"; the screen keys them by box.
  const toScreen = (fields) => {
    const out = {};
    for (const [path, message] of Object.entries(fields)) {
      const m = /^lines\.(\d+)\./.exec(path);
      if (m && form.lines[Number(m[1])]) out[`line-${form.lines[Number(m[1])].uid}`] ??= message;
      else out[path.split('.').slice(0, 2).join('.')] ??= message;
    }
    return out;
  };

  const firstError = (screen) => {
    const order = [
      'student.name',
      'student.fatherName',
      'student.dob',
      'student.mobile',
      'student.address',
      ...form.lines.map((l) => `line-${l.uid}`),
      'payment.reference',
      'proof',
    ];
    const key = order.find((k) => screen[k]);
    if (!key) return;
    const map = {
      'student.name': 'name',
      'student.fatherName': 'father',
      'student.dob': 'dob',
      'student.mobile': 'mobile',
      'student.address': 'address',
      'payment.reference': 'reference',
      proof: 'proofButton',
    };
    focus(map[key] ?? `course-${key.slice(5)}`);
  };

  async function save() {
    if (saving) return;
    setFormError('');
    setSaved(null);
    const check = createShortBookingSchema.safeParse(payload());
    const found = {};
    if (!check.success) {
      const fields = {};
      for (const issue of check.error.issues) fields[issue.path.join('.')] ??= issue.message;
      Object.assign(found, toScreen(fields));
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
      let res;
      if (form.method === PAYMENT_METHODS.BANK_TRANSFER) {
        const data = new FormData();
        data.append('data', JSON.stringify(check.data));
        data.append('proof', proof);
        res = await api('/short/bookings', { method: 'POST', form: data });
      } else {
        res = await api('/short/bookings', { method: 'POST', body: check.data });
      }
      setSaved(res.booking);
      setUndo(null);
      printReceipt(res.booking);
      setForm(blank());
      setProof(null);
      setNote('');
      lastLookup.current = '';
      setTimeout(() => focus('name'), 0);
    } catch (err) {
      const fields = { ...err.fields };
      if (fields.rates) {
        loadCourses(); // show the new price at once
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

  const isEmpty = () =>
    !form.name && !form.fatherName && !form.dob && !form.mobile && !form.address && form.lines.every((l) => !l.text);

  function clearForm() {
    if (isEmpty() && !proof) return focus('name');
    setUndo({ form, proof });
    setForm(blank());
    setProof(null);
    setErrors({});
    setFormError('');
    setNote('');
    lastLookup.current = '';
    setTimeout(() => focus('name'), 0);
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
        <h1 className="text-2xl font-bold tracking-tight">New booking</h1>
        <p className="mt-1 text-muted">Fill in the student and the courses, take the payment, then save.</p>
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
          {saved.student.name} · {saved.course.name} · {formatPaisa(saved.totalPaisa)}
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
                setTimeout(() => focus('name'), 0);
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
              <Field label="Student name" error={errors['student.name']}>
                {({ id }) => (
                  <Input
                    id={id}
                    data-field="name"
                    error={errors['student.name']}
                    autoFocus
                    autoComplete="off"
                    value={form.name}
                    onChange={set('name')}
                  />
                )}
              </Field>
              <Field label="Father name" error={errors['student.fatherName']}>
                {({ id }) => (
                  <Input
                    id={id}
                    data-field="father"
                    error={errors['student.fatherName']}
                    autoComplete="off"
                    value={form.fatherName}
                    onChange={set('fatherName')}
                  />
                )}
              </Field>
              <Field label="Date of birth" error={errors['student.dob']}>
                {({ id }) => (
                  <Input
                    id={id}
                    data-field="dob"
                    error={errors['student.dob']}
                    type="date"
                    value={form.dob}
                    onChange={set('dob')}
                  />
                )}
              </Field>
              <Field
                label="Mobile number"
                error={errors['student.mobile']}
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
                    data-field="mobile"
                    error={errors['student.mobile']}
                    inputMode="tel"
                    autoComplete="off"
                    placeholder="03001234567"
                    value={form.mobile}
                    onChange={(e) => {
                      set('mobile')(e);
                      setNote('');
                    }}
                    onBlur={lookup}
                  />
                )}
              </Field>
              <Field label="Address" className="md:col-span-2" error={errors['student.address']}>
                {({ id }) => (
                  <Textarea
                    id={id}
                    data-field="address"
                    error={errors['student.address']}
                    rows={2}
                    value={form.address}
                    onChange={set('address')}
                  />
                )}
              </Field>
            </div>
          </Card>

          <Card title="Courses" step="2">
            <div className="space-y-4">
              {form.lines.map((line, index) => {
                const course = courseOf(line);
                const p = priced[index];
                return (
                  <div
                    key={line.uid}
                    className={cx('rounded-xl', form.lines.length > 1 && 'border border-line bg-slate-50/70 p-4')}
                  >
                    {form.lines.length > 1 && (
                      <div className="mb-3 flex items-center justify-between">
                        <span className="text-sm font-semibold text-muted">Course {index + 1}</span>
                        <Button size="sm" variant="ghost" onClick={() => removeLine(line.uid)} tabIndex={-1}>
                          Remove
                        </Button>
                      </div>
                    )}
                    <Field
                      label="Short course"
                      error={errors[`line-${line.uid}`]}
                      hint={courses?.length === 0 ? 'No courses yet. Please ask your campus admin to add them.' : ''}
                    >
                      {({ id }) => (
                        <Combobox
                          id={id}
                          data-field={`course-${line.uid}`}
                          error={errors[`line-${line.uid}`]}
                          placeholder={courses ? 'Start typing the course name…' : 'Loading…'}
                          autoHighlight
                          delay={0}
                          value={line.text}
                          onChange={(v) => setLine(line.uid, { text: v, courseId: null, applyDiscount: false })}
                          search={search}
                          onPick={(o) => {
                            setLine(line.uid, { text: o.course.name, courseId: o.course.id, applyDiscount: false });
                            setTimeout(() => {
                              const all = [...(root.current?.querySelectorAll('[data-field]') ?? [])];
                              const here = all.findIndex((el) => el.dataset.field === `course-${line.uid}`);
                              all[here + 1]?.focus();
                            }, 0);
                          }}
                        />
                      )}
                    </Field>
                    {course && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-3" aria-live="polite">
                        {course.discountPaisa ? (
                          <label className="inline-flex cursor-pointer items-center gap-3 rounded-lg bg-brand-50 px-3 py-2 text-base">
                            <input
                              type="checkbox"
                              className="h-5 w-5 accent-brand-700"
                              checked={line.applyDiscount}
                              onChange={(e) => setLine(line.uid, { applyDiscount: e.target.checked })}
                            />
                            <span>
                              Give the approved discount of <b>{formatPaisa(course.discountPaisa)}</b>
                            </span>
                          </label>
                        ) : (
                          <span className="text-muted">No discount on this course.</span>
                        )}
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
              + Add another course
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
                      <span className="min-w-0 truncate text-slate-700">
                        {p.course.name}
                        {p.discount > 0 && <span className="text-muted"> · discount −{formatPaisa(p.discount)}</span>}
                      </span>
                      <span className="whitespace-nowrap tabular-nums">{formatPaisa(p.amount)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mb-3 border-b border-line pb-3 text-sm text-muted">
                  The courses you add will be listed here with their price.
                </p>
              )}
              <dl className="space-y-1">
                {discountPaisa > 0 && (
                  <div className="flex justify-between">
                    <dt className="text-muted">Discount given</dt>
                    <dd className="tabular-nums">− {formatPaisa(discountPaisa)}</dd>
                  </div>
                )}
                <div className="flex items-baseline justify-between">
                  <dt className="text-lg font-medium">Total to pay</dt>
                  <dd className="text-3xl font-bold tabular-nums text-brand-800" data-testid="booking-total">
                    {formatPaisa(totalPaisa)}
                  </dd>
                </div>
              </dl>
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
              <Kbd>Alt</Kbd>+<Kbd>A</Kbd> add course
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
