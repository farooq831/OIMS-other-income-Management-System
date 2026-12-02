// The master's only screen: add and look after the accounts of campus admins and the accountant.
import { useCallback, useEffect, useState } from 'react';
import { MODULES, ROLES, ROLE_LABELS, formatDateTime } from '@skans/shared';
import { ModuleChip, ModulePicker } from '../components/modules.jsx';
import {
  Alert,
  Badge,
  Button,
  Card,
  CopyButton,
  Field,
  Input,
  Loading,
  Modal,
  PageHeader,
  PasswordInput,
  Select,
  Table,
  Textarea,
} from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { tempPassword } from '../lib/tempPassword.js';

// Remounted (new key) each time it opens, so it always starts empty with a fresh password.
function AddAccountModal({ open, campuses, modules, onClose, onSaved }) {
  const [form, setForm] = useState(() => ({
    role: ROLES.CAMPUS_ADMIN,
    campusId: '',
    fullName: '',
    username: '',
    password: tempPassword(),
    modules: modules.filter((m) => m.available).map((m) => m.key), // the built modules start ticked
  }));
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const isAdmin = form.role === ROLES.CAMPUS_ADMIN;

  async function save(e) {
    e?.preventDefault();
    setBusy(true);
    setError('');
    setErrors({});
    try {
      const body = { ...form, campusId: isAdmin ? Number(form.campusId) || undefined : undefined };
      const res = await api('/accounts', { method: 'POST', body });
      onSaved(res.user, form.password);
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
      title="Add account"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            Add account
          </Button>
        </>
      }
    >
      <form onSubmit={save} className="space-y-4" noValidate>
        {error && <Alert kind="error">{error}</Alert>}
        <Field label="Type of account" error={errors.role}>
          {({ id }) => (
            <Select id={id} value={form.role} onChange={set('role')}>
              <option value={ROLES.CAMPUS_ADMIN}>{ROLE_LABELS.campus_admin}</option>
              <option value={ROLES.ACCOUNTANT}>{ROLE_LABELS.accountant}</option>
            </Select>
          )}
        </Field>
        {isAdmin && (
          <Field label="Campus" hint="The campus of this admin cannot be changed later." error={errors.campusId}>
            {({ id, error: e }) => (
              <Select id={id} value={form.campusId} onChange={set('campusId')} error={e}>
                <option value="">Choose a campus…</option>
                {campuses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} · {c.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <Field label="Full name" error={errors.fullName}>
          {({ id, error: e }) => <Input id={id} autoFocus value={form.fullName} onChange={set('fullName')} error={e} />}
        </Field>
        <Field
          label="Username"
          hint="Used to sign in. Letters, numbers and dots, e.g. ali.raza"
          error={errors.username}
        >
          {({ id, error: e }) => (
            <Input
              id={id}
              autoCapitalize="none"
              spellCheck={false}
              value={form.username}
              onChange={set('username')}
              error={e}
            />
          )}
        </Field>
        <Field
          label="Sections"
          hint={
            isAdmin
              ? 'The parts of OIMS this admin looks after. You can change this later.'
              : 'The sections this accountant handles. You can change this later.'
          }
        >
          {() => (
            <ModulePicker
              modules={modules}
              value={form.modules}
              onChange={(v) => setForm({ ...form, modules: v })}
              error={errors.modules}
            />
          )}
        </Field>
        <Field
          label="Temporary password"
          hint="Give this to the person. They must change it when they first sign in."
          error={errors.password}
        >
          {({ id, error: e }) => (
            <div className="flex gap-2">
              <PasswordInput
                id={id}
                defaultShow
                className="flex-1"
                value={form.password}
                onChange={set('password')}
                error={e}
                spellCheck={false}
              />
              <Button variant="secondary" onClick={() => setForm({ ...form, password: tempPassword() })}>
                New
              </Button>
              <CopyButton text={form.password} />
            </div>
          )}
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// Give or take back modules. Saved on its own, so a name or password is never touched by accident.
function ModulesModal({ user, modules, onClose, onSaved }) {
  const [value, setValue] = useState(user.modules);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const removing = user.modules.filter((k) => !value.includes(k));

  async function save() {
    setBusy(true);
    setError('');
    try {
      const res = await api(`/accounts/${user.id}/modules`, { method: 'PUT', body: { modules: value } });
      onSaved(res);
    } catch (err) {
      setError(err.fields?.modules ?? err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={`Sections: ${user.fullName}`}
      subtitle={`${ROLE_LABELS[user.role]} · ${user.campusCode ?? 'All campuses'}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            Save sections
          </Button>
        </>
      }
    >
      {error && (
        <Alert kind="error" className="mb-3">
          {error}
        </Alert>
      )}
      <ModulePicker modules={modules} value={value} onChange={setValue} />
      {removing.length > 0 && (
        <Alert kind="warning" className="mt-4">
          {user.fullName} will lose access to {removing.map((k) => MODULES[k].name).join(', ')} straight away.
          {user.role === ROLES.CAMPUS_ADMIN && ' The staff of this admin lose it too.'} Old records are kept.
        </Alert>
      )}
    </Modal>
  );
}

function EditAccountModal({ user, onClose, onSaved }) {
  const [form, setForm] = useState({ fullName: user.fullName, username: user.username });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function save(e) {
    e?.preventDefault();
    setBusy(true);
    setError('');
    setErrors({});
    try {
      const res = await api(`/accounts/${user.id}`, { method: 'PATCH', body: form });
      onSaved(res.user);
    } catch (err) {
      setErrors(err.fields ?? {});
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Edit account"
      subtitle={`${ROLE_LABELS[user.role]} · ${user.campusCode ?? 'All campuses'}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            Save
          </Button>
        </>
      }
    >
      <form onSubmit={save} className="space-y-4" noValidate>
        {error && <Alert kind="error">{error}</Alert>}
        <Field label="Full name" error={errors.fullName}>
          {({ id, error: e }) => <Input id={id} autoFocus value={form.fullName} onChange={set('fullName')} error={e} />}
        </Field>
        <Field
          label="Username"
          hint="Used to sign in. They must use the new username next time."
          error={errors.username}
        >
          {({ id, error: e }) => (
            <Input
              id={id}
              autoCapitalize="none"
              spellCheck={false}
              value={form.username}
              onChange={set('username')}
              error={e}
            />
          )}
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

const EVENT_TEXT = {
  signed_in: ['Signed in', 'green'],
  wrong_password: ['Wrong password', 'red'],
  blocked: ['Blocked: too many wrong tries', 'amber'],
  turned_off: ['Tried while turned off', 'red'],
};

// Recent sign-ins and wrong tries of one account.
export function HistoryModal({ user, onClose, base = '/accounts' }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api(`${base}/${user.id}/history`)
      .then((d) => setData({ ...d, events: d.events.map((e, i) => ({ ...e, key: i })) }))
      .catch((e) => setError(e.message));
  }, [user.id, base]);
  return (
    <Modal open wide onClose={onClose} title={`Sign-in history: ${user.fullName}`} subtitle={user.username}>
      {error && <Alert kind="error">{error}</Alert>}
      {!data && !error ? (
        <Loading />
      ) : (
        data && (
          <div className="space-y-4">
            {data.lockedMinutes > 0 && (
              <Alert kind="warning">
                This account is locked for about {data.lockedMinutes} more minute{data.lockedMinutes === 1 ? '' : 's'}{' '}
                after too many wrong tries. Use “Unlock” to clear it now.
              </Alert>
            )}
            <dl className="grid gap-3 sm:grid-cols-3">
              <div>
                <dt className="text-sm font-semibold text-muted">Last signed in</dt>
                <dd className="text-lg font-bold">{data.lastSignInAt ? formatDateTime(data.lastSignInAt) : 'Never'}</dd>
              </div>
              <div>
                <dt className="text-sm font-semibold text-muted">From computer</dt>
                <dd className="text-lg font-bold">{data.lastSignInIp ?? '-'}</dd>
              </div>
              <div>
                <dt className="text-sm font-semibold text-muted">Wrong tries since then</dt>
                <dd className={data.wrongTriesSinceLastSignIn ? 'text-lg font-bold text-red-800' : 'text-lg font-bold'}>
                  {data.wrongTriesSinceLastSignIn}
                </dd>
              </div>
            </dl>
            <Table
              rows={data.events}
              rowKey={(e) => e.key}
              empty="No sign-ins yet."
              columns={[
                { key: 'at', label: 'When', className: 'whitespace-nowrap', render: (e) => formatDateTime(e.at) },
                {
                  key: 'what',
                  label: 'What happened',
                  render: (e) => <Badge tone={EVENT_TEXT[e.kind][1]}>{EVENT_TEXT[e.kind][0]}</Badge>,
                },
                { key: 'ip', label: 'Computer', render: (e) => e.ip ?? '-' },
              ]}
            />
            <p className="text-sm text-muted">The newest 50 entries are shown.</p>
            {data.handovers?.length > 0 && (
              <div>
                <h3 className="mb-2 font-semibold">Handover notes</h3>
                <ul className="space-y-2">
                  {data.handovers.map((h, i) => (
                    <li key={i} className="rounded-lg bg-slate-50 px-3 py-2">
                      <div className="text-sm text-muted">
                        {formatDateTime(h.at)} · set by {h.by}
                      </div>
                      <div>{h.note}</div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )
      )}
    </Modal>
  );
}

export function ConfirmModal({ action, accounts, onClose, onDone, base = '/accounts', warnLast = true }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [password] = useState(tempPassword);
  const [note, setNote] = useState('');
  if (!action) return <Modal open={false} onClose={onClose} />;
  const { kind, user } = action;
  // Turning off the last active admin of a campus, or the last accountant of a module, leaves that work with nobody.
  const aloneIn =
    user.role === ROLES.ACCOUNTANT
      ? (user.modules ?? []).filter(
          (k) =>
            !accounts.some(
              (a) => a.id !== user.id && a.active && a.role === ROLES.ACCOUNTANT && (a.modules ?? []).includes(k),
            ),
        )
      : [];
  const lastOne =
    warnLast &&
    kind === 'deactivate' &&
    (user.role === ROLES.ACCOUNTANT
      ? aloneIn.length > 0
      : !accounts.some((a) => a.id !== user.id && a.active && a.role === user.role && a.campusId === user.campusId));
  const texts = {
    reset: {
      title: 'Change password',
      body: (
        <>
          <p>
            The new temporary password for <b>{user.fullName}</b> will be:
          </p>
          <p className="my-3 rounded-lg bg-slate-100 px-4 py-3 text-center font-mono text-xl font-bold tracking-wide">
            {password}
          </p>
          <div className="mb-3 flex justify-center">
            <CopyButton text={password} label="Copy password" />
          </div>
          <p className="text-muted">
            They will be signed out and must choose their own password when they next sign in.
          </p>
          <Field
            className="mt-4"
            label="Handover note (optional)"
            hint="Use this when the account goes to a new person, for example: Ali took over from Sara on 20 Nov."
          >
            {({ id }) => (
              <Textarea id={id} rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
            )}
          </Field>
        </>
      ),
      button: 'Change password',
    },
    logout: {
      title: 'Sign out now',
      body: <p>Sign {user.fullName} out on every computer right now?</p>,
      button: 'Sign out now',
    },
    deactivate: {
      title: 'Turn off account',
      body: (
        <>
          {lastOne && (
            <Alert kind="warning" className="mb-3">
              {user.role === ROLES.CAMPUS_ADMIN
                ? `${user.fullName} is the only active admin of ${user.campusCode}. After this, nobody at ${user.campusCode} can add staff, delete orders or send deposits until you add or turn on another admin.`
                : `${user.fullName} is the only active accountant for ${aloneIn.map((k) => MODULES[k]?.name ?? k).join(' and ')}. After this, nobody can approve deposits or check bank transfers for it until you add or turn on another accountant.`}
            </Alert>
          )}
          <p>
            {user.fullName} will be signed out and will not be able to sign in. You can turn the account on again later.
          </p>
        </>
      ),
      button: 'Turn off account',
    },
    unlock: {
      title: 'Unlock account',
      body: <p>Clear the lock on {user.fullName}, so they can try to sign in again right now?</p>,
      button: 'Unlock',
    },
    activate: {
      title: 'Turn on account',
      body: <p>Allow {user.fullName} to sign in again?</p>,
      button: 'Turn on account',
    },
  }[kind];

  async function run() {
    setBusy(true);
    setError('');
    try {
      const path = {
        reset: 'reset-password',
        logout: 'force-logout',
        deactivate: 'deactivate',
        activate: 'activate',
        unlock: 'unlock',
      }[kind];
      await api(`${base}/${user.id}/${path}`, {
        method: 'POST',
        body: kind === 'reset' ? { newPassword: password, note: note.trim() || undefined } : undefined,
      });
      const done = {
        logout: `Signed out: ${user.fullName}.`,
        deactivate: `Account turned off for ${user.fullName}.`,
        activate: `Account turned on for ${user.fullName}.`,
        unlock: `Unlocked: ${user.fullName} can try to sign in again.`,
      };
      onDone(
        kind === 'reset'
          ? { text: `New temporary password for ${user.fullName}:`, secret: password }
          : { text: done[kind] },
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={texts.title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant={kind === 'deactivate' ? 'danger' : 'primary'} onClick={run} loading={busy}>
            {texts.button}
          </Button>
        </>
      }
    >
      {error && (
        <Alert kind="error" className="mb-3">
          {error}
        </Alert>
      )}
      {texts.body}
    </Modal>
  );
}

export default function AccountsPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null); // { text, secret }
  const [adding, setAdding] = useState(0); // 0 = closed; otherwise a new number per opening
  const [action, setAction] = useState(null);
  const [editing, setEditing] = useState(null);
  const [history, setHistory] = useState(null);
  const [modulesFor, setModulesFor] = useState(null);

  const load = useCallback(() => {
    api('/accounts')
      .then(setData)
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const columns = [
    {
      key: 'name',
      label: 'Name',
      render: (u) => (
        <>
          <div className="font-semibold">{u.fullName}</div>
          <div className="text-sm text-muted">{u.username}</div>
        </>
      ),
    },
    {
      key: 'role',
      label: 'Account',
      render: (u) => (
        <>
          <div>{ROLE_LABELS[u.role]}</div>
          <div className="text-sm text-muted">{u.campusCode ?? 'All campuses'}</div>
        </>
      ),
    },
    {
      key: 'modules',
      label: 'Sections',
      render: (u) =>
        u.modules.length ? (
          <div className="flex flex-wrap gap-1.5">
            {u.modules.map((k) => (
              <ModuleChip key={k} k={k} />
            ))}
          </div>
        ) : (
          <span className="text-muted">None yet</span>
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
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="secondary" onClick={() => setModulesFor(u)}>
            Sections
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setHistory(u)}>
            History
          </Button>
          {u.lockedMinutes > 0 && (
            <Button size="sm" onClick={() => setAction({ kind: 'unlock', user: u })}>
              Unlock
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={() => setEditing(u)}>
            Edit
          </Button>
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

  return (
    <>
      <PageHeader
        title="Accounts"
        subtitle="Campus admins and the accountant. Campus admins add their own staff."
        actions={<Button onClick={() => setAdding(Date.now())}>Add account</Button>}
      />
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
      {data?.modulesWithoutAccountant?.length > 0 && (
        <Alert kind="warning" className="mb-4">
          No active accountant handles {data.modulesWithoutAccountant.map((m) => m.name).join(', ')}. Its cash would
          have nobody to receive it. Give an accountant this section.
        </Alert>
      )}
      <Card padded={false}>
        {data ? <Table columns={columns} rows={data.items} empty="No accounts yet. Use “Add account”." /> : <Loading />}
      </Card>
      <AddAccountModal
        key={adding}
        open={adding !== 0}
        modules={data?.modules ?? []}
        campuses={data?.campuses ?? []}
        onClose={() => setAdding(0)}
        onSaved={(u, pw) => {
          setAdding(0);
          setNotice({
            text: `${u.fullName} can now sign in as “${u.username}” with the temporary password:`,
            secret: pw,
          });
          load();
        }}
      />
      {editing && (
        <EditAccountModal
          key={editing.id}
          user={editing}
          onClose={() => setEditing(null)}
          onSaved={(u) => {
            setEditing(null);
            setNotice({ text: `Saved: ${u.fullName} (${u.username}).` });
            load();
          }}
        />
      )}
      {history && <HistoryModal user={history} onClose={() => setHistory(null)} />}
      {modulesFor && (
        <ModulesModal
          key={modulesFor.id}
          user={modulesFor}
          modules={data?.modules ?? []}
          onClose={() => setModulesFor(null)}
          onSaved={(res) => {
            const gone = res.staffAccessRemoved;
            setModulesFor(null);
            setNotice({
              text: `Sections saved for ${res.user.fullName}.${gone ? ` ${gone} staff lost access too.` : ''}`,
            });
            load();
          }}
        />
      )}
      <ConfirmModal
        key={action ? `${action.kind}-${action.user.id}` : 'none'}
        action={action}
        accounts={data?.items ?? []}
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
