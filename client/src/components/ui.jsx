// Design system: calm, light and easy on the eyes. Every screen builds on these pieces.
import { forwardRef, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Icon } from './Icon.jsx';

const cx = (...parts) => parts.filter(Boolean).join(' ');
export { cx };

const BUTTON_VARIANTS = {
  primary: 'bg-brand-700 text-white shadow-sm hover:bg-brand-800 disabled:bg-slate-300 disabled:shadow-none',
  secondary:
    'bg-white text-ink border border-edge shadow-sm hover:border-slate-400 hover:bg-slate-50 disabled:text-slate-400',
  soft: 'bg-brand-50 text-brand-800 hover:bg-brand-100 disabled:text-slate-400 disabled:bg-slate-100',
  danger: 'bg-red-600 text-white shadow-sm hover:bg-red-700 disabled:bg-slate-300',
  ghost: 'bg-transparent text-brand-800 hover:bg-brand-50 disabled:text-slate-400',
};
const BUTTON_SIZES = {
  md: 'h-11 px-4 text-base',
  lg: 'h-12 px-5 text-base',
  xl: 'h-14 px-6 text-lg',
  sm: 'h-9 px-3 text-sm',
};

export const Button = forwardRef(function Button(
  { variant = 'primary', size = 'lg', loading = false, className, children, type = 'button', disabled, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-colors disabled:cursor-not-allowed',
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        className,
      )}
      {...props}
    >
      {loading && <Spinner className="h-5 w-5" />}
      {children}
    </button>
  );
});

export function Spinner({ className = 'h-6 w-6' }) {
  return (
    <svg className={cx('animate-spin', className)} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.25" strokeWidth="4" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

const inputBase =
  'block w-full rounded-xl border bg-white px-3.5 text-base text-ink shadow-sm placeholder:text-slate-400 focus:outline-none focus:ring-4 disabled:bg-slate-100';
const inputState = (error) =>
  error
    ? 'border-red-500 focus:border-red-600 focus:ring-red-100'
    : 'border-edge hover:border-slate-400 focus:border-brand-600 focus:ring-brand-100';

export const Input = forwardRef(function Input({ error, className, ...props }, ref) {
  return (
    <input
      ref={ref}
      className={cx(inputBase, 'h-12', inputState(error), className)}
      aria-invalid={Boolean(error) || undefined}
      {...props}
    />
  );
});

// A password box with an eye button to show or hide what is typed.
export const PasswordInput = forwardRef(function PasswordInput({ className, defaultShow = false, ...props }, ref) {
  const [shown, setShown] = useState(defaultShow);
  return (
    <div className={cx('relative', className)}>
      <Input ref={ref} type={shown ? 'text' : 'password'} className="pr-12" {...props} />
      <button
        type="button"
        onClick={() => setShown((s) => !s)}
        aria-label={shown ? 'Hide password' : 'Show password'}
        aria-pressed={shown}
        title={shown ? 'Hide password' : 'Show password'}
        className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus:ring-4 focus:ring-brand-100"
      >
        <Icon name={shown ? 'eyeOff' : 'eye'} />
      </button>
    </div>
  );
});

// Copies a text (for example a temporary password) to the clipboard and says so.
export function CopyButton({ text, label = 'Copy' }) {
  const [state, setState] = useState('idle');
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState('done');
    } catch {
      setState('failed');
    }
    setTimeout(() => setState('idle'), 2500);
  }
  return (
    <Button size="sm" variant="secondary" onClick={copy}>
      {state === 'done' ? 'Copied' : state === 'failed' ? 'Copy failed: select it by hand' : label}
    </Button>
  );
}

// A search box with a magnifying glass.
export const SearchInput = forwardRef(function SearchInput({ className, ...props }, ref) {
  return (
    <div className={cx('relative', className)}>
      <Icon
        name="search"
        className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400"
      />
      <Input ref={ref} type="search" className="pl-11" {...props} />
    </div>
  );
});

export const Textarea = forwardRef(function Textarea({ error, className, ...props }, ref) {
  return (
    <textarea
      ref={ref}
      className={cx(inputBase, 'py-2.5', inputState(error), className)}
      aria-invalid={Boolean(error) || undefined}
      {...props}
    />
  );
});

