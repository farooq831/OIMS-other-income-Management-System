import { useState } from 'react';
import { MODULES } from '@skans/shared';
import logo from '../assets/skans-logo.png?inline';
import { OimsMark } from '../components/OimsMark.jsx';
import { Alert, Button, Field, Input, PasswordInput } from '../components/ui.jsx';
import { useAuth } from '../lib/auth.jsx';

export default function LoginPage() {
  const { login, notice } = useAuth();
  const [form, setForm] = useState({ username: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(form.username, form.password);
    } catch (err) {
      setError(err.message);
      setForm((f) => ({ ...f, password: '' }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen bg-white lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="relative hidden overflow-hidden bg-gradient-to-br from-brand-700 via-brand-900 to-brand-950 text-white lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full border border-white/10"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-8 -top-8 h-64 w-64 rounded-full border border-white/10"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-32 -left-24 h-[28rem] w-[28rem] rounded-full bg-white/5"
        />
        <div className="relative">
          <span className="inline-flex rounded-2xl bg-white px-4 py-3 shadow-lg">
            <img src={logo} alt="SKANS" className="h-12 w-auto" />
          </span>
        </div>
        <div className="relative">
          <div className="mb-6 flex items-center gap-4">
            <OimsMark className="h-16 w-16 drop-shadow-lg" />
            <span className="text-5xl font-extrabold tracking-tight">OIMS</span>
          </div>
          <h2 className="max-w-md text-2xl font-semibold leading-snug text-brand-100">
            Other Income Management System
          </h2>
          <p className="mt-3 max-w-md text-brand-200">
            One place to take every sale, print the receipt and hand the day over to accounts.
          </p>
          <ul className="mt-8 grid max-w-md grid-cols-2 gap-x-6 gap-y-3 text-sm font-medium text-white/90">
            {Object.values(MODULES).map((m) => (
              <li key={m.name} className="flex items-center gap-2.5">
                <span className="h-2 w-2 shrink-0 rounded-full bg-amber-300" />
                {m.name}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-sm text-brand-200">&copy; SKANS</p>
      </aside>

      <main className="flex flex-col items-center justify-center bg-gradient-to-br from-brand-50 via-white to-white px-5 py-10 lg:bg-none">
        <div className="w-full max-w-md">
          <div className="mb-8 flex flex-col items-center text-center lg:items-start lg:text-left">
            <OimsMark className="mb-4 h-16 w-16 drop-shadow-md lg:hidden" />
            <h1 className="text-3xl font-bold tracking-tight">Sign in</h1>
            <p className="mt-1 text-muted">to OIMS &middot; Other Income Management System</p>
          </div>
          {notice && !error && (
            <Alert kind="info" className="mb-4">
              {notice}
            </Alert>
          )}
          {error && (
            <Alert kind="error" className="mb-4">
              {error}
            </Alert>
          )}
          <form onSubmit={submit} className="space-y-4" noValidate>
            <Field label="Username">
              {({ id }) => (
                <Input
                  id={id}
                  autoFocus
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={form.username}
                  onChange={(e) => setForm({ ...form, username: e.target.value })}
                  required
                />
              )}
            </Field>
            <Field label="Password">
              {({ id }) => (
                <PasswordInput
                  id={id}
                  autoComplete="current-password"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  required
                />
              )}
            </Field>
            <Button
              type="submit"
              size="xl"
              className="w-full"
              loading={busy}
              disabled={!form.username || !form.password}
            >
              Sign in
            </Button>
          </form>
          <p className="mt-6 text-center text-sm text-muted lg:text-left">
            Forgot your password? Ask your campus admin to reset it.
          </p>
        </div>
      </main>
    </div>
  );
}
