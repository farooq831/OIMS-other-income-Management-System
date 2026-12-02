// Money pages (Deposits, Cash, Reports) work on one module at a time. A person with one
// money module never sees a switch; a person with two gets small tabs at the top and the page remembers
// the last choice.
import { createContext, useCallback, useContext, useState } from 'react';
import { MODULES, MONEY_MODULES } from '@skans/shared';
import { cx } from '../components/ui.jsx';
import { lastModule, modulesOf } from '../nav.js';

export const ModuleContext = createContext('books');
export const useModule = () => useContext(ModuleContext);

// Adds ?module=... or &module=... to an address.
export const withModule = (url, module) => `${url}${url.includes('?') ? '&' : '?'}module=${module}`;

const KEY = (userId) => `oims.moneyModule.${userId}`;

export function useMoneyModule(user) {
  const options = modulesOf(user).filter((k) => MONEY_MODULES.includes(k));
  const [chosen, setChosen] = useState(() => {
    try {
      const saved = localStorage.getItem(KEY(user.id));
      if (options.includes(saved)) return saved;
    } catch {
      /* private window */
    }
    const working = lastModule(user);
    return options.includes(working) ? working : (options[0] ?? 'books');
  });
  const setModule = useCallback(
    (key) => {
      setChosen(key);
      try {
        localStorage.setItem(KEY(user.id), key);
      } catch {
        /* nothing to remember */
      }
    },
    [user.id],
  );
  return { module: options.includes(chosen) ? chosen : (options[0] ?? 'books'), setModule, options };
}

export function ModuleTabs({ module, options, onChange }) {
  if (options.length < 2) return null;
  return (
    <div className="mb-5 flex flex-wrap items-center gap-2" role="tablist" aria-label="Section">
      <span className="mr-1 text-sm font-medium text-muted">Money of:</span>
      {options.map((key) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={module === key}
          onClick={() => onChange(key)}
          className={cx(
            'h-10 rounded-lg border-2 px-4 font-semibold',
            module === key ? 'border-brand-800 bg-brand-800 text-white' : 'border-line bg-white hover:border-slate-500',
          )}
        >
          {MODULES[key]?.name ?? key}
        </button>
      ))}
    </div>
  );
}
