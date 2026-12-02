import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PASSWORD_MIN_LENGTH } from '@skans/shared';
import { Alert, Button, Card, Field, PasswordInput } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';

export default function ChangePasswordPage({ forced = false }) {
  const { user, updateUser, logout } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (form.newPassword !== form.confirm) {
      setErrors({ confirm: 'The two new passwords are not the same.' });
      return;
    }
    setBusy(true);
    setErrors({});
    setMessage(null);
    try {
      const res = await api('/auth/change-password', {
        method: 'POST',
        body: { currentPassword: form.currentPassword, newPassword: form.newPassword },
      });
      setForm({ currentPassword: '', newPassword: '', confirm: '' });
      updateUser({ ...user, ...res.user });
      if (forced) navigate('/', { replace: true });
      else
        setMessage({
          kind: 'success',
          text: 'Your password has been changed. You were signed out on other computers.',
        });
    } catch (err) {
      setErrors(err.fields);
      setMessage({ kind: 'error', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const body = (
    <Card title={forced ? 'Choose your own password' : 'Change password'} className="mx-auto max-w-lg">
      {forced && (
        <Alert kind="info" className="mb-4">
          Welcome, {user.fullName}. Before you start, please replace the temporary password with your own.
        </Alert>
      )}
      {message && (
        <Alert kind={message.kind} className="mb-4">
          {message.text}
        </Alert>
      )}
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label={forced ? 'Temporary password' : 'Current password'} error={errors.currentPassword}>
          {({ id, error }) => (
            <PasswordInput
              id={id}
              autoFocus
              autoComplete="current-password"
              value={form.currentPassword}
              onChange={set('currentPassword')}
              error={error}
            />
          )}
        </Field>
        <Field
          label="New password"
          hint={`At least ${PASSWORD_MIN_LENGTH} characters. A short sentence is easy to remember, for example "blue-kite-on-roof".`}
          error={errors.newPassword}
        >
          {({ id, error }) => (
            <PasswordInput
              id={id}
              autoComplete="new-password"
              value={form.newPassword}
              onChange={set('newPassword')}
              error={error}
            />
          )}
        </Field>
        <Field label="Type the new password again" error={errors.confirm}>
          {({ id, error }) => (
            <PasswordInput
              id={id}
              autoComplete="new-password"
              value={form.confirm}
              onChange={set('confirm')}
              error={error}
            />
          )}
        </Field>
        <div className="flex flex-wrap gap-3 pt-2">
          <Button type="submit" loading={busy} disabled={!form.currentPassword || !form.newPassword}>
            Save new password
          </Button>
          {forced && (
            <Button variant="secondary" onClick={logout}>
              Sign out
            </Button>
          )}
        </div>
      </form>
    </Card>
  );
  return forced ? <div className="min-h-screen bg-canvas px-4 py-16">{body}</div> : body;
}