export const Select = forwardRef(function Select({ error, className, children, ...props }, ref) {
  return (
    <select ref={ref} className={cx(inputBase, 'h-12', inputState(error), className)} {...props}>
      {children}
    </select>
  );
});

// Label + control + hint/error. The control gets the id automatically.
export function Field({ label, hint, error, children, className, optional }) {
  const id = useId();
  const child = typeof children === 'function' ? children({ id, error }) : children;
  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-slate-700">
          {label}
          {optional && <span className="ml-1 font-normal text-muted">(optional)</span>}
        </label>
      )}
      {child}
      {error ? (
        <p className="mt-1.5 text-sm font-medium text-red-700" role="alert">
          {error}
        </p>
      ) : (
        hint && <p className="mt-1.5 text-sm text-muted">{hint}</p>
      )}
    </div>
  );
}

const ALERT_STYLES = {
  info: 'border-brand-200 bg-brand-50 text-brand-900',
  success: 'border-green-200 bg-green-50 text-green-900',
  warning: 'border-amber-200 bg-amber-50 text-amber-950',
  error: 'border-red-200 bg-red-50 text-red-900',
};
const ALERT_ICONS = {
  info: 'M12 8h.01M11 12h1v4h1',
  success: 'M8 12.5l2.5 2.5L16 9.5',
  warning: 'M12 8v5M12 16h.01',
  error: 'M9 9l6 6M15 9l-6 6',
};

export function Alert({ kind = 'info', title, children, className, action }) {
  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      className={cx('flex items-start gap-3 rounded-xl border px-4 py-3', ALERT_STYLES[kind], className)}
    >
      <svg
        className="mt-0.5 h-6 w-6 shrink-0"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="10" />
        <path d={ALERT_ICONS[kind]} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={title ? 'mt-0.5' : ''}>{children}</div>}
      </div>
      {action}
    </div>
  );
}

