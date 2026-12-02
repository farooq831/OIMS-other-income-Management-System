import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { MODULES, ROLES, ROLE_LABELS } from '@skans/shared';
import { useAuth } from '../lib/auth.jsx';
import { NAV, NAV_GROUPS, hasDraft, lastModule, moduleHome, moduleOfPath, modulesOf, rememberModule } from '../nav.js';
import { Icon } from './Icon.jsx';
import { OimsMark } from './OimsMark.jsx';
import { ModuleDot, colorOf } from './modules.jsx';
import { Kbd, cx } from './ui.jsx';

function UserMenu() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const navigate = useNavigate();
  useEffect(() => {
    const close = (e) => !ref.current?.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  return (
    <div className="relative" ref={ref}>
      {open && (
        <div className="absolute bottom-full left-0 right-0 z-20 mb-2 overflow-hidden rounded-xl border border-line bg-white text-ink shadow-xl">
          <button
            type="button"
            className="block w-full px-4 py-3 text-left hover:bg-brand-50"
            onClick={() => {
              setOpen(false);
              navigate('/password');
            }}
          >
            Change password
          </button>
          <button
            type="button"
            className="block w-full border-t border-line px-4 py-3 text-left hover:bg-brand-50"
            onClick={logout}
          >
            Sign out
          </button>
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left hover:bg-slate-100"
        aria-expanded={open}
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 font-semibold text-brand-800">
          {user.fullName.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate font-semibold">{user.fullName}</span>
          <span className="block truncate text-sm text-muted">{ROLE_LABELS[user.role]}</span>
        </span>
        <Icon name="chevron" className={cx('h-4 w-4 shrink-0 text-slate-400 transition', !open && 'rotate-180')} />
      </button>
    </div>
  );
}

// Ctrl+K: jump to another module with the mouse or the keyboard (1 to 9, arrows and Enter, Esc to close).
// Only mounted while open, so it always starts on the module you are in.
function ModuleSwitcher({ onClose, mine, current }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const choices = [...mine.map((key) => ({ key })), { key: 'home' }];
  const [index, setIndex] = useState(() => Math.max(0, mine.indexOf(current)));

  const pick = (key) => {
    onClose();
    if (key === 'home') return navigate('/home');
    rememberModule(user, key);
    navigate(moduleHome(key, user.role));
  };

  useEffect(() => {
    // Captured first, so Esc and Enter here never reach the order screen underneath.
    const onKey = (e) => {
      const stop = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (e.key === 'Escape') {
        stop();
        onClose();
      } else if (e.key === 'ArrowDown') {
        stop();
        setIndex((i) => (i + 1) % choices.length);
      } else if (e.key === 'ArrowUp') {
        stop();
        setIndex((i) => (i - 1 + choices.length) % choices.length);
      } else if (e.key === 'Enter') {
        stop();
        pick(choices[index].key);
      } else if (/^[0-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey) {
        stop();
        if (e.key === '0') pick('home');
        else if (mine[Number(e.key) - 1]) pick(mine[Number(e.key) - 1]);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, mine.join(',')]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Switch section"
    >
      <button type="button" className="absolute inset-0 bg-slate-900/40" aria-label="Close" onClick={onClose} />
      <div className="relative w-full max-w-md rounded-2xl bg-white p-3 shadow-2xl">
        <div className="px-3 pb-2 pt-2">
          <div className="text-lg font-semibold">Switch section</div>
          <div className="text-sm text-muted">Press a number, or use the arrow keys and Enter.</div>
        </div>
        {choices.map((c, i) => {
          const isHome = c.key === 'home';
          return (
            <button
              key={c.key}
              type="button"
              onClick={() => pick(c.key)}
              onMouseEnter={() => setIndex(i)}
              className={cx(
                'flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-lg',
                isHome && 'mt-1 border-t border-line',
                i === index ? 'bg-brand-50 font-semibold' : 'hover:bg-slate-50',
              )}
            >
              {isHome ? (
                <Icon name="home" className="h-4 w-4 text-brand-700" />
              ) : (
                <ModuleDot k={c.key} className="h-4 w-4" />
              )}
              <span className="flex-1">{isHome ? 'Home (all sections)' : MODULES[c.key].name}</span>
              {!isHome && hasDraft(user, c.key) && (
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900">draft</span>
              )}
              {!isHome && c.key === current && <span className="text-sm text-muted">here</span>}
              <Kbd>{isHome ? 0 : i + 1}</Kbd>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Sidebar({ items, onNavigate, mine, current, onSwitch }) {
  const { user } = useAuth();
  return (
    <div className="flex h-full flex-col border-r border-line bg-white">
      <div className="px-5 pb-3 pt-6">
        <div className="flex items-center gap-3">
          <OimsMark className="h-11 w-11 shrink-0 drop-shadow-sm" />
          <div className="leading-tight">
            <div className="text-lg font-bold tracking-tight">OIMS</div>
            <div className="text-sm text-muted">SKANS income</div>
          </div>
        </div>
        {current &&
          (mine.length > 1 ? (
            <button
              type="button"
              onClick={onSwitch}
              className="mt-4 flex w-full items-center gap-3 rounded-xl border-[1.5px] border-line bg-slate-50 px-3 py-2 text-left hover:bg-slate-100"
              aria-label={`Working in ${MODULES[current].name}. Click to switch section (Ctrl+K)`}
            >
              <ModuleDot k={current} className="h-3.5 w-3.5" />
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted">Working in</span>
                <span className="block truncate font-semibold">{MODULES[current].name}</span>
              </span>
              <Icon name="chevron" className="h-4 w-4 shrink-0 text-slate-400" />
            </button>
          ) : (
            <div className="mt-4 flex items-center gap-3 rounded-xl border-[1.5px] border-line bg-slate-50 px-3 py-2.5">
              <ModuleDot k={current} className="h-3.5 w-3.5" />
              <span className="truncate font-semibold">{MODULES[current].name}</span>
            </div>
          ))}
        <div className="mt-2 rounded-xl bg-brand-50 px-3 py-2 text-sm font-semibold text-brand-800">
          {user.campusName ??
            (user.role === ROLES.MASTER
              ? 'Master account'
              : user.role === ROLES.OWNER
                ? 'Owner account'
                : 'All campuses')}
        </div>
      </div>
      <nav className="flex-1 overflow-y-auto px-3 pb-4" aria-label="Main">
        {NAV_GROUPS.map((group) => {
          const groupItems = items.filter((n) => n.group === group.key);
          if (!groupItems.length) return null;
          return (
            <div key={group.key} className="mt-4 first:mt-1">
              {group.label && (
                <div className="px-3 pb-1.5 pt-1 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  {group.label}
                </div>
              )}
              {groupItems.map((n) => (
                <NavLink
                  key={n.to}
                  to={n.to}
                  onClick={onNavigate}
                  style={({ isActive }) => (isActive && n.module ? { background: colorOf(n.module) } : undefined)}
                  className={({ isActive }) =>
                    cx(
                      'mb-0.5 flex items-center gap-3 rounded-xl px-3 py-2.5 font-medium transition-colors',
                      isActive
                        ? cx('text-white shadow-sm', !n.module && 'bg-brand-700')
                        : 'text-slate-600 hover:bg-slate-100 hover:text-ink',
                    )
                  }
                >
                  <Icon name={n.icon} />
                  {n.label}
                </NavLink>
              ))}
            </div>
          );
        })}
      </nav>
      <div className="border-t border-line p-3">
        <UserMenu />
      </div>
    </div>
  );
}

export default function AppShell() {
  const { user } = useAuth();
  const location = useLocation();
  const mine = modulesOf(user);
  const pathModule = moduleOfPath(location.pathname);
  // Which module the sidebar shows: the page you are on, else the last one you used, else the first.
  const current =
    user.role === ROLES.MASTER || user.role === ROLES.OWNER
      ? null
      : pathModule && mine.includes(pathModule)
        ? pathModule
        : (lastModule(user) ?? mine[0] ?? null);
  const items = NAV.filter(
    (n) =>
      n.roles.includes(user.role) &&
      (!n.module || n.module === current) &&
      (!n.anyModule || (n.anyModule.includes(current) && n.anyModule.some((k) => mine.includes(k)))) &&
      (!n.multiOnly || mine.length !== 1),
  );
  const [drawer, setDrawer] = useState(false);
  const [switching, setSwitching] = useState(false);
  const page = NAV.find((n) => location.pathname.startsWith(n.to) && items.includes(n));

  useEffect(() => {
    if (pathModule && mine.includes(pathModule)) rememberModule(user, pathModule);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathModule]);

  // Ctrl+K opens the module switcher for people who have more than one module.
  useEffect(() => {
    if (mine.length < 2) return undefined;
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSwitching((s) => !s);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mine.length]);

  const sidebarProps = { items, mine, current, onSwitch: () => setSwitching(true) };

  return (
    <div className="min-h-screen lg:pl-64">
      {/* A thin bar in the colour of the module you are working in. */}
      <div
        className="fixed inset-x-0 top-0 z-40 h-1 lg:left-64"
        style={{ background: current ? colorOf(current) : 'var(--color-brand-700)' }}
        aria-hidden="true"
      />
      {/* Wide screens: fixed sidebar. Phones: the same sidebar slides in from the menu button. */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 lg:block">
        <Sidebar {...sidebarProps} />
      </aside>
      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-black/40"
            aria-label="Close menu"
            onClick={() => setDrawer(false)}
          />
          <aside className="absolute inset-y-0 left-0 w-72 shadow-xl">
            <Sidebar {...sidebarProps} onNavigate={() => setDrawer(false)} />
          </aside>
        </div>
      )}
      {switching && <ModuleSwitcher onClose={() => setSwitching(false)} mine={mine} current={current} />}

      <header className="flex items-center gap-3 border-b border-line bg-white px-4 py-3 lg:hidden">
        <button
          type="button"
          className="rounded-lg p-2 hover:bg-slate-100"
          aria-label="Open menu"
          onClick={() => setDrawer(true)}
        >
          <Icon name="menu" className="h-6 w-6" />
        </button>
        <OimsMark className="h-8 w-8" />
        <span className="text-lg font-bold">OIMS</span>
        {current && <span className="text-muted">· {MODULES[current].name}</span>}
        {page && <span className="text-muted">· {page.label}</span>}
      </header>
      <main className="mx-auto max-w-[1400px] px-4 py-8 md:px-10">
        <Outlet />
      </main>
    </div>
  );
}
