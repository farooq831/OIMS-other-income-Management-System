import { PAYMENT_METHOD_LABELS, REFUND_NOTICE, formatDate, formatDateTime, formatPaisa } from '@skans/shared';
import logo from '../assets/skans-logo.png?inline';

// CBE Unfreeze Paper receipt: ACCA registration number, student name and each paper with the date of its next paper,
// with the amount paid. Same C5 sheet as the other receipts (a student copy and an office copy).
const addressLines = (campus) => (campus.address ?? '').split(/\r?\n/).filter(Boolean);

function Copy({ booking, label }) {
  // The date of the next paper is optional: its column appears only when a paper has a date.
  const withDates = booking.lines.some((l) => l.nextDate);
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
      <div className="r-banner">CBE Unfreeze Paper Receipt</div>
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
          <span className="r-label">ACCA reg. no.</span>
          <span className="r-strong">{booking.student.regNo}</span>
        </div>
        <div>
          <span className="r-label">Student name</span>
          <span className="r-strong">{booking.student.name}</span>
        </div>
      </div>
      <div className={`r-papers ${withDates ? 'r-papers--date' : 'r-papers--code'}`}>
        <div className="r-papers-head">
          <span>Code</span>
          <span>Paper</span>
          {withDates && <span>Next paper date</span>}
        </div>
        {booking.lines.map((l) => (
          <div key={l.paperId} className="r-papers-row">
            <span className="r-strong">{l.paperCode}</span>
            <span>{l.paperName}</span>
            {withDates && (
              <span className="r-strong r-date">{l.nextDate ? formatDate(`${l.nextDate}T12:00:00+05:00`) : ''}</span>
            )}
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
        <div className="r-center r-strong">{REFUND_NOTICE}</div>
        <div className="r-center r-address">
          {addressLines(booking.campus).map((line) => (
            <div key={line}>{line}</div>
          ))}
        </div>
      </div>
    </section>
  );
}

export default function CbeReceipt({ booking }) {
  return (
    <div className="receipt receipt-tidy">
      <Copy booking={booking} label="Student copy" />
      <div className="r-cut" role="presentation">
        cut here
      </div>
      <Copy booking={booking} label="Office copy" />
    </div>
  );
}
