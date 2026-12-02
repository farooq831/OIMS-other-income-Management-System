import {
  PAYMENT_METHOD_LABELS,
  REFUND_NOTICE,
  formatDateTime,
  formatPaisa,
  fullBookPriceText,
  receiptCampus,
  receiptExtraPayments,
  receiptNumber,
  receiptTotalPaid,
} from '@skans/shared';
import logo from '../assets/vu-logo.png?inline';

// One copy of the receipt. The sheet holds two: one for the student and one for the office.
function Copy({ order, label }) {
  const campus = receiptCampus(order.campus);
  const payment = order.payments[0];
  return (
    <section className="r-copy">
      <div className="r-head">
        <img className="r-logo" src={logo} alt="Virtual University" />
        <div className="r-head-text">
          <div className="r-title">
            {campus.name}
            {campus.vuCode && ` (${campus.vuCode})`}
          </div>
          {campus.phones.length > 0 && <div className="r-tel">Tel: {campus.phones.join(', ')}</div>}
        </div>
        <div className="r-copy-label">{label}</div>
      </div>
      <div className="r-banner">Book&rsquo;s Receipt</div>
      <div className="r-meta">
        <div>
          <span className="r-label">Receipt no.</span>
          <span className="r-number">{receiptNumber(order.orderNumber)}</span>
        </div>
        <div className="r-right">
          <span className="r-label">Date</span>
          <span className="r-strong">{formatDateTime(order.createdAt)}</span>
        </div>
      </div>
      <div className="r-student">
        <div>
          <span className="r-label">VU ID</span>
          <span className="r-strong">{order.student.vuId}</span>
        </div>
        <div>
          <span className="r-label">Student name</span>
          <span className="r-strong">{order.student.name}</span>
        </div>
        {order.student.phone && (
          <div>
            <span className="r-label">Phone</span>
            <span className="r-strong">{order.student.phone}</span>
          </div>
        )}
      </div>
      <div className="r-books">
        <span className="r-label">Books</span>
        {order.lines.map((l, i) => (
          <div key={l.id} className="r-line">
            {order.lines.length > 1 && `${i + 1}. `}
            <span className="r-strong">{l.courseCode}</span>
            {l.title && <> &ndash; {l.title}</>}
            {fullBookPriceText(l) && <> {fullBookPriceText(l)}</>}
          </div>
        ))}
      </div>
      <div className="r-bottom">
        <div className="r-bottom-main">
          {payment && (
            <div>
              Paid by: <span className="r-strong">{PAYMENT_METHOD_LABELS[payment.method]}</span>
              {payment.reference && <> (ref {payment.reference})</>}
            </div>
          )}
          {receiptExtraPayments(order).map((text, i) => (
            <div key={i}>Also paid: {text}</div>
          ))}
          <div>
            Served by: <span className="r-strong">{order.staffName}</span>
          </div>
        </div>
        <div className="r-total">
          <span className="r-label">Total paid</span>
          <span className="r-total-amount">{formatPaisa(receiptTotalPaid(order))}</span>
        </div>
      </div>
      <div className="r-foot">
        <div className="r-center r-strong">{REFUND_NOTICE}</div>
        {campus.addressLines.length > 0 && (
          <div className="r-center r-address">
            {campus.addressLines.map((line) => (
              <div key={line}>{line}</div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

export default function Receipt({ order }) {
  return (
    <div className="receipt">
      <Copy order={order} label="Student copy" />
      <div className="r-cut" role="presentation">
        cut here
      </div>
      <Copy order={order} label="Office copy" />
    </div>
  );
}
