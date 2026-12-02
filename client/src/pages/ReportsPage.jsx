import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ROLES, formatPaisa, pakistanDay } from '@skans/shared';
import { Alert, Card, Input, Loading, PageHeader, Select, Table, cx } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { ModuleTabs, useMoneyModule } from '../lib/moneyModule.jsx';

const linkClass =
  'inline-flex h-11 items-center rounded-lg border-2 border-line bg-white px-4 font-semibold hover:border-slate-500';

// ---------- days (Pakistan calendar days written as YYYY-MM-DD) ----------
const addDays = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const weekday = (d) => new Date(`${d}T12:00:00Z`).getUTCDay(); // 0 = Sunday
const monday = (d) => addDays(d, -((weekday(d) + 6) % 7));
const PRESETS = [
  { key: 'today', label: 'Today', range: (t) => [t, t] },
  { key: 'yesterday', label: 'Yesterday', range: (t) => [addDays(t, -1), addDays(t, -1)] },
  { key: 'week', label: 'This week', range: (t) => [monday(t), t] },
  { key: 'month', label: 'This month', range: (t) => [`${t.slice(0, 8)}01`, t] },
  { key: 'custom', label: 'Custom' },
];
const spanOf = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
const shortDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const weekdayName = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short' });

const COLORS = { cash: '#0b7067', transfer: '#d9962b' };
const compactRs = (paisa) => {
  const rs = paisa / 100;
  if (rs >= 1_000_000) return `${+(rs / 1_000_000).toFixed(1)}M`;
  if (rs >= 1_000) return `${+(rs / 1_000).toFixed(rs >= 10_000 ? 0 : 1)}k`;
  return String(Math.round(rs));
};
// The top of the chart: four equal steps of a round size (1, 2, 2.5, 5 or 10 times a power of ten).
const niceMax = (v) => {
  if (v <= 0) return 40000;
  const raw = v / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * pow * 4;
};

// ---------- small pieces ----------
function Change({ now, before, label }) {
  if (before === undefined || before === null) return null;
  if (!before && !now) return <span className="text-sm text-muted">Nothing {label}</span>;
  if (!before) return <span className="text-sm font-semibold text-emerald-700">▲ Up from nothing {label}</span>;
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return <span className="text-sm text-muted">Same as {label}</span>;
  return (
    <span className={cx('text-sm font-semibold', pct > 0 ? 'text-emerald-700' : 'text-red-700')}>
      {pct > 0 ? '▲' : '▼'} {Math.abs(pct)}% <span className="font-normal text-muted">vs {label}</span>
    </span>
  );
}

function Stat({ title, value, children, tone }) {
  return (
    <div className="rounded-2xl border border-line bg-white p-4 shadow-soft sm:p-5">
      <div className="text-sm font-semibold text-muted">{title}</div>
      <div className={cx('mt-1 text-2xl font-bold tracking-tight sm:text-3xl', tone)}>{value}</div>
      <div className="mt-1 min-h-5">{children}</div>
    </div>
  );
}

