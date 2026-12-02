import { PAYMENT_METHOD_LABELS, REFUND_NOTICE, formatDateTime, formatPaisa } from '@skans/shared';
import logo from '../assets/skans-logo.png?inline';

// Short-course receipt: student name, mobile and the course, with the amount paid. Same C5 sheet as the book
// receipt (a student copy and an office copy).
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
      <div className="r-banner">Short Course Receipt</div>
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
          <span className="r-label">Student name</span>
          <span className="r-strong">{booking.student.name}</span>
        </div>
        {booking.student.mobile && (
          <div>
            <span className="r-label">Mobile</span>
            <span className="r-strong">{booking.student.mobile}</span>
          </div>
        )}
      </div>
      <div className="r-papers">
        <div className="r-papers-head">
          <span>No.</span>
          <span>Short course{booking.lines.length > 1 ? 's' : ''}</span>
        </div>
        {booking.lines.map((l, i) => (
          <div key={l.courseId} className="r-papers-row">
            <span className="r-strong">{i + 1}</span>
            <span>{l.courseName}</span>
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

export default function ShortReceipt({ booking }) {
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
