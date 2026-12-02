// The start page for people who work in several sections: one big tile per section.
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { MODULES, ROLE_LABELS } from '@skans/shared';
import { ModuleBadge, colorOf } from '../components/modules.jsx';
import { EmptyState, Kbd, PageHeader } from '../components/ui.jsx';
import { useAuth } from '../lib/auth.jsx';
import { modulesOf, moduleHome, rememberModule } from '../nav.js';

export default function HomePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const mine = modulesOf(user);

  const open = (key) => {
    rememberModule(user, key);
    navigate(moduleHome(key, user.role));
  };

  // Press 1, 2, 3... to open a module (when you are not typing in a box).
  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || /input|textarea|select/i.test(e.target.tagName)) return;
      const n = Number(e.key);
      if (n >= 1 && n <= mine.length) open(mine[n - 1]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mine.join(',')]);

  const first = user.fullName.split(' ')[0];
  if (!mine.length) {
    return (
      <>
        <PageHeader title={`Hello, ${first}`} />
        <EmptyState icon="info" title="No sections yet">
          You have not been given anything to work in yet. Please ask your campus admin or the master to give you a
          section.
        </EmptyState>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={`Hello, ${first}`}
        subtitle={`${ROLE_LABELS[user.role]} · ${user.campusName ?? 'All campuses'}. Choose where you want to work.`}
      />
      <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
        {mine.map((key, i) => (
          <button
            key={key}
            type="button"
            onClick={() => open(key)}
            className="group rounded-2xl border border-line border-t-[6px] bg-white p-6 text-left shadow-soft transition hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-offset-2"
            style={{ borderTopColor: colorOf(key) }}
          >
            <div className="flex items-center gap-4">
              <ModuleBadge k={key} className="h-14 w-14 text-xl" />
              <div className="min-w-0">
                <div className="text-xl font-bold leading-tight">{MODULES[key].name}</div>
                <div className="text-muted">{user.campusName ?? 'All campuses'}</div>
              </div>
            </div>
            <div className="mt-6 flex items-center justify-between">
              <span
                className="inline-flex items-center rounded-xl px-5 py-2.5 font-semibold text-white"
                style={{ background: colorOf(key) }}
              >
                Open
              </span>
              <span className="text-sm text-muted">
                Press <Kbd>{i + 1}</Kbd>
              </span>
            </div>
          </button>
        ))}
      </div>
      {mine.length > 1 && (
        <p className="mt-6 text-muted">
          Tip: press <Kbd>Ctrl</Kbd> + <Kbd>K</Kbd> at any time to jump to another section.
        </p>
      )}
    </>
  );
}
