import { useCallback, useEffect, useRef, useState } from 'react';
import { bookName, formatPaisa, multiplyPaisa, roundUpToStep } from '@skans/shared';
import Combobox from '../components/Combobox.jsx';
import { Icon } from '../components/Icon.jsx';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  Pagination,
  SearchInput,
  Table,
} from '../components/ui.jsx';
import { api } from '../lib/api.js';

const ordersText = (n) => `${n} order${Number(n) === 1 ? '' : 's'}`;
const blankForm = { courseCode: '', title: '', totalPages: '' };

// One form for both "Add book" and "Edit book".
function BookFormModal({ open, book, onClose, onDone, onOpenExisting }) {
  const editing = Boolean(book);
  const [form, setForm] = useState(
    book
      ? { courseCode: book.courseCode, title: book.title, totalPages: book.totalPages ? String(book.totalPages) : '' }
      : blankForm,
  );
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [justAdded, setJustAdded] = useState('');
  const [busy, setBusy] = useState(false);
  const codeRef = useRef(null);
  const titleRef = useRef(null);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const ready = Boolean(form.courseCode.trim()) && Number(form.totalPages) > 0;

  // Suggestions while typing the course code: known codes first, then books that are already in the list.
  const search = useCallback(
    async (q) => {
      const { books, courseCodes } = await api(`/books/search?q=${encodeURIComponent(q)}`);
      return [
        ...books.map((b) => ({
          key: `b${b.id}`,
          label: bookName(b),
          sub: editing ? 'Already in the list' : 'Already in the list — click to edit it',
          book: b,
        })),
        ...courseCodes
          .filter((c) => !books.some((b) => b.courseCode === c))
          .map((c) => ({ key: `c${c}`, label: c, sub: 'Course code', code: c })),
      ];
    },
    [editing],
  );

  async function save(another) {
    setBusy(true);
    setError('');
    setErrors({});
    try {
      await api(editing ? `/books/${book.id}` : '/books', {
        method: editing ? 'PUT' : 'POST',
        body: {
          courseCode: form.courseCode,
          title: form.title,
          totalPages: Number(form.totalPages),
        },
      });
      const name = bookName({ courseCode: form.courseCode.trim().toUpperCase(), title: form.title.trim() });
      if (editing) return onDone(`Saved. New orders now use “${name}”.`);
      if (another) {
        setForm(blankForm);
        setJustAdded(name);
        codeRef.current?.focus();
        return;
      }
      onDone(`Added “${name}”. Staff can now choose it when taking an order.`);
    } catch (err) {
      setErrors(err.fields ?? {});
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? 'Edit book' : 'Add a book'}
      subtitle={editing ? undefined : 'The course code and the pages in the book are needed. The title is optional.'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {!editing && (
            <Button variant="soft" onClick={() => save(true)} loading={busy} disabled={!ready}>
              Save and add another
            </Button>
          )}
          <Button onClick={() => save(false)} loading={busy} disabled={!ready}>
            {editing ? 'Save changes' : 'Add book'}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) save(false);
        }}
        className="space-y-5"
        noValidate
      >
        {justAdded && (
          <Alert kind="success">
            Added <b>{justAdded}</b>. Add the next one.
          </Alert>
        )}
        {error && <Alert kind="error">{error}</Alert>}
        <Field label="Course code" error={errors.courseCode} hint="Start typing, for example CS101.">
          {({ id, error: e }) => (
            <Combobox
              id={id}
              ref={codeRef}
              autoFocus
              error={e}
              className="uppercase"
              placeholder="CS101"
              value={form.courseCode}
              onChange={(v) => {
                set('courseCode')(v);
                setJustAdded('');
              }}
              search={search}
              delay={80}
              onPick={(o) => {
                if (o.book && !editing) return onOpenExisting(o.book);
                set('courseCode')(o.book ? o.book.courseCode : o.code);
                titleRef.current?.focus();
              }}
            />
          )}
        </Field>
        <Field label="Book title" optional error={errors.title}>
          {({ id, error: e }) => (
            <Input
              id={id}
              ref={titleRef}
              error={e}
              placeholder="Introduction to Computing"
              value={form.title}
              onChange={(ev) => set('title')(ev.target.value)}
            />
          )}
        </Field>
        <Field
          label="Pages in book"
          hint="Needed. The receipt shows the full book price, and staff are warned if they type a page after the end of the book."
          error={errors.totalPages}
        >
          {({ id, error: e }) => (
            <Input
              id={id}
              error={e}
              inputMode="numeric"
              className="max-w-40"
              placeholder="e.g. 320"
              value={form.totalPages}
              onChange={(ev) => set('totalPages')(ev.target.value.replace(/\D/g, '').slice(0, 6))}
            />
          )}
        </Field>
        {editing && (
          <p className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-muted">
            Orders already taken keep the code and title printed on their receipts.
          </p>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function DeleteModal({ book, onClose, onDone }) {
  const used = Number(book?.used ?? 0);
  const [q, setQ] = useState(book?.courseCode ?? '');
  const [results, setResults] = useState([]);
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!book || used === 0) return;
    const t = setTimeout(() => {
      api(`/books?q=${encodeURIComponent(q)}&pageSize=20`)
        .then((r) => setResults(r.items.filter((b) => b.id !== book.id)))
        .catch((e) => setError(e.message));
    }, 150);
    return () => clearTimeout(t);
  }, [q, book, used]);

  async function remove() {
    setBusy(true);
    setError('');
    try {
      const r = await api(`/books/${book.id}`, {
        method: 'DELETE',
        body: used ? { moveToBookId: target.id } : {},
      });
      onDone(
        r.moved
          ? `Deleted “${bookName(book)}”. Its ${ordersText(r.moved)} now show “${bookName(target)}”.`
          : `Deleted “${bookName(book)}”.`,
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={Boolean(book)}
      onClose={onClose}
      wide={used > 0}
      title="Delete book"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" onClick={remove} disabled={used > 0 && !target} loading={busy}>
            {used > 0 ? 'Delete and move orders' : 'Delete book'}
          </Button>
        </>
      }
    >
      {book && (
        <div className="space-y-4">
          {error && <Alert kind="error">{error}</Alert>}
          {used === 0 ? (
            <p>
              Delete <b>{bookName(book)}</b>? It is not on any order.
            </p>
          ) : (
            <>
              <p>
                <b>{bookName(book)}</b> is on {ordersText(used)}. Orders cannot lose their book, so choose the{' '}
                <b>correct book</b> to move them to. Old receipts are not changed.
              </p>
              <SearchInput
                autoFocus
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search the correct book"
                aria-label="Search the correct book"
              />
              <ul className="max-h-72 divide-y divide-line overflow-auto rounded-xl border border-line">
                {results.length === 0 && <li className="p-3 text-muted">No other books found. Try another search.</li>}
                {results.map((b) => (
                  <li key={b.id}>
                    <label className="flex cursor-pointer items-center gap-3 p-3 hover:bg-brand-50">
                      <input
                        type="radio"
                        name="target"
                        className="h-5 w-5 accent-brand-700"
                        checked={target?.id === b.id}
                        onChange={() => setTarget(b)}
                      />
                      <span>
                        <b>{b.courseCode}</b>
                        {b.title && ` — ${b.title}`} <span className="text-sm text-muted">({ordersText(b.used)})</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

export default function BooksPage() {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState(null); // { book } to edit, {} to add
  const [deleting, setDeleting] = useState(null);
  const [reload, setReload] = useState(0);
  const [rates, setRates] = useState(null);
  const [missingOnly, setMissingOnly] = useState(false);

  useEffect(() => {
    api('/settings/rates')
      .then(setRates)
      .catch(() => {});
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      api(`/books?q=${encodeURIComponent(q)}&page=${page}&pageSize=25${missingOnly ? '&missingPages=1' : ''}`)
        .then(setData)
        .catch((e) => setError(e.message));
    }, 150);
    return () => clearTimeout(t);
  }, [q, page, reload, missingOnly]);

  const done = (msg) => {
    setForm(null);
    setDeleting(null);
    setNotice(msg);
    setReload((n) => n + 1);
  };

  const columns = [
    {
      key: 'code',
      label: 'Course code',
      className: 'whitespace-nowrap',
      render: (b) => (
        <span className="rounded-md bg-brand-50 px-2.5 py-1 font-semibold text-brand-800">{b.courseCode}</span>
      ),
    },
    {
      key: 'title',
      label: 'Title',
      render: (b) => b.title || <span className="text-muted">No title</span>,
    },
    {
      key: 'pages',
      label: 'Pages',
      align: 'right',
      render: (b) => b.totalPages ?? <Badge tone="amber">Pages missing</Badge>,
    },
    {
      key: 'price',
      label: 'Complete book price',
      align: 'right',
      className: 'whitespace-nowrap',
      // What the student pays for all pages: pages x price per page, rounded up to a whole Rs 10.
      render: (b) =>
        b.totalPages && rates ? (
          <b>{formatPaisa(roundUpToStep(multiplyPaisa(b.totalPages, rates.studentRatePaisa)))}</b>
        ) : (
          <span className="text-slate-300">—</span>
        ),
    },
    {
      key: 'actions',
      label: <span className="sr-only">Actions</span>,
      align: 'right',
      className: 'whitespace-nowrap',
      render: (b) => (
        <div className="flex justify-end gap-1">
          <Button size="sm" variant="ghost" onClick={() => setForm({ book: b })}>
            <Icon name="edit" className="h-4 w-4" />
            Edit
          </Button>
          <Button size="sm" variant="ghost" className="!text-red-700 hover:!bg-red-50" onClick={() => setDeleting(b)}>
            <Icon name="trash" className="h-4 w-4" />
            Delete
          </Button>
        </div>
      ),
    },
  ];

  const empty = data && !q && !missingOnly && data.total === 0;

  return (
    <>
      <PageHeader
        title="Books"
        subtitle="The list of books staff can choose when taking an order. Both campuses use the same list."
        actions={
          <Button onClick={() => setForm({})}>
            <Icon name="plus" className="h-5 w-5" />
            Add book
          </Button>
        }
      />
      {notice && (
        <Alert kind="success" className="mb-4">
          {notice}
        </Alert>
      )}
      {error && (
        <Alert kind="error" className="mb-4">
          {error}
        </Alert>
      )}
      <Card padded={false}>
        {empty ? (
          <EmptyState
            icon="book"
            title="No books yet"
            action={
              <Button onClick={() => setForm({})}>
                <Icon name="plus" className="h-5 w-5" />
                Add the first book
              </Button>
            }
          >
            Add a book here, or staff can add one while taking an order.
          </EmptyState>
        ) : (
          <>
            <div className="p-4">
              <SearchInput
                autoFocus
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
                placeholder="Search by course code or title"
                aria-label="Search books"
              />
              {(data?.missingPages > 0 || missingOnly) && (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <Button
                    size="md"
                    variant={missingOnly ? 'primary' : 'secondary'}
                    aria-pressed={missingOnly}
                    onClick={() => {
                      setMissingOnly((v) => !v);
                      setPage(1);
                    }}
                  >
                    {missingOnly ? 'Showing books with pages missing' : `Pages missing (${data?.missingPages ?? 0})`}
                  </Button>
                  <span className="text-sm text-muted">
                    Fill in the pages so the receipt can show the full book price.
                  </span>
                </div>
              )}
            </div>
            <Table columns={columns} rows={data?.items ?? []} empty={data ? 'No books found.' : 'Loading…'} />
            {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
          </>
        )}
      </Card>
      <BookFormModal
        key={`f${form?.book?.id ?? 'new'}${form ? 'o' : 'c'}`}
        open={Boolean(form)}
        book={form?.book}
        onClose={() => setForm(null)}
        onDone={done}
        onOpenExisting={(b) => setForm({ book: b })}
      />
      <DeleteModal key={`d${deleting?.id ?? ''}`} book={deleting} onClose={() => setDeleting(null)} onDone={done} />
    </>
  );
}
