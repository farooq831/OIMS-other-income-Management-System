// Small pieces for OIMS modules: a coloured dot and chip, and the tick-box list used to give modules.
import { MODULES } from '@skans/shared';
import { cx } from './ui.jsx';

export const colorOf = (key) => MODULES[key]?.color ?? '#0b7067';

export function ModuleDot({ k, className }) {
  return (
    <span
      className={cx('inline-block h-3 w-3 shrink-0 rounded-full', className)}
      style={{ background: colorOf(k) }}
      aria-hidden="true"
    />
  );
}

export function ModuleChip({ k }) {
  return (
    <span
      className="inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-sm font-semibold text-white"
      style={{ background: colorOf(k) }}
    >
      {MODULES[k]?.short ?? k}
    </span>
  );
}

export function ModuleBadge({ k, className = 'h-11 w-11 text-base' }) {
  return (
    <span
      className={cx('flex shrink-0 items-center justify-center rounded-xl font-bold text-white', className)}
      style={{ background: colorOf(k) }}
      aria-hidden="true"
    >
      {MODULES[k]?.letter ?? '?'}
    </span>
  );
}

// A list of modules to tick. `modules` is [{ key, name, available }]. Sections that are not built yet
// show as "Coming soon" and cannot be ticked.
export function ModulePicker({ modules, value, onChange, error }) {
  const toggle = (key) => onChange(value.includes(key) ? value.filter((k) => k !== key) : [...value, key]);
  return (
    <div>
      <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="Sections">
        {modules.map((m) => {
          const on = value.includes(m.key);
          return (
            <label
              key={m.key}
              className={cx(
                'flex min-h-[3.25rem] items-center gap-3 rounded-xl border-2 px-3.5 py-2.5 font-medium',
                m.available ? 'cursor-pointer' : 'cursor-not-allowed opacity-50',
                on ? 'bg-slate-50' : 'border-line bg-white hover:bg-slate-50',
              )}
              style={on ? { borderColor: colorOf(m.key) } : undefined}
            >
              <input
                type="checkbox"
                className="h-5 w-5 shrink-0"
                style={{ accentColor: colorOf(m.key) }}
                checked={on}
                disabled={!m.available}
                onChange={() => toggle(m.key)}
              />
              <span className="flex-1">{m.name}</span>
              {!m.available && <span className="text-xs font-semibold text-muted">Coming soon</span>}
            </label>
          );
        })}
      </div>
      {error && <p className="mt-1.5 text-sm font-medium text-red-700">{error}</p>}
    </div>
  );
}
