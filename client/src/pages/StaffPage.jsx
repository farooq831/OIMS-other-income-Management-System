import { useCallback, useEffect, useState } from 'react';
import { formatDateTime } from '@skans/shared';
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
  Table,
} from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { tempPassword } from '../lib/tempPassword.js';
import { useAuth } from '../lib/auth.jsx';

// Remounted (new key) each time it opens, so it always starts empty with a fresh password.
function AddStaffModal({ open, modules, onClose, onSaved }) {
  const [form, setForm] = useState(() => ({
    fullName: '',
    username: '',
    password: tempPassword(),
    modules: modules.map((m) => m.key), // starts with all of the admin's modules ticked
  }));
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(e) {
    e?.preventDefault();
    setBusy(true);
    try {
      const res = await api('/users', { method: 'POST', body: form });
      onSaved(res.user, form.password);
    } catch (err) {
      setErrors(err.fields);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add staff member"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            Add staff member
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
        {modules.length > 1 && (
          <Field label="Sections" hint="What this person can work in. You can change this later.">
            {() => (
              <ModulePicker
                modules={modules}
                value={form.modules}
                onChange={(v) => setForm({ ...form, modules: v })}
                error={errors.modules}
              />
            )}
          </Field>
        )}
        <Field
          label="Temporary password"
          hint="Give this to the staff member. They must change it when they first sign in."
          error={errors.password}
        >
          {({ id, error: e }) => (
            <div className="flex gap-2">
              <PasswordInput
                id={id}
                defaultShow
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

// Give or take back modules of one staff member (only modules the admin has).
function StaffModulesModal({ user, modules, onClose, onSaved }) {
  const [value, setValue] = useState(user.modules);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setError('');
    try {
      const res = await api(`/users/${user.id}/modules`, { method: 'PUT', body: { modules: value } });
      onSaved(res.user);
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
      title={`Modules: ${user.fullName}`}
      subtitle="Tick what this person can work in."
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
      {value.length === 0 && (
        <Alert kind="warning" className="mt-4">
          With no module ticked, {user.fullName} can sign in but cannot work on anything.
        </Alert>
      )}
    </Modal>
  );
}

function ConfirmModal({ action, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [password] = useState(tempPassword);
  if (!action) return <Modal open={false} onClose={onClose} />;
  const { kind, user } = action;
  const texts = {
    reset: {
      title: 'Reset password',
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
        </>
      ),
      button: 'Reset password',
    },
    logout: {
      title: 'Sign out now',
      body: <p>Sign {user.fullName} out on every computer right now?</p>,
      button: 'Sign out now',
    },
    deactivate: {
      title: 'Turn off account',
      body: (
        <p>
          {user.fullName} will be signed out and will not be able to sign in. You can turn the account on again later.
        </p>
      ),
      button: 'Turn off account',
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
      const path = { reset: 'reset-password', logout: 'force-logout', deactivate: 'deactivate', activate: 'activate' }[
        kind
      ];
      await api(`/users/${user.id}/${path}`, {
        method: 'POST',
        body: kind === 'reset' ? { newPassword: password } : undefined,
      });
      onDone(
        kind === 'reset'
          ? `New temporary password for ${user.fullName}: ${password}`
          : `Done: ${texts.title.toLowerCase()} for ${user.fullName}.`,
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

export default function StaffPage() {
  const { user } = useAuth();
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [adding, setAdding] = useState(0); // 0 = closed; otherwise a new number per opening
  const [action, setAction] = useState(null);
  const [modules, setModules] = useState([]); // the admin's own modules (what they can give)
  const [modulesFor, setModulesFor] = useState(null);

  const load = useCallback(() => {
    api('/users')
      .then((r) => {
        setItems(r.items);
        setModules(r.modules);
      })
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
          <span className="text-muted">None</span>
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
          {modules.length > 1 && (
            <Button size="sm" variant="secondary" onClick={() => setModulesFor(u)}>
              Sections
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={() => setAction({ kind: 'reset', user: u })}>
            Reset password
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
        title="Staff"
        subtitle={`Staff accounts for ${user.campusName}`}
        actions={<Button onClick={() => setAdding(Date.now())}>Add staff member</Button>}
      />
      {notice && (
        <Alert
          kind="success"
          className="mb-4"
          action={
            <Button size="sm" variant="ghost" onClick={() => setNotice('')}>
              Close
            </Button>
          }
        >
          {notice}
        </Alert>
      )}
      {error && (
        <Alert kind="error" className="mb-4">
          {error}
        </Alert>
      )}
      <Card padded={false}>
        {items ? <Table columns={columns} rows={items} empty="No staff yet. Use “Add staff member”." /> : <Loading />}
      </Card>
      {modulesFor && (
        <StaffModulesModal
          key={modulesFor.id}
          user={modulesFor}
          modules={modules}
          onClose={() => setModulesFor(null)}
          onSaved={(u) => {
            setModulesFor(null);
            setNotice(`Modules saved for ${u.fullName}.`);
            load();
          }}
        />
      )}
      <AddStaffModal
        key={`${adding}-${modules.map((m) => m.key).join(',')}`}
        open={adding !== 0}
        modules={modules}
        onClose={() => setAdding(0)}
        onSaved={(u, pw) => {
          setAdding(0);
          setNotice(`${u.fullName} can now sign in as “${u.username}” with the temporary password: ${pw}`);
          load();
        }}
      />
      <ConfirmModal
        key={action ? `${action.kind}-${action.user.id}` : 'none'}
        action={action}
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
