// The owner's only screen: every account in a tree (who created whom), with the power to change a password,
// sign someone out, turn an account off or on and clear a lock. No sales, balances or reports are shown here.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ROLE_LABELS, formatDateTime } from '@skans/shared';
import {
  Alert,
  Badge,
  Button,
  Card,
  CopyButton,
  Loading,
  PageHeader,
  SearchInput,
  Select,
  Table,
} from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { ConfirmModal, HistoryModal } from './AccountsPage.jsx';

// Puts the accounts in tree order: each person is followed by the people they created.
function treeOrder(items) {
  const byCreator = new Map();
  const ids = new Set(items.map((i) => i.id));
  for (const item of items) {
    const key = item.createdById && ids.has(item.createdById) ? item.createdById : null;
    if (!byCreator.has(key)) byCreator.set(key, []);
    byCreator.get(key).push(item);
  }
  const out = [];
  const walk = (parent, depth) => {
    for (const child of byCreator.get(parent) ?? []) {
      out.push({ ...child, depth });
      walk(child.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

const Tile = ({ label, value }) => (
  <div className="rounded-xl border-[1.5px] border-line bg-white px-4 py-3">
    <div className="text-sm font-semibold text-muted">{label}</div>
    <div className="text-2xl font-bold">{value}</div>
  </div>
);

export default function OwnerPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);
  const [action, setAction] = useState(null);
  const [history, setHistory] = useState(null);

  const load = useCallback(() => {
    api('/owner/accounts')
      .then(setData)
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const filtering = Boolean(search.trim() || roleFilter || statusFilter);
  // No filter: the full tree. With a filter: a plain list (a tree with missing parents would look odd).
  const rows = useMemo(() => {
    if (!data) return [];
    if (!filtering) return treeOrder(data.items);
    const q = search.trim().toLowerCase();
    return data.items
      .filter((u) => !q || `${u.fullName} ${u.username} ${u.campusCode ?? ''}`.toLowerCase().includes(q))
      .filter((u) => !roleFilter || u.role === roleFilter)
      .filter(
        (u) =>
          !statusFilter ||
          (statusFilter === 'active' && u.active) ||
          (statusFilter === 'off' && !u.active) ||
          (statusFilter === 'signedIn' && u.signedIn) ||
          (statusFilter === 'temporary' && u.mustChangePassword),
      )
      .map((u) => ({ ...u, depth: 0 }));
  }, [data, filtering, search, roleFilter, statusFilter]);

  const columns = [
    {
      key: 'name',
      label: 'Person',
      render: (u) => (
        <div style={{ paddingLeft: `${u.depth * 1.5}rem` }}>
          <div className="font-semibold">
            {u.depth > 0 && <span className="mr-1 text-slate-400">â””</span>}
            {u.fullName}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
            <span>{u.username}</span>
            <Badge tone={u.role === 'staff' ? 'gray' : 'blue'}>{ROLE_LABELS[u.role]}</Badge>
            {u.campusCode && <span>{u.campusCode}</span>}
          </div>
        </div>
      ),
    },
    {
      key: 'made',
      label: 'Created',
      render: (u) => (
        <>
          <div className="whitespace-nowrap">{formatDateTime(u.createdAt)}</div>
          <div className="text-sm text-muted">{u.createdBy ? `by ${u.createdBy}` : 'by server setup'}</div>
        </>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (u) => (
        <div className="flex flex-wrap gap-1.5">
          {u.active ? <Badge tone="green">Active</Badge> : <Badge tone="red">Turned off</Badge>}
          {u.mustChangePassword && u.active && <Badge tone="amber">Temporary password</Badge>}
          {u.signedIn && <Badge tone="blue">Signed in</Badge>}
          {u.lockedMinutes > 0 && <Badge tone="red">Locked</Badge>}
        </div>
      ),
    },
    { key: 'seen', label: 'Last active', render: (u) => (u.lastSeenAt ? formatDateTime(u.lastSeenAt) : 'Never') },
    {
      key: 'actions',
      label: <span className="sr-only">Actions</span>,
      align: 'right',
      render: (u) => (
        <div className="flex flex-wrap justify-end gap-2 lg:w-60">
          <Button size="sm" variant="secondary" onClick={() => setHistory(u)}>
            History
          </Button>
          {u.lockedMinutes > 0 && (
            <Button size="sm" onClick={() => setAction({ kind: 'unlock', user: u })}>
              Unlock
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={() => setAction({ kind: 'reset', user: u })}>
            Change password
          </Button>
          {u.signedIn && (
            <Button size="sm" variant="secondary" onClick={() => setAction({ kind: 'logout', user: u })}>
              Sign out now
            </Button>
          )}
          <Button
            size="sm"
            variant={u.active ? 'ghost' : 'secondary'}
            onClick={() => setAction({ kind: u.active ? 'deactivate' : 'activate', user: u })}
          >
            {u.active ? 'Turn off' : 'Turn on'}
          </Button>
        </div>
      ),
    },
  ];

  const t = data?.totals;
  return (
    <>
      <PageHeader title="All accounts" subtitle="Everyone, shown under the person who created them." />
      {notice && (
        <Alert
          kind="success"
          className="mb-4"
          action={
            <Button size="sm" variant="ghost" onClick={() => setNotice(null)}>
              Close
            </Button>
          }
        >
          {notice.text}
          {notice.secret && (
            <>
              {' '}
              <b className="font-mono">{notice.secret}</b> <CopyButton text={notice.secret} label="Copy password" />
            </>
          )}
        </Alert>
      )}
      {error && (
        <Alert kind="error" className="mb-4">
          {error}
        </Alert>
      )}
      {t && (
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          <Tile label="All accounts" value={t.all} />
          <Tile label="Master" value={t.master} />
          <Tile label="Campus admins" value={t.campus_admin} />
          <Tile label="Accountants" value={t.accountant} />
          <Tile label="Staff" value={t.staff} />
          <Tile label="Active" value={t.active} />
          <Tile label="Signed in now" value={t.signedIn} />
        </div>
      )}
      <div className="mb-4 grid gap-3 sm:grid-cols-[1fr_12rem_12rem_auto]">
        <SearchInput
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, username or campus"
          aria-label="Search accounts"
        />
        <Select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} aria-label="Account type">
          <option value="">All account types</option>
          {Object.entries(ROLE_LABELS)
            .filter(([k]) => k !== 'owner')
            .map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
        </Select>
        <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Status">
          <option value="">Any status</option>
          <option value="active">Active</option>
          <option value="off">Turned off</option>
          <option value="signedIn">Signed in now</option>
          <option value="temporary">Temporary password</option>
        </Select>
        {filtering && (
          <Button
            variant="ghost"
            onClick={() => {
              setSearch('');
              setRoleFilter('');
              setStatusFilter('');
            }}
          >
            Clear
          </Button>
        )}
      </div>
      <Card padded={false}>
        {data ? (
          <Table
            columns={columns}
            rows={rows}
            empty={filtering ? 'Nobody matches. Try clearing the filters.' : 'No accounts yet.'}
          />
        ) : (
          <Loading />
        )}
      </Card>
      {history && <HistoryModal user={history} base="/owner/accounts" onClose={() => setHistory(null)} />}
      <ConfirmModal
        key={action ? `${action.kind}-${action.user.id}` : 'none'}
        action={action}
        accounts={data?.items ?? []}
        base="/owner/accounts"
        warnLast={false}
        onClose={() => setAction(null)}
        onDone={(msg) => {
          setAction(null);
          setNotice(msg);
          load();
        }}
      />
    </>
  );
}
