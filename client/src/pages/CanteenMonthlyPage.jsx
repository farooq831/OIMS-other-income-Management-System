// Who has paid the rent and the electricity for a month: every canteen in use, with what was paid and on which
// receipt. For the campus admin (own team) and the accountant (every team).
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ROLES, formatPaisa, pakistanDay } from '@skans/shared';
import { Alert, Badge, Button, Card, Field, Input, Loading, PageHeader, Table } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const monthName = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const shift = (m, by) => {
  const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

// One cell: paid (with the receipt numbers and the total) or not paid. For the rent, `status` and `agreed` tell a
// part payment (less than the agreed rent) or more than agreed.
const STATUS = {
  paid: { tone: 'green', text: 'Paid' },
  part: { tone: 'amber', text: 'Part paid' },
  more: { tone: 'amber', text: 'More than agreed' },
};
function PaidCell({ lines, status = 'paid', agreed = null }) {
  if (!lines.length) return <Badge tone="red">Not paid</Badge>;
  const total = lines.reduce((t, l) => t + l.amountPaisa, 0);
  const s = STATUS[status] ?? STATUS.paid;
  return (
    <div>
      <Badge tone={s.tone}>{s.text}</Badge> <span className="font-semibold tabular-nums">{formatPaisa(total)}</span>
      {agreed != null && status !== 'paid' && (
        <span className="text-sm text-muted"> of {formatPaisa(agreed)} agreed</span>
      )}
      <div className="mt-1 text-sm text-muted">
        {lines.map((l, i) => (
          <span key={l.bookingId}>
            {i > 0 && ', '}
            <Link className="underline" to="/canteen/bookings">
              {l.number}
            </Link>
          </span>
        ))}
      </div>
    </div>
  );
}

export default function CanteenMonthlyPage() {
  const { user } = useAuth();
  const [month, setMonth] = useState(pakistanDay().slice(0, 7));
  const [result, setResult] = useState(null); // { month, ...data }
  const [error, setError] = useState('');
  const isAccountant = user.role === ROLES.ACCOUNTANT;
  const valid = /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month >= '2020-01';

  useEffect(() => {
    if (!valid) return;
    let current = true;
    api(`/canteen/monthly?month=${month}`)
      .then((d) => {
        if (!current) return;
        setResult(d);
        setError('');
      })
      .catch((e) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [month, valid]);

  const data = result?.month === month ? result : null;
  const columns = [
    {
      key: 'owner',
      label: 'Canteen owner',
      render: (i) => <span className="font-semibold">{i.canteen.ownerName}</span>,
    },
    { key: 'campus', label: 'Campus', render: (i) => i.canteen.campus.code },
    ...(isAccountant ? [{ key: 'team', label: 'Admin', render: (i) => i.teamName }] : []),
    {
      key: 'rent',
      label: 'Rent bill',
      render: (i) => <PaidCell lines={i.rent} status={i.rentStatus} agreed={i.canteen.agreedRentPaisa} />,
    },
    { key: 'electricity', label: 'Electricity bill', render: (i) => <PaidCell lines={i.electricity} /> },
  ];

  return (
    <>
      <PageHeader
        title="Who has paid"
        subtitle="Pick a month to see which canteens paid the rent and the electricity."
      />
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Field label="Month" className="w-full sm:w-56">
          {({ id }) => <Input id={id} type="month" value={month} onChange={(e) => setMonth(e.target.value)} />}
        </Field>
        <Button variant="secondary" disabled={!valid} onClick={() => setMonth(shift(month, -1))}>
          ← Earlier month
        </Button>
        <Button variant="secondary" disabled={!valid} onClick={() => setMonth(shift(month, 1))}>
          Later month →
        </Button>
        <Button variant="secondary" onClick={() => setMonth(pakistanDay().slice(0, 7))}>
          This month
        </Button>
      </div>
      {error && (
        <Alert kind="error" className="mb-4">
          {error}
        </Alert>
      )}
      {!valid && <Alert kind="warning">Please choose a month.</Alert>}
      {valid && data && (
        <p className="mb-4 text-lg" data-testid="monthly-summary">
          <b>{monthName(month)}:</b> rent paid by{' '}
          <b>
            {data.counts.rentPaid} of {data.counts.canteens}
          </b>{' '}
          canteens{data.counts.rentPart > 0 && ` (${data.counts.rentPart} part paid)`}, electricity paid by{' '}
          <b>
            {data.counts.electricityPaid} of {data.counts.canteens}
          </b>
          .
        </p>
      )}
      {valid && (
        <Card padded={false}>
          {data ? (
            <Table
              columns={columns}
              rows={data.items}
              rowKey={(i) => i.canteen.id}
              empty="No canteens yet. The admin adds them on the Canteens page."
            />
          ) : (
            !error && <Loading />
          )}
        </Card>
      )}
    </>
  );
}