// Money per day, cash and bank transfer stacked. Pure SVG: no chart library to load.
function DayChart({ days }) {
  // Drawn at the real width of its box, so the words stay readable on a phone.
  const box = useRef(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const H = 230;
  const pad = { l: 46, r: 8, t: 10, b: 30 };
  const max = niceMax(Math.max(0, ...days.map((d) => d.amountPaisa)));
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const slot = iw / days.length;
  const bar = Math.max(2, Math.min(34, slot * 0.68));
  const y = (v) => pad.t + ih - (v / max) * ih;
  const every = Math.ceil(days.length / Math.max(2, Math.floor((W - pad.l) / 62)));
  const total = days.reduce((t, d) => t + d.amountPaisa, 0);
  return (
    <svg
      ref={box}
      viewBox={`0 0 ${W} ${H}`}
      style={{ height: H }}
      className="block w-full"
      role="img"
      aria-label={`Income per day, ${days.length} days, total ${formatPaisa(total)}`}
    >
      {[0, 0.25, 0.5, 0.75, 1].map((f) => (
        <g key={f}>
          <line x1={pad.l} x2={W - pad.r} y1={y(max * f)} y2={y(max * f)} stroke="#e2e9e7" strokeWidth="1" />
          <text x={pad.l - 6} y={y(max * f) + 4} textAnchor="end" fontSize="11" fill="#5b6b68">
            {compactRs(max * f)}
          </text>
        </g>
      ))}
      {days.map((d, i) => {
        const x = pad.l + slot * i + (slot - bar) / 2;
        const hasData = d.amountPaisa > 0;
        return (
          <g key={d.day}>
            <title>{`${weekdayName(d.day)} ${shortDay(d.day)}: ${formatPaisa(d.amountPaisa)} (cash ${formatPaisa(d.cashPaisa)}, transfer ${formatPaisa(d.transferPaisa)}), ${d.sales} sales`}</title>
            <rect
              x={x}
              y={y(d.cashPaisa)}
              width={bar}
              height={Math.max(0, pad.t + ih - y(d.cashPaisa))}
              fill={COLORS.cash}
              rx="1.5"
            />
            <rect
              x={x}
              y={y(d.cashPaisa + d.transferPaisa)}
              width={bar}
              height={Math.max(0, y(d.cashPaisa) - y(d.cashPaisa + d.transferPaisa))}
              fill={COLORS.transfer}
              rx="1.5"
            />
            {!hasData && <rect x={x} y={pad.t + ih - 2} width={bar} height="2" fill="#c8d5d2" />}
            {i % every === 0 && (
              <text x={x + bar / 2} y={H - 10} textAnchor="middle" fontSize="11" fill="#5b6b68">
                {days.length <= 7
                  ? `${weekdayName(d.day)} ${new Date(`${d.day}T12:00:00Z`).getUTCDate()}`
                  : shortDay(d.day)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
      <span className="inline-flex items-center gap-2">
        <span className="h-3 w-3 rounded-sm" style={{ background: COLORS.cash }} /> Cash
      </span>
      <span className="inline-flex items-center gap-2">
        <span className="h-3 w-3 rounded-sm" style={{ background: COLORS.transfer }} /> Bank transfer
      </span>
    </div>
  );
}

function SplitBar({ cash, transfer }) {
  const total = cash + transfer;
  if (!total) return <p className="text-muted">No payments in this period.</p>;
  const cashPct = Math.round((cash / total) * 100);
  return (
    <div>
      <div
        className="flex h-5 overflow-hidden rounded-full bg-slate-100"
        role="img"
        aria-label={`Cash ${cashPct}%, bank transfer ${100 - cashPct}%`}
      >
        <div style={{ width: `${(cash / total) * 100}%`, background: COLORS.cash }} />
        <div style={{ width: `${(transfer / total) * 100}%`, background: COLORS.transfer }} />
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-4">
        <div>
          <dt className="flex items-center gap-2 text-sm font-semibold text-muted">
            <span className="h-3 w-3 rounded-sm" style={{ background: COLORS.cash }} /> Cash · {cashPct}%
          </dt>
          <dd className="text-xl font-bold">{formatPaisa(cash)}</dd>
        </div>
        <div>
          <dt className="flex items-center gap-2 text-sm font-semibold text-muted">
            <span className="h-3 w-3 rounded-sm" style={{ background: COLORS.transfer }} /> Transfer · {100 - cashPct}%
          </dt>
          <dd className="text-xl font-bold">{formatPaisa(transfer)}</dd>
        </div>
      </dl>
    </div>
  );
}

function Overview({ module }) {
  const [o, setO] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api(`/reports/overview?module=${module}`)
      .then(setO)
      .catch((e) => setError(e.message));
  }, [module]);
  if (error) return <Alert kind="error">{error}</Alert>;
  if (!o) return <Loading />;
  return (
    <Card
      title="Money overview (all campuses, right now)"
      className="mb-6"
      actions={
        <>
          <a className={linkClass} href={`/api/reports/overview.xlsx?module=${module}`}>
            Excel
          </a>
          <a className={linkClass} href={`/api/reports/overview.pdf?module=${module}`} target="_blank" rel="noopener">
            PDF
          </a>
        </>
      }
    >
      <dl className="grid gap-4 sm:grid-cols-2">
        <div>
          <dt className="text-sm font-semibold text-muted">Campus sales not yet cleared</dt>
          <dd className="text-2xl font-bold">{formatPaisa(o.deposits.duePaisa + o.deposits.pendingPaisa)}</dd>
          <Link className="inline-block py-2 text-sm text-brand-800 underline" to="/deposits">
            Deposits
          </Link>
        </div>
      </dl>
    </Card>
  );
}

export default function ReportsPage() {
  const { user } = useAuth();
  const today = pakistanDay();
  const [preset, setPreset] = useState('today');
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [campusId, setCampusId] = useState('');
  const [campuses, setCampuses] = useState([]);
  const [report, setReport] = useState(null);
  const [trend, setTrend] = useState(null);
  const [chart, setChart] = useState(null);
  const [error, setError] = useState('');
  const isAccountant = user.role === ROLES.ACCOUNTANT;
  const isStaff = user.role === ROLES.STAFF;
  const { module, setModule, options } = useMoneyModule(user);
  const qs = new URLSearchParams({ from, to, module, ...(campusId && { campusId }) }).toString();
  const span = spanOf(from, to);
  // The chart always shows at least a week, so a single day is shown in its week.
  const chartFrom = span < 7 ? addDays(to, -6) : from;
  const chartQs = new URLSearchParams({ from: chartFrom, to, module, ...(campusId && { campusId }) }).toString();

  useEffect(() => {
    if (isAccountant)
      api('/campuses')
        .then((r) => setCampuses(r.items))
        .catch(() => {});
  }, [isAccountant]);

  useEffect(() => {
    let current = true;
    const t = setTimeout(() => {
      Promise.all([
        api(`/reports/daily?${qs}`),
        api(`/reports/trend?${qs}`),
        span < 7 ? api(`/reports/trend?${chartQs}`) : null,
      ])
        .then(([r, tr, ch]) => {
          if (!current) return;
          setReport(r);
          setTrend(tr);
          setChart(ch ?? tr);
          setError('');
        })
        .catch((e) => current && setError(e.message));
    }, 200);
    return () => {
      current = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qs]);

  const pick = (p) => {
    setPreset(p.key);
    if (p.range) {
      const [f, t] = p.range(today);
      setFrom(f);
      setTo(t);
    }
  };

  const before = span === 1 ? (from === today ? 'yesterday' : 'the day before') : `the ${span} days before`;
  const noun =
    { short: 'Bookings', acca: 'Sales', cbe: 'Registrations', canteen: 'Receipts', scrap: 'Sales' }[module] ?? 'Orders';
  const cur = trend?.current;
  const prev = trend?.previous;
  const topDay = useMemo(() => {
    const days = (chart ?? trend)?.days ?? [];
    return days.reduce((best, d) => (d.amountPaisa > (best?.amountPaisa ?? 0) ? d : best), null);
  }, [chart, trend]);

  const money = (key) => (r) => formatPaisa(r[key]);
  const columns = [
    ...(isAccountant ? [{ key: 'campusCode', label: 'Campus' }] : []),
    { key: 'staffName', label: 'Staff', render: (r) => <b>{r.staffName}</b> },
    { key: 'orders', label: noun, align: 'right' },
    ...(module !== 'books' ? [] : [{ key: 'pages', label: 'Pages', align: 'right' }]),
    { key: 'amount', label: 'Amount', align: 'right', render: money('amountPaisa') },
    { key: 'cash', label: 'Cash', align: 'right', render: money('cashPaisa') },
    { key: 'transfer', label: 'Transfer', align: 'right', render: money('transferPaisa') },
  ];

  const title = isStaff ? 'My sales' : isAccountant ? 'Income report' : 'Campus income report';
  const periodText = from === to ? shortDay(from) : `${shortDay(from)} to ${shortDay(to)}`;

  return (
    <>
      <PageHeader
        title="Reports"
        subtitle={
          isStaff
            ? 'Your own sales and payments'
            : user.role === ROLES.CAMPUS_ADMIN
              ? `${user.campusName}: how much came in, how it was paid and who took it`
              : 'All campuses: how much came in, how it was paid and what is still to clear'
        }
      />
      <ModuleTabs
        module={module}
        options={options}
        onChange={(key) => {
          setModule(key);
          setReport(null);
          setTrend(null);
          setChart(null);
        }}
      />

      <div className="mb-6 rounded-2xl border border-line bg-white p-4 shadow-soft">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Period">
          {PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              aria-pressed={preset === p.key}
              onClick={() => pick(p)}
              className={cx(
                'h-11 rounded-lg border-2 px-4 font-semibold',
                preset === p.key
                  ? 'border-brand-800 bg-brand-800 text-white'
                  : 'border-line bg-white hover:border-slate-500',
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-end gap-4">
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">From</span>
            <Input
              type="date"
              value={from}
              max={today}
              onChange={(e) => {
                setPreset('custom');
                setFrom(e.target.value);
                if (e.target.value > to) setTo(e.target.value);
              }}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">To</span>
            <Input
              type="date"
              value={to}
              min={from}
              max={today}
              onChange={(e) => {
                setPreset('custom');
                setTo(e.target.value);
              }}
            />
          </label>
          {isAccountant && (
            <label className="block w-56">
              <span className="mb-1 block text-sm font-semibold">Campus</span>
              <Select value={campusId} onChange={(e) => setCampusId(e.target.value)}>
                <option value="">All campuses</option>
                {campuses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code}
                  </option>
                ))}
              </Select>
            </label>
          )}
        </div>
      </div>

      {error && (
        <Alert kind="error" className="mb-4">
          {error}
        </Alert>
      )}

      {!cur ? (
        <Loading />
      ) : (
        <>
          <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <Stat title={`Income, ${periodText}`} value={formatPaisa(cur.amountPaisa)}>
              <Change now={cur.amountPaisa} before={prev.amountPaisa} label={before} />
            </Stat>
            <Stat title={noun} value={cur.sales.toLocaleString()}>
              <Change now={cur.sales} before={prev.sales} label={before} />
            </Stat>
            <Stat title="Cash taken" value={formatPaisa(cur.cashPaisa)}>
              <span className="text-sm text-muted">
                {cur.amountPaisa ? `${Math.round((cur.cashPaisa / cur.amountPaisa) * 100)}% of income` : 'No payments'}
              </span>
            </Stat>
            <Stat title="Bank transfers" value={formatPaisa(cur.transferPaisa)}>
              <span className="text-sm text-muted">
                {cur.amountPaisa
                  ? `${Math.round((cur.transferPaisa / cur.amountPaisa) * 100)}% of income`
                  : 'No payments'}
              </span>
            </Stat>
          </div>

          <div className="mb-6 grid gap-6 xl:grid-cols-3">
            <Card
              title={span < 7 ? 'Last 7 days' : `Income per day (${span} days)`}
              subtitle={
                topDay
                  ? `Best day: ${weekdayName(topDay.day)} ${shortDay(topDay.day)}, ${formatPaisa(topDay.amountPaisa)}`
                  : undefined
              }
              className="xl:col-span-2"
            >
              <Legend />
              <div className="mt-2">
                <DayChart days={(chart ?? trend).days} />
              </div>
            </Card>
            <div className="flex flex-col gap-6">
              <Card title="How it was paid">
                <SplitBar cash={cur.cashPaisa} transfer={cur.transferPaisa} />
              </Card>
              {trend.toHandOver && (
                <Card title="Still to clear with accounts">
                  <div className="text-3xl font-bold tracking-tight">
                    {formatPaisa(trend.toHandOver.duePaisa + trend.toHandOver.pendingPaisa)}
                  </div>
                  <p className="mt-1 text-sm text-muted">
                    {formatPaisa(trend.toHandOver.duePaisa)} not yet handed over
                    {trend.toHandOver.pendingPaisa
                      ? ` · ${formatPaisa(trend.toHandOver.pendingPaisa)} waiting for approval`
                      : ''}
                  </p>
                  <Link
                    className="mt-2 inline-flex h-11 items-center font-semibold text-brand-800 underline"
                    to="/deposits"
                  >
                    Open Deposits
                  </Link>
                </Card>
              )}
            </div>
          </div>
        </>
      )}

      {isAccountant && <Overview module={module} />}

      <Card
        title={isStaff ? title : 'Who took the money'}
        subtitle={periodText}
        padded={false}
        actions={
          <>
            <a className={linkClass} href={`/api/reports/daily.xlsx?${qs}`}>
              Excel
            </a>
            <a className={linkClass} href={`/api/reports/daily.pdf?${qs}`} target="_blank" rel="noopener">
              PDF
            </a>
          </>
        }
      >
        {!report ? (
          <Loading />
        ) : (
          <>
            <Table
              rowKey={(r) => `${r.userId}-${r.campusId}`}
              columns={columns}
              rows={[
                ...report.staff,
                ...(report.staff.length > 1
                  ? [{ ...report.totals, userId: 'total', campusId: '', campusCode: '', staffName: 'Total' }]
                  : []),
              ]}
              empty="No orders or payments in this period."
            />
            {isAccountant && report.campuses.length > 1 && (
              <div className="border-t border-line">
                <Table
                  rowKey={(r) => r.campusId}
                  columns={columns
                    .filter((c) => c.key !== 'staffName')
                    .map((c) =>
                      c.key === 'campusCode'
                        ? { ...c, label: 'Campus total', render: (r) => <b>{r.campusCode}</b> }
                        : c,
                    )}
                  rows={report.campuses}
                />
              </div>
            )}
          </>
        )}
      </Card>
    </>
  );
}
