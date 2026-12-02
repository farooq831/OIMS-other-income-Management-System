// One-screen, keyboard-first order entry. Target: an existing student with 1-2 books in < 30 seconds.
//   Enter = next field · Ctrl+Enter = save and print · Esc = clear (with undo) · Alt+A = add a book
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  MAX_LINES_PER_ORDER,
  PAYMENT_METHODS,
  PROOF_MAX_BYTES,
  ROLES,
  bookName,
  createOrderSchema,
  formatPaisa,
  parsePageRanges,
  parseRupeesToPaisa,
  priceLine,
  roundUpToStep,
} from '@skans/shared';
import Combobox from '../components/Combobox.jsx';
import { Icon } from '../components/Icon.jsx';
import { Alert, Button, Card, Field, Input, Kbd, cx } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { printReceipt } from '../lib/print.jsx';

const uid = () => crypto.randomUUID();
const emptyLine = () => ({
  uid: uid(),
  courseCode: '',
  title: '',
  pageRanges: '',
  bookTotalPages: '',
  sizeOpen: false,
  completeBook: false,
  overrideOn: false,
  overrideAmount: '',
  overrideReason: '',
});
const emptyOrder = () => ({
  key: uid(),
  student: { vuId: '', name: '', phone: '' },
  lines: [emptyLine()],
  payment: { method: PAYMENT_METHODS.CASH, reference: '' },
});
// Picking a known book fills code and title, and its page count if the box is still empty.
const bookPatch = (book, line) => ({
  courseCode: book.courseCode,
  title: book.title,
  ...(book.totalPages && !line.bookTotalPages && { bookTotalPages: String(book.totalPages) }),
});
// "Complete book" ticked: the pages are the whole book, 1 to the number of pages in the book.
// If the book size is not known (any more), the tick is removed.
const withCompleteBook = (line) => {
  if (!line.completeBook) return line;
  const total = Number(line.bookTotalPages);
  return total > 0 ? { ...line, pageRanges: `1-${total}` } : { ...line, completeBook: false };
};
const isEmpty = (o) =>
  !o.student.vuId &&
  !o.student.name &&
  !o.student.phone &&
  o.lines.every((l) => !l.courseCode && !l.title && !l.pageRanges);

const draftKey = (userId) => `skans.orderDraft.${userId}`;
function loadDraft(userId) {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(userId)));
    return d?.key && d.student && Array.isArray(d.lines) && d.lines.length ? d : null;
  } catch {
    return null;
  }
}

// The whole list of books and course codes is kept in the page, so suggestions and the Enter
// lookup are instant and never lose keystrokes typed ahead.
const EMPTY_CATALOG = { books: [], courseCodes: [] };
function searchCatalog(catalog, q, { code } = {}) {
  const upper = q.trim().toUpperCase();
  const lower = q.trim().toLowerCase().replace(/\s+/g, ' ');
  const books = catalog.books
    .filter((b) => (code ? b.courseCode === code : b.courseCode.startsWith(upper) || b.titleKey.includes(lower)))
    .filter((b) => !code || b.titleKey.includes(lower))
    .sort((a, b) => (b.courseCode === upper) - (a.courseCode === upper) || a.courseCode.localeCompare(b.courseCode))
    .slice(0, 8);
  const courseCodes = code ? [] : catalog.courseCodes.filter((c) => c.startsWith(upper)).slice(0, 8);
  return { books, courseCodes };
}

