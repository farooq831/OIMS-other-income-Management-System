import { forwardRef, useEffect, useId, useRef, useState } from 'react';
import { Input, cx } from './ui.jsx';

// Text input with a suggestion list. Up/Down choose, Enter picks, Esc closes the list.
// When no suggestion is highlighted, Enter is left to the form (moves to the next field).
const Combobox = forwardRef(function Combobox(
  { value, onChange, search, onPick, autoHighlight = false, minChars = 1, delay = 120, error, ...inputProps },
  ref,
) {
  const listId = useId();
  const [options, setOptions] = useState([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const requestNo = useRef(0);
  const focused = useRef(false);

  const pickedAt = useRef(0);
  // The text the suggestions on screen were made for. Typing ahead can leave older suggestions showing.
  const optionsFor = useRef('');

  useEffect(() => {
    if (!focused.current || Date.now() - pickedAt.current < 300) return;
    const q = value.trim();
    if (q.length < minChars) {
      setOptions([]);
      setOpen(false);
      return;
    }
    const n = ++requestNo.current;
    const t = setTimeout(async () => {
      const found = await search(q).catch(() => []);
      if (n !== requestNo.current || !focused.current) return;
      optionsFor.current = q;
      setOptions(found);
      setOpen(found.length > 0);
      setActive(autoHighlight && found.length ? 0 : -1);
    }, delay);
    return () => clearTimeout(t);
  }, [value, search, minChars, autoHighlight, delay]);

  const pick = (option) => {
    pickedAt.current = Date.now();
    requestNo.current++;
    setOpen(false);
    setOptions([]);
    onPick(option);
  };

  function onKeyDown(e) {
    // Suggestions for older text must never be picked by Enter (fast typing, scanners): the form uses the typed text.
    const stale = optionsFor.current !== value.trim();
    if (!open || (stale && e.key === 'Enter')) {
      inputProps.onKeyDown?.(e);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(options.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(-1, a - 1));
    } else if (e.key === 'Enter' && !e.ctrlKey && active >= 0) {
      e.preventDefault();
      e.stopPropagation();
      pick(options[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else {
      inputProps.onKeyDown?.(e);
    }
  }

  return (
    <div className="relative">
      <Input
        ref={ref}
        {...inputProps}
        value={value}
        error={error}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        onFocus={(e) => {
          focused.current = true;
          inputProps.onFocus?.(e);
        }}
        onBlur={(e) => {
          focused.current = false;
          requestNo.current++;
          setTimeout(() => setOpen(false), 120);
          inputProps.onBlur?.(e);
        }}
      />
      {open && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-30 mt-1 max-h-80 w-full min-w-72 overflow-auto rounded-lg border-2 border-line bg-white py-1 shadow-xl"
        >
          {options.map((o, i) => (
            <li
              key={o.key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(o);
              }}
              onMouseEnter={() => setActive(i)}
              className={cx('cursor-pointer px-3 py-2', i === active ? 'bg-brand-800 text-white' : 'text-ink')}
            >
              <div className="font-semibold">{o.label}</div>
              {o.sub && <div className={cx('text-sm', i === active ? 'text-brand-100' : 'text-muted')}>{o.sub}</div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});

export default Combobox;
