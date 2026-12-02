import { BILL_TYPES, PAYMENT_METHOD_LABELS, formatDateTime, formatPaisa } from '@skans/shared';
import logo from '../assets/skans-logo.png?inline';

// Canteen receipt: the canteen owner and campus, and each bill (rent or electricity) with its month and amount. Same C5 sheet as the other receipts (a canteen copy and an office copy).
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthText = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const addressLines = (campus) => (campus.address ?? '').split(/\r?\n/).filter(Boolean);

function Copy({ booking, label }) {
  return (
    <section className="r-copy">
      <div className="r-head">
        <img className="r-logo r-logo-wide" src={logo} alt="SKANS logo" />
        <div className="r-head-text">
          <div className="r-title">{booking.campus.name}</div>
          {booking.campus.phones.length > 0 && <div className="r-tel">Tel: {booking.campus.phones.join(', ')}</div>}
        </div>
        <div className="r-copy-label">{label}</div>
      </div>
      <div className="r-banner">Canteen Bills Receipt</div>
      <div className="r-meta">
        <div>
          <span className="r-label">Receipt no.</span>
          <span className="r-number">{booking.number}</span>
        </div>
        <div className="r-right">
          <span className="r-label">Date</span>
          <span className="r-strong">{formatDateTime(booking.createdAt)}</span>
        </div>
      </div>
      <div className="r-student">
        <div>
          <span className="r-label">Canteen owner</span>
          <span className="r-strong">{booking.canteen.ownerName}</span>
        </div>
        <div>
          <span className="r-label">Canteen campus</span>
          <span className="r-strong">{booking.canteen.campusName}</span>
        </div>
      </div>
      <div className="r-papers r-papers--bills">
        <div className="r-papers-head">
          <span>Bill</span>
          <span>For the month of</span>
          <span>Amount</span>
        </div>
        {booking.lines.map((l) => (
          <div key={l.lineNo} className="r-papers-row">
            <span className="r-strong">{BILL_TYPES[l.billType]}</span>
            <span>{monthText(l.month)}</span>
            <span className="r-strong r-date">{formatPaisa(l.amountPaisa)}</span>
          </div>
        ))}
      </div>
      <div className="r-bottom">
        <div className="r-bottom-main">
          <div>
            Paid by: <span className="r-strong">{PAYMENT_METHOD_LABELS[booking.payment.method]}</span>
            {booking.payment.reference && <> (ref {booking.payment.reference})</>}
          </div>
          <div>
            Served by: <span className="r-strong">{booking.staffName}</span>
          </div>
        </div>
        <div className="r-total">
          <span className="r-label">Total paid</span>
          <span className="r-total-amount">{formatPaisa(booking.totalPaisa)}</span>
        </div>
      </div>
      <div className="r-foot">
        <div className="r-center r-address">
          {addressLines(booking.campus).map((line) => (
            <div key={line}>{line}</div>
          ))}
        </div>
      </div>
    </section>
  );
}

export default function CanteenReceipt({ booking }) {
  return (
    <div className="receipt receipt-tidy">
      <Copy booking={booking} label="Canteen copy" />
      <div className="r-cut" role="presentation">
        cut here
      </div>
      <Copy booking={booking} label="Office copy" />
    </div>
  );
}
