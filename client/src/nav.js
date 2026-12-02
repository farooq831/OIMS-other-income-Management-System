import { MODULES, MONEY_MODULES, ROLES } from '@skans/shared';

const { STAFF, CAMPUS_ADMIN, ACCOUNTANT, MASTER, OWNER } = ROLES;
const COUNTER = [STAFF, CAMPUS_ADMIN];
const EVERYONE = [STAFF, CAMPUS_ADMIN, ACCOUNTANT];

// Sidebar sections, in order. Items without a section label sit at the top.
export const NAV_GROUPS = [
  { key: 'home', label: '' },
  { key: 'work', label: '' },
  { key: 'money', label: 'Money' },
  { key: 'insight', label: 'Overview' },
  { key: 'admin', label: 'Campus admin' },
  { key: 'master', label: 'Master' },
  { key: 'owner', label: 'Owner' },
];

// `module` ties a page to an OIMS module (the sidebar shows it only while you work in that module).
// Pages without `module` are always shown. `anyModule` marks the money pages shared by several modules.
export const NAV = [
  { to: '/home', label: 'Home', icon: 'home', group: 'home', roles: EVERYONE, multiOnly: true },
  { to: '/new-order', label: 'New order', icon: 'plus', group: 'work', roles: COUNTER, module: 'books' },
  { to: '/orders', label: 'Orders', icon: 'list', group: 'work', roles: EVERYONE, module: 'books' },
  {
    to: '/deposits',
    label: 'Deposits',
    icon: 'cash',
    group: 'money',
    roles: [CAMPUS_ADMIN, ACCOUNTANT],
    anyModule: MONEY_MODULES,
  },
  { to: '/short/new', label: 'New booking', icon: 'plus', group: 'work', roles: COUNTER, module: 'short' },
  { to: '/short/bookings', label: 'Bookings', icon: 'list', group: 'work', roles: EVERYONE, module: 'short' },
  { to: '/acca/new', label: 'New sale', icon: 'plus', group: 'work', roles: COUNTER, module: 'acca' },
  { to: '/acca/bookings', label: 'Sales', icon: 'list', group: 'work', roles: EVERYONE, module: 'acca' },
  { to: '/cbe/new', label: 'New registration', icon: 'plus', group: 'work', roles: COUNTER, module: 'cbe' },
  { to: '/cbe/bookings', label: 'Registrations', icon: 'list', group: 'work', roles: EVERYONE, module: 'cbe' },
  { to: '/canteen/new', label: 'New payment', icon: 'plus', group: 'work', roles: COUNTER, module: 'canteen' },
  { to: '/canteen/bookings', label: 'Receipts', icon: 'list', group: 'work', roles: EVERYONE, module: 'canteen' },
  {
    to: '/canteen/monthly',
    label: 'Who has paid',
    icon: 'check',
    group: 'work',
    roles: [CAMPUS_ADMIN, ACCOUNTANT],
    module: 'canteen',
  },
  { to: '/scrap/new', label: 'New sale', icon: 'plus', group: 'work', roles: COUNTER, module: 'scrap' },
  { to: '/scrap/bookings', label: 'Sales', icon: 'list', group: 'work', roles: EVERYONE, module: 'scrap' },
  { to: '/reports', label: 'Reports', icon: 'chart', group: 'insight', roles: EVERYONE, anyModule: MONEY_MODULES },
  { to: '/staff', label: 'Staff', icon: 'users', group: 'admin', roles: [CAMPUS_ADMIN] },
  { to: '/books', label: 'Books', icon: 'book', group: 'admin', roles: [CAMPUS_ADMIN], module: 'books' },
  { to: '/short/courses', label: 'Courses', icon: 'book', group: 'admin', roles: [CAMPUS_ADMIN], module: 'short' },
  { to: '/acca/papers', label: 'Notes', icon: 'book', group: 'admin', roles: [CAMPUS_ADMIN], module: 'acca' },
  { to: '/cbe/papers', label: 'Papers', icon: 'book', group: 'admin', roles: [CAMPUS_ADMIN], module: 'cbe' },
  {
    to: '/canteen/canteens',
    label: 'Canteens',
    icon: 'campus',
    group: 'admin',
    roles: [CAMPUS_ADMIN],
    module: 'canteen',
  },
  { to: '/settings', label: 'Settings', icon: 'gear', group: 'admin', roles: [CAMPUS_ADMIN], module: 'books' },
  { to: '/accounts', label: 'Accounts', icon: 'users', group: 'master', roles: [MASTER] },
  { to: '/campuses', label: 'Campuses', icon: 'campus', group: 'master', roles: [MASTER] },
  { to: '/owner', label: 'All accounts', icon: 'users', group: 'owner', roles: [OWNER] },
];

// The modules a person can work in (the server sends only built ones they have been given).
export const modulesOf = (user) => (user.modules ?? []).filter((k) => MODULES[k]);

// Where a person lands when they open a module.
export function moduleHome(key, role) {
  if (key === 'books') return role === ACCOUNTANT ? '/orders' : '/new-order';
  if (key === 'short') return role === ACCOUNTANT ? '/short/bookings' : '/short/new';
  if (key === 'scrap') return role === ACCOUNTANT ? '/scrap/bookings' : '/scrap/new';
  if (key === 'canteen') return role === ACCOUNTANT ? '/canteen/bookings' : '/canteen/new';
  if (key === 'cbe') return role === ACCOUNTANT ? '/cbe/bookings' : '/cbe/new';
  if (key === 'acca') return role === ACCOUNTANT ? '/acca/bookings' : '/acca/new';
  return '/home';
}

// Master: accounts. One module: straight into it (no home page). Several or none: the home page.
export function homeFor(user) {
  if (user.role === MASTER) return '/accounts';
  if (user.role === OWNER) return '/owner';
  const mine = modulesOf(user);
  return mine.length === 1 ? moduleHome(mine[0], user.role) : '/home';
}

// The module a page belongs to (from its address), or null for pages that belong to none.
export function moduleOfPath(pathname) {
  const item = NAV.find((n) => n.module && (pathname === n.to || pathname.startsWith(`${n.to}/`)));
  return item?.module ?? null;
}

const LAST_KEY = (userId) => `oims.lastModule.${userId}`;
export function lastModule(user) {
  try {
    const k = localStorage.getItem(LAST_KEY(user.id));
    return modulesOf(user).includes(k) ? k : null;
  } catch {
    return null;
  }
}
export function rememberModule(user, key) {
  try {
    localStorage.setItem(LAST_KEY(user.id), key);
  } catch {
    /* private window: nothing to remember */
  }
}

// An unsaved receipt kept in this browser, per module (Book Sales keeps its order draft).
export function hasDraft(user, key) {
  try {
    if (key === 'books') return Boolean(localStorage.getItem(`skans.orderDraft.${user.id}`));
  } catch {
    /* ignore */
  }
  return false;
}
