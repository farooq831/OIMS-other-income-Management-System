import { PAYMENT_METHOD_LABELS, formatDateTime, formatPaisa } from '@skans/shared';
import logo from '../assets/skans-logo.png?inline';

// Scrap sale receipt: the buyer's name and each item with its price, then the total. Same C5 sheet as the other receipts (a buyer copy and an office copy).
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
      <div className="r-banner">Scrap Sale Receipt</div>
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
          <span className="r-label">Buyer</span>
          <span className="r-strong">{booking.buyer.name}</span>
        </div>
      </div>
      <div className="r-papers r-papers--items">
        <div className="r-papers-head">
          <span>No.</span>
          <span>Item</span>
          <span>Price</span>
        </div>
        {booking.lines.map((l) => (
          <div key={l.lineNo} className="r-papers-row">
            <span className="r-strong">{l.lineNo}</span>
            <span>{l.itemName}</span>
            <span className="r-strong r-date">{formatPaisa(l.amountPaisa)}</span>
          </div>
        ))}
      </div>{' '}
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

export default function ScrapReceipt({ booking }) {
  return (
    <div className={`receipt receipt-tidy ${booking.lines.length > 3 ? 'receipt-compact' : ''}`}>
      <Copy booking={booking} label="Buyer copy" />
      <div className="r-cut" role="presentation">
        cut here
      </div>
      <Copy booking={booking} label="Office copy" />
    </div>
  );
}