export default function NewOrderPage() {
  const { user } = useAuth();
  const isAdmin = user.role === ROLES.CAMPUS_ADMIN;
  const [restored] = useState(() => loadDraft(user.id));
  const [order, setOrder] = useState(() => restored ?? emptyOrder());
  const [proof, setProof] = useState(null);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(null);
  const [undo, setUndo] = useState(null);
  const [studentNote, setStudentNote] = useState(
    restored && !isEmpty(restored) ? 'We brought back the order you were typing.' : '',
  );
  const [rates, setRates] = useState(null);
  const refs = useRef({});
  const reg = (name) => (el) => {
    if (el) refs.current[name] = el;
    else delete refs.current[name];
  };
  const focus = (name) => setTimeout(() => refs.current[name]?.focus(), 0);

  const [catalog, setCatalog] = useState(EMPTY_CATALOG);
  const loadCatalog = useCallback(() => {
    api('/books/catalog')
      .then((c) =>
        setCatalog({
          books: c.books.map((b) => ({ ...b, titleKey: b.title.toLowerCase() })),
          courseCodes: c.courseCodes,
        }),
      )
      .catch(() => {});
    // Rates are refreshed with the catalog, so a change by the campus admin shows up here soon.
    api('/settings/rates')
      .then(setRates)
      .catch(() => setFormError('Could not load the price per page. Please reload the page.'));
  }, []);

  useEffect(() => {
    loadCatalog();
    const t = setInterval(loadCatalog, 5 * 60_000); // pick up books added at the other counters
    return () => clearInterval(t);
  }, [loadCatalog]);

  // Keep a draft so a reload or a closed tab never loses the order being typed.
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        if (isEmpty(order)) localStorage.removeItem(draftKey(user.id));
        else localStorage.setItem(draftKey(user.id), JSON.stringify(order));
      } catch {
        /* storage full or blocked: nothing else to do */
      }
    }, 300);
    return () => clearTimeout(t);
  }, [order, user.id]);

  // Typing in a box removes its red message straight away, so an old message never sits next to a fixed value.
  const clearErrors = (...names) =>
    setErrors((e) => (names.some((n) => e[n]) ? { ...e, ...Object.fromEntries(names.map((n) => [n, undefined])) } : e));
  const LINE_FIELDS = {
    courseCode: 'code',
    title: 'title',
    pageRanges: 'pages',
    overrideAmount: 'override',
    overrideReason: 'reason',
  };
  const setStudent = (k, v) => {
    clearErrors(k);
    setOrder((o) => ({ ...o, student: { ...o.student, [k]: v } }));
  };
  const setLine = (lineUid, patch) => {
    clearErrors(...Object.keys(patch).map((k) => `${LINE_FIELDS[k]}-${lineUid}`));
    setOrder((o) => ({
      ...o,
      lines: o.lines.map((l) => (l.uid === lineUid ? withCompleteBook({ ...l, ...patch }) : l)),
    }));
  };
  const setPayment = (patch) => {
    clearErrors('reference');
    setOrder((o) => ({ ...o, payment: { ...o.payment, ...patch } }));
  };

  const addLine = useCallback(() => {
    setOrder((o) => {
      if (o.lines.length >= MAX_LINES_PER_ORDER) return o;
      const line = emptyLine();
      focus(`code-${line.uid}`);
      return { ...o, lines: [...o.lines, line] };
    });
  }, []);
  const removeLine = (lineUid) => setOrder((o) => ({ ...o, lines: o.lines.filter((l) => l.uid !== lineUid) }));

  // ---------- live prices ----------
  const priced = useMemo(
    () =>
      order.lines.map((l) => {
        const pages = parsePageRanges(l.pageRanges, { totalPages: Number(l.bookTotalPages) || undefined });
        if (!l.pageRanges.trim() || !pages.ok || !rates) return { pages };
        const override = l.overrideOn && l.overrideAmount ? parseRupeesToPaisa(l.overrideAmount) : null;
        const price = priceLine({
          pageCount: pages.pageCount,
          studentRatePaisa: rates.studentRatePaisa,
          vendorRatePaisa: rates.vendorRatePaisa ?? 1,
          overrideAmountPaisa: override,
        });
        return { pages, price };
      }),
    [order.lines, rates],
  );
  const totalPages = priced.reduce((s, p) => s + (p.pages.ok ? p.pages.pageCount : 0), 0);
  const exactPaisa = priced.reduce((s, p) => s + (p.price ? p.price.amountPaisa : 0), 0);
  // The student pays a whole multiple of Rs 10, so there are no coins to give back.
  const totalPaisa = roundUpToStep(exactPaisa);
  const roundingPaisa = totalPaisa - exactPaisa;

  // ---------- student lookup ----------
  async function lookupStudent({ jump }) {
    const vuId = order.student.vuId.trim().toUpperCase();
    if (!vuId) return focus('vuId');
    if (vuId !== order.student.vuId) setStudent('vuId', vuId);
    try {
      const { student } = await api(`/students/${encodeURIComponent(vuId)}`);
      setOrder((o) => ({ ...o, student: { vuId, name: student.name, phone: student.phone ?? '' } }));
      setStudentNote(`Returning student: ${student.name}`);
      if (jump) focus(`code-${order.lines[0].uid}`);
    } catch (err) {
      setStudentNote(
        err.status === 404
          ? 'New student — please type the name (phone if they have one).'
          : err.status === 400
            ? err.message
            : '',
      );
      if (jump) focus(err.status === 400 ? 'vuId' : 'name');
    }
  }

  // ---------- Enter moves to the next field ----------
  const fieldOrder = () => {
    const names = ['vuId', 'name', 'phone'];
    for (const l of order.lines) {
      names.push(`code-${l.uid}`, `title-${l.uid}`, `pages-${l.uid}`);
      if (l.overrideOn) names.push(`override-${l.uid}`, `reason-${l.uid}`);
    }
    if (order.payment.method === PAYMENT_METHODS.BANK_TRANSFER) names.push('reference');
    names.push('save');
    return names;
  };
  // Enter in "Course code" without picking a suggestion (fast typing or a scanner):
  // one known book for that code fills the title; otherwise go to the title box.
  function resolveCode(lineUid) {
    const line = order.lines.find((l) => l.uid === lineUid);
    const code = line.courseCode.trim().toUpperCase();
    if (!code || line.title.trim()) {
      if (code !== line.courseCode) setLine(lineUid, { courseCode: code });
      return focus(line.title.trim() ? `pages-${lineUid}` : `title-${lineUid}`);
    }
    const exact = catalog.books.filter((b) => b.courseCode === code);
    if (exact.length === 1) {
      setLine(lineUid, bookPatch(exact[0], line));
      focus(`pages-${lineUid}`);
    } else {
      setLine(lineUid, { courseCode: code });
      focus(`title-${lineUid}`);
    }
  }

  function onFormKeyDown(e) {
    if (e.key !== 'Enter' || e.ctrlKey || e.altKey || e.shiftKey) return;
    const name = e.target.dataset.field;
    if (!name || e.target.tagName === 'BUTTON') return;
    e.preventDefault();
    if (name === 'vuId') return lookupStudent({ jump: true });
    if (name.startsWith('code-')) return resolveCode(name.slice(5));
    const names = fieldOrder();
    const next = names[names.indexOf(name) + 1];
    if (next) focus(next);
  }

  // ---------- save ----------
  const buildPayload = () => ({
    idempotencyKey: order.key,
    student: order.student,
    lines: order.lines.map((l) => ({
      courseCode: l.courseCode,
      title: l.title,
      pageRanges: l.pageRanges,
      bookTotalPages: Number(l.bookTotalPages) || null,
      ...(l.overrideOn && l.overrideAmount
        ? { overrideAmountPaisa: parseRupeesToPaisa(l.overrideAmount) ?? -1, overrideReason: l.overrideReason }
        : {}),
    })),
    payment:
      order.payment.method === PAYMENT_METHODS.CASH
        ? { method: PAYMENT_METHODS.CASH }
        : { method: PAYMENT_METHODS.BANK_TRANSFER, reference: order.payment.reference },
    expectedTotalPaisa: totalPaisa || null,
  });

  // Server field names ("lines.0.pageRanges") -> on-screen field names ("pages-<uid>").
  const toScreenErrors = (fields) => {
    const out = {};
    for (const [key, message] of Object.entries(fields ?? {})) {
      const m = /^lines\.(\d+)\.(\w+)/.exec(key);
      if (m) {
        const line = order.lines[Number(m[1])];
        if (!line) continue;
        const kind =
          {
            courseCode: 'code',
            title: 'title',
            pageRanges: 'pages',
            overrideAmountPaisa: 'override',
            overrideReason: 'reason',
            bookTotalPages: 'pages',
          }[m[2]] ?? 'pages';
        out[`${kind}-${line.uid}`] ??= message;
      } else {
        out[
          {
            'student.vuId': 'vuId',
            'student.name': 'name',
            'student.phone': 'phone',
            'payment.reference': 'reference',
            proof: 'proof',
          }[key] ?? key
        ] ??= message;
      }
    }
    return out;
  };
  const focusFirstError = (errs) => {
    const first = [...fieldOrder(), 'proof'].find((n) => errs[n]);
    if (first) focus(first === 'proof' ? 'proofButton' : first);
  };

  async function save() {
    if (saving) return;
    setFormError('');
    const payload = buildPayload();
    const check = createOrderSchema.safeParse(payload);
    const fields = {};
    if (!check.success) for (const i of check.error.issues) fields[i.path.join('.')] ??= i.message;
    priced.forEach((p, i) => {
      if (order.lines[i].pageRanges.trim() && !p.pages.ok) fields[`lines.${i}.pageRanges`] ??= p.pages.error;
      if (p.price && !p.price.ok) fields[`lines.${i}.overrideAmountPaisa`] ??= p.price.error;
    });
    if (payload.payment.method === PAYMENT_METHODS.BANK_TRANSFER && !proof)
      fields.proof = 'Attach a photo or screenshot of the bank transfer.';
    const screenErrors = toScreenErrors(fields);
    setErrors(screenErrors);
    if (Object.keys(screenErrors).length) {
      setFormError('Please fix the boxes marked in red.');
      focusFirstError(screenErrors);
      return;
    }

    setSaving(true);
    try {
      let res;
      if (payload.payment.method === PAYMENT_METHODS.BANK_TRANSFER) {
        const form = new FormData();
        form.append('data', JSON.stringify(check.data));
        form.append('proof', proof);
        res = await api('/orders', { method: 'POST', form });
      } else {
        res = await api('/orders', { method: 'POST', body: check.data });
      }
      setSaved(res.order);
      loadCatalog();
      setUndo(null);
      setStudentNote('');
      setErrors({});
      printReceipt(res.order);
      setOrder(emptyOrder());
      setProof(null);
      focus('vuId');
    } catch (err) {
      const fields = { ...err.fields };
      if (fields.rates) {
        loadCatalog(); // show the new price at once
        delete fields.rates;
      }
      const screen = toScreenErrors(fields);
      setErrors(screen);
      setFormError(err.message);
      focusFirstError(screen);
    } finally {
      setSaving(false);
    }
  }

  function clearForm() {
    if (isEmpty(order) && !proof) return focus('vuId');
    setUndo({ order, proof });
    setOrder(emptyOrder());
    setProof(null);
    setErrors({});
    setFormError('');
    setStudentNote('');
    focus('vuId');
  }

  // Global shortcuts while this screen is open.
  const onShortcut = useEffectEvent((e) => {
    if (e.key === 'Enter' && e.ctrlKey) {
      e.preventDefault();
      save();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      clearForm();
    } else if (e.altKey && (e.key === 'a' || e.key === 'A')) {
      e.preventDefault();
      addLine();
    }
  });
  // Paste a screenshot of a bank transfer straight into the page.
  const onPaste = useEffectEvent((e) => {
    const file = [...(e.clipboardData?.files ?? [])].find((f) => ['image/png', 'image/jpeg'].includes(f.type));
    if (file && order.payment.method === PAYMENT_METHODS.BANK_TRANSFER) {
      e.preventDefault();
      pickProof(file);
    }
  });
  useEffect(() => {
    const key = (e) => onShortcut(e);
    const paste = (e) => onPaste(e);
    window.addEventListener('keydown', key);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('paste', paste);
    };
  }, []);

  function pickProof(file) {
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type))
      return setErrors((e) => ({ ...e, proof: 'Use a JPG or PNG picture.' }));
    if (file.size > PROOF_MAX_BYTES)
      return setErrors((e) => ({ ...e, proof: 'The picture is too big. Please use one under 5 MB.' }));
    setErrors((e) => ({ ...e, proof: undefined }));
    setProof(file);
  }
  const proofUrl = useMemo(() => (proof ? URL.createObjectURL(proof) : null), [proof]);
  useEffect(() => () => proofUrl && URL.revokeObjectURL(proofUrl), [proofUrl]);

  // ---------- book suggestions ----------
  const codeSearch = useCallback(
    async (q) => {
      const { books, courseCodes } = searchCatalog(catalog, q);
      const withBooks = new Set(books.map((b) => b.courseCode));
      return [
        ...books.map((b) => ({ key: `b${b.id}`, label: bookName(b), book: b })),
        ...courseCodes
          .filter((c) => !withBooks.has(c))
          .map((c) => ({ key: `c${c}`, label: c, sub: 'New book for this course (title is optional)', code: c })),
      ];
    },
    [catalog],
  );
  const titleSearch = useCallback(
    (lineUid) => async (q) => {
      const line = order.lines.find((l) => l.uid === lineUid);
      const code = line?.courseCode.trim().toUpperCase() || undefined;
      return searchCatalog(catalog, q, { code }).books.map((b) => ({
        key: `b${b.id}`,
        label: b.title,
        sub: b.courseCode,
        book: b,
      }));
    },
    [catalog, order.lines],
  );

  const field = (name) => ({ 'data-field': name, ref: reg(name), error: errors[name] });

  const returning = studentNote.startsWith('Returning');
  const summaryLines = order.lines.map((l, i) => ({ l, i, p: priced[i] })).filter(({ p }) => p.price);

  return (
    <div onKeyDown={onFormKeyDown}>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight">New order</h1>
        <p className="mt-1 text-muted">Fill in the student and the books, take the payment, then save.</p>
      </div>

      {saved && (
        <Alert
          kind="success"
          className="mb-5 text-lg"
          title={`Saved: ${saved.orderNumber}`}
          action={
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => printReceipt(saved)}>
                Print again
              </Button>
              <Link
                to={`/orders/${saved.id}`}
                className="inline-flex h-9 items-center rounded-xl px-3 text-sm font-semibold text-brand-800 hover:bg-brand-100"
              >
                Open
              </Link>
            </div>
          }
        >
          {saved.student.name} · {saved.totalPages} pages · {formatPaisa(saved.totalPaisa)}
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
                setOrder(undo.order);
                setProof(undo.proof);
                setUndo(null);
                focus('vuId');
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
            <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)]">
              <Field
                label="VU ID"
                error={errors.vuId}
                hint={
                  studentNote && (
                    <span className={cx('inline-flex items-center gap-1.5', returning && 'font-medium text-green-700')}>
                      {returning && <Icon name="tick" className="h-4 w-4" />}
                      {studentNote}
                    </span>
                  )
                }
              >
                {({ id }) => (
                  <Input
                    id={id}
                    {...field('vuId')}
                    autoFocus
                    placeholder="BC123456789"
                    autoComplete="off"
                    spellCheck={false}
                    className="uppercase"
                    value={order.student.vuId}
                    onChange={(e) => {
                      setStudent('vuId', e.target.value);
                      setStudentNote('');
                    }}
                    onBlur={() => order.student.vuId && !order.student.name && lookupStudent({ jump: false })}
                  />
                )}
              </Field>
              <Field label="Student name" error={errors.name}>
                {({ id }) => (
                  <Input
                    id={id}
                    {...field('name')}
                    autoComplete="off"
                    value={order.student.name}
                    onChange={(e) => setStudent('name', e.target.value)}
                  />
                )}
              </Field>
              <Field label="Phone" optional error={errors.phone}>
                {({ id }) => (
                  <Input
                    id={id}
                    {...field('phone')}
                    inputMode="tel"
                    autoComplete="off"
                    placeholder="03001234567"
                    value={order.student.phone}
                    onChange={(e) => setStudent('phone', e.target.value)}
                  />
                )}
              </Field>
            </div>
          </Card>

          <Card title="Books and pages" step="2">
            <div className="space-y-4">
              {order.lines.map((line, index) => {
                const p = priced[index];
                const sizeShown = line.sizeOpen || Boolean(line.bookTotalPages);
                return (
                  <div
                    key={line.uid}
                    className={cx(
                      '@container rounded-xl',
                      order.lines.length > 1 && 'border border-line bg-slate-50/70 p-4',
                    )}
                  >
                    {order.lines.length > 1 && (
                      <div className="mb-3 flex items-center justify-between">
                        <span className="text-sm font-semibold text-muted">Book {index + 1}</span>
                        <Button size="sm" variant="ghost" onClick={() => removeLine(line.uid)}>
                          Remove
                        </Button>
                      </div>
                    )}
                    {/* Sized by the book box itself, so a second book (with its border and padding) keeps the same layout. */}
                    <div className="grid grid-cols-2 gap-4 @xl:grid-cols-[8rem_minmax(0,1fr)_10rem]">
                      <Field label="Course code" error={errors[`code-${line.uid}`]}>
                        {({ id }) => (
                          <Combobox
                            id={id}
                            {...field(`code-${line.uid}`)}
                            className="uppercase"
                            placeholder="CS101"
                            autoHighlight
                            value={line.courseCode}
                            onChange={(v) => setLine(line.uid, { courseCode: v })}
                            search={codeSearch}
                            delay={0}
                            onPick={(o) => {
                              if (o.book) {
                                setLine(line.uid, bookPatch(o.book, line));
                                focus(`pages-${line.uid}`);
                              } else {
                                setLine(line.uid, { courseCode: o.code });
                                focus(`title-${line.uid}`);
                              }
                            }}
                          />
                        )}
                      </Field>
                      <Field label="Book title" error={errors[`title-${line.uid}`]}>
                        {({ id }) => (
                          <Combobox
                            id={id}
                            {...field(`title-${line.uid}`)}
                            placeholder="optional"
                            minChars={2}
                            value={line.title}
                            onChange={(v) => setLine(line.uid, { title: v })}
                            search={titleSearch(line.uid)}
                            delay={0}
                            onPick={(o) => {
                              setLine(line.uid, bookPatch(o.book, line));
                              focus(`pages-${line.uid}`);
                            }}
                          />
                        )}
                      </Field>
                      <Field label="Pages" error={errors[`pages-${line.uid}`]} className="col-span-2 @xl:col-span-1">
                        {({ id }) => (
                          <Input
                            id={id}
                            {...field(`pages-${line.uid}`)}
                            placeholder="1-10, 25-30"
                            autoComplete="off"
                            value={line.pageRanges}
                            readOnly={Boolean(line.completeBook)}
                            onChange={(e) => setLine(line.uid, { pageRanges: e.target.value })}
                          />
                        )}
                      </Field>
                    </div>

                    <label
                      className={cx(
                        'mt-3 inline-flex items-center gap-3 rounded-lg px-1 py-1 text-base',
                        Number(line.bookTotalPages) > 0 ? 'cursor-pointer' : 'cursor-not-allowed text-muted',
                      )}
                    >
                      <input
                        type="checkbox"
                        className="h-5 w-5 accent-brand-700"
                        tabIndex={-1}
                        disabled={!(Number(line.bookTotalPages) > 0)}
                        checked={Boolean(line.completeBook)}
                        onChange={(e) =>
                          setLine(line.uid, {
                            completeBook: e.target.checked,
                            ...(!e.target.checked && { pageRanges: '' }),
                          })
                        }
                      />
                      <span>
                        <b>Complete book</b>
                        {Number(line.bookTotalPages) > 0
                          ? ` (all ${line.bookTotalPages} pages)`
                          : ' — add the book size first (use “Add book size”)'}
                      </span>
                    </label>

                    {sizeShown && (
                      <Field
                        label="Pages in book"
                        optional
                        className="mt-3 max-w-xs"
                        hint="We warn you if a page is after the end of the book."
                      >
                        {({ id }) => (
                          <Input
                            id={id}
                            inputMode="numeric"
                            placeholder="e.g. 320"
                            value={line.bookTotalPages}
                            onChange={(e) =>
                              setLine(line.uid, { bookTotalPages: e.target.value.replace(/\D/g, '').slice(0, 6) })
                            }
                            tabIndex={-1}
                          />
                        )}
                      </Field>
                    )}

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2" aria-live="polite">
                      <span
                        className={cx(
                          'inline-flex items-center rounded-lg px-3 py-1.5 text-base',
                          !line.pageRanges.trim()
                            ? 'text-muted'
                            : p.pages.ok
                              ? 'bg-brand-50 text-brand-900'
                              : 'bg-red-50 font-medium text-red-700',
                        )}
                      >
                        {!line.pageRanges.trim() ? (
                          'Type the pages to see the price.'
                        ) : p.pages.ok ? (
                          <>
                            <b>{p.pages.pageCount}</b>&nbsp;pages
                            {p.pages.normalized !== line.pageRanges.trim() && <>&nbsp;({p.pages.normalized})</>}
                            {p.price && (
                              <>
                                &nbsp;·&nbsp;<b>{formatPaisa(p.price.amountPaisa)}</b>
                                {p.price.overridden && <>&nbsp;(special price)</>}
                              </>
                            )}
                          </>
                        ) : (
                          p.pages.error
                        )}
                      </span>
                      <div className="flex gap-1">
                        {!sizeShown && (
                          <Button
                            size="sm"
                            variant="ghost"
                            tabIndex={-1}
                            onClick={() => setLine(line.uid, { sizeOpen: true })}
                          >
                            Add book size
                          </Button>
                        )}
                        {isAdmin && (
                          <Button
                            size="sm"
                            variant="ghost"
                            tabIndex={-1}
                            onClick={() => {
                              setLine(line.uid, {
                                overrideOn: !line.overrideOn,
                                overrideAmount: '',
                                overrideReason: '',
                              });
                              if (!line.overrideOn) focus(`override-${line.uid}`);
                            }}
                          >
                            {line.overrideOn ? 'Use normal price' : 'Change price'}
                          </Button>
                        )}
                      </div>
                    </div>
                    {isAdmin && line.overrideOn && (
                      <div className="mt-3 grid gap-4 rounded-xl border border-amber-200 bg-amber-50 p-4 md:grid-cols-[180px_minmax(0,1fr)]">
                        <Field
                          label="New price (Rs)"
                          error={errors[`override-${line.uid}`]}
                          hint={
                            p.price && rates?.vendorRatePaisa
                              ? `Lowest allowed: ${formatPaisa(p.price.vendorCostPaisa)}`
                              : ''
                          }
                        >
                          {({ id }) => (
                            <Input
                              id={id}
                              {...field(`override-${line.uid}`)}
                              inputMode="decimal"
                              value={line.overrideAmount}
                              onChange={(e) => setLine(line.uid, { overrideAmount: e.target.value })}
                            />
                          )}
                        </Field>
                        <Field label="Reason (required)" error={errors[`reason-${line.uid}`]}>
                          {({ id }) => (
                            <Input
                              id={id}
                              {...field(`reason-${line.uid}`)}
                              value={line.overrideReason}
                              onChange={(e) => setLine(line.uid, { overrideReason: e.target.value })}
                            />
                          )}
                        </Field>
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
              disabled={order.lines.length >= MAX_LINES_PER_ORDER}
            >
              + Add another book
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
                      order.payment.method === value
                        ? 'border-brand-700 bg-brand-700 text-white shadow-sm'
                        : 'border-edge bg-white text-ink hover:border-slate-400',
                    )}
                  >
                    <input
                      type="radio"
                      name="method"
                      value={value}
                      className="sr-only"
                      checked={order.payment.method === value}
                      onChange={() => setPayment({ method: value })}
                    />
                    <Icon name={icon} className="h-5 w-5" />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>

            {order.payment.method === PAYMENT_METHODS.BANK_TRANSFER && (
              <div className="mt-4 space-y-4">
                <Field label="Bank reference number" optional error={errors.reference}>
                  {({ id }) => (
                    <Input
                      id={id}
                      {...field('reference')}
                      autoComplete="off"
                      spellCheck={false}
                      value={order.payment.reference}
                      onChange={(e) => setPayment({ reference: e.target.value })}
                    />
                  )}
                </Field>
                <Field
                  label="Picture of the transfer"
                  error={errors.proof}
                  hint={proof ? '' : 'Choose a JPG/PNG, or paste a screenshot with Ctrl+V.'}
                >
                  {() => (
                    <div className="flex items-center gap-3">
                      <label className="inline-flex h-11 cursor-pointer items-center rounded-xl border border-edge bg-white px-4 font-semibold shadow-sm hover:border-slate-400 has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-brand-100">
                        <Icon name="upload" className="mr-2 h-5 w-5 text-brand-800" />
                        {proof ? 'Change picture' : 'Choose picture'}
                        <input
                          ref={reg('proofButton')}
                          type="file"
                          accept="image/jpeg,image/png"
                          className="sr-only"
                          onChange={(e) => pickProof(e.target.files?.[0])}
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
              {summaryLines.length > 0 ? (
                <ul className="mb-3 space-y-1 border-b border-line pb-3 text-sm">
                  {summaryLines.map(({ l, i, p }) => (
                    <li key={l.uid} className="flex justify-between gap-3">
                      <span className="min-w-0 truncate text-slate-700">
                        {l.courseCode
                          ? bookName({ courseCode: l.courseCode.toUpperCase(), title: l.title })
                          : `Book ${i + 1}`}
                        <span className="text-muted"> · {p.pages.pageCount} pages</span>
                      </span>
                      <span className="whitespace-nowrap tabular-nums">{formatPaisa(p.price.amountPaisa)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mb-3 border-b border-line pb-3 text-sm text-muted">
                  The books you add will be listed here with their price.
                </p>
              )}
              <dl className="space-y-1">
                <div className="flex justify-between">
                  <dt className="text-muted">Total pages</dt>
                  <dd className="font-semibold tabular-nums">{totalPages}</dd>
                </div>
                {roundingPaisa > 0 && (
                  <>
                    <div className="flex justify-between">
                      <dt className="text-muted">Pages price</dt>
                      <dd className="tabular-nums">{formatPaisa(exactPaisa)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted">Round off (whole Rs 10)</dt>
                      <dd className="tabular-nums">+ {formatPaisa(roundingPaisa)}</dd>
                    </div>
                  </>
                )}
                <div className="flex items-baseline justify-between">
                  <dt className="text-lg font-medium">Total to pay</dt>
                  <dd className="text-3xl font-bold tabular-nums text-brand-800" data-testid="order-total">
                    {formatPaisa(totalPaisa)}
                  </dd>
                </div>
              </dl>
              {rates && (
                <p className="mt-1 text-right text-sm text-muted">{formatPaisa(rates.studentRatePaisa)} per page</p>
              )}
            </div>

            <div className="mt-5 space-y-2">
              <Button ref={reg('save')} data-field="save" size="xl" className="w-full" loading={saving} onClick={save}>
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
              <Kbd>Alt</Kbd>+<Kbd>A</Kbd> add book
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