// A white panel. `step` shows a small number, to guide the eye down the page.
export function Card({ title, subtitle, step, actions, children, className, padded = true }) {
  return (
    <section className={cx('rounded-2xl border border-line bg-white shadow-soft', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-3 px-5 pb-1 pt-5">
          <div className="flex items-center gap-3">
            {step && (
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-100 text-sm font-bold text-brand-800">
                {step}
              </span>
            )}
            <div>
              {title && <h2 className="text-lg font-semibold leading-tight">{title}</h2>}
              {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
            </div>
          </div>
          {actions && <div className="flex gap-2">{actions}</div>}
        </header>
      )}
      <div className={padded ? 'p-5' : title || actions ? 'pt-3' : ''}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, subtitle, actions }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 max-w-2xl text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

// Friendly message when a list has nothing in it yet, with an optional next step.
export function EmptyState({ icon = 'list', title, children, action }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <span className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-brand-50 text-brand-700">
        <Icon name={icon} className="h-7 w-7" />
      </span>
      <p className="text-lg font-semibold">{title}</p>
      {children && <p className="mt-1 max-w-sm text-muted">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

const BADGE_TONES = {
  gray: 'bg-slate-100 text-slate-700',
  blue: 'bg-brand-50 text-brand-800',
  green: 'bg-green-50 text-green-800',
  amber: 'bg-amber-50 text-amber-900',
  red: 'bg-red-50 text-red-800',
};
export function Badge({ tone = 'gray', children }) {
  return (
    <span
      className={cx(
        'inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-sm font-medium',
        BADGE_TONES[tone],
      )}
    >
      {children}
    </span>
  );
}

// A friendly "attach a picture" button instead of the browser's plain file box.
// Shows a small preview and the file name once a picture is chosen.
export function FilePicker({ file, onChange, label = 'Attach picture', 'aria-label': ariaLabel, error }) {
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : ''), [file]);
  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);
  return (
    <div className="flex min-w-0 items-center gap-3">
      <label
        className={cx(
          'inline-flex h-11 shrink-0 cursor-pointer items-center gap-2 rounded-xl border bg-white px-4 font-semibold shadow-sm hover:border-slate-400 has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-brand-100',
          error ? 'border-red-500' : 'border-edge',
        )}
      >
        <Icon name="upload" className="h-5 w-5 text-brand-800" />
        {file ? 'Change' : label}
        <input
          type="file"
          accept="image/jpeg,image/png"
          className="sr-only"
          aria-label={ariaLabel}
          onChange={(e) => onChange(e.target.files?.[0] ?? null)}
        />
      </label>
      {file ? (
        <>
          {preview && (
            <img src={preview} alt="" className="h-11 w-11 shrink-0 rounded-lg border border-line object-cover" />
          )}
          <span className="min-w-0 truncate text-sm text-muted" title={file.name}>
            {file.name}
          </span>
        </>
      ) : (
        <span className="inline-flex items-center gap-1.5 text-sm text-muted">
          <Icon name="image" className="h-4 w-4" />
          JPG or PNG
        </span>
      )}
    </div>
  );
}

export function Kbd({ children }) {
  return (
    <kbd className="rounded-md border border-slate-300 bg-white px-1.5 py-0.5 font-sans text-xs font-semibold text-slate-600 shadow-[0_1px_0_#cbd5e1]">
      {children}
    </kbd>
  );
}

// Tables scroll sideways on small screens instead of squashing.
export function Table({ columns, rows, rowKey = (r) => r.id, onRowClick, empty = 'Nothing to show.' }) {
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-y border-line bg-slate-50/80 text-xs uppercase tracking-wide text-muted">
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={cx('px-5 py-3 font-semibold', c.align === 'right' && 'text-right', c.className)}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="px-4 py-12 text-center text-muted">
                {empty}
              </td>
            </tr>
          )}
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              className={cx(
                'border-b border-line last:border-b-0',
                onRowClick ? 'cursor-pointer hover:bg-brand-50/70' : 'hover:bg-slate-50/60',
              )}
            >
              {columns.map((c) => (
                <td
                  key={c.key}
                  className={cx(
                    'px-5 py-3.5 align-middle',
                    c.align === 'right' && 'text-right tabular-nums',
                    c.className,
                  )}
                >
                  {c.render ? c.render(row) : row[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pagination({ page, pageSize, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total === 0) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3 text-sm text-muted">
      <span>
        Showing {from}–{to} of {total}
      </span>
      <div className="flex gap-2">
        <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </Button>
        <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Next
        </Button>
      </div>
    </div>
  );
}

// Native <dialog>: focus is trapped and Esc closes it.
export function Modal({ open, title, subtitle, onClose, children, footer, wide }) {
  const ref = useRef(null);
  useEffect(() => {
    const d = ref.current;
    if (open && !d.open) {
      d.showModal();
      // Start in the first box (not on the close button) so typing can begin at once.
      d.querySelector('input:not([type=hidden]), select, textarea')?.focus();
    }
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={cx(
        'm-auto w-[calc(100%-2rem)] overflow-visible rounded-2xl p-0 shadow-2xl backdrop:bg-slate-900/40 backdrop:backdrop-blur-[2px]',
        wide ? 'max-w-2xl' : 'max-w-lg',
      )}
    >
      {open && (
        // Taller than the window? The middle part scrolls and the title and buttons stay in view.
        <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
          <header className="flex shrink-0 items-start justify-between gap-4 px-6 pb-2 pt-6">
            <div>
              <h2 className="text-xl font-semibold leading-tight">{title}</h2>
              {subtitle && <p className="mt-1 text-muted">{subtitle}</p>}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="-mr-2 -mt-1 rounded-lg p-2 text-slate-500 hover:bg-slate-100"
              aria-label="Close"
            >
              <Icon name="close" className="h-6 w-6" />
            </button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">{children}</div>
          {footer && (
            <footer className="flex shrink-0 flex-wrap justify-end gap-2 rounded-b-2xl bg-slate-50 px-6 py-4">
              {footer}
            </footer>
          )}
        </div>
      )}
    </dialog>
  );
}

export function Loading({ label = 'Loading…' }) {
  return (
    <div className="flex items-center justify-center gap-3 py-16 text-muted">
      <Spinner />
      <span>{label}</span>
    </div>
  );
}
