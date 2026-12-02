import { formatPaisa, multiplyPaisa } from './money.js';
import { roundUpToStep } from './pricing.js';

// "CS101 — Introduction to Programming", or just "CS101" for a book without a title.
export const bookName = (book) => (book.title ? `${book.courseCode} — ${book.title}` : book.courseCode);

// The student's receipt shows only the running number: "ZITM-000061" -> "000061".
export const receiptNumber = (orderNumber) => orderNumber.slice(orderNumber.lastIndexOf('-') + 1);

// The price of the complete book (all its pages at the rate of this order, rounded up to a whole Rs 10),
// so the student can compare it with what was paid. Empty when the book's size is not known.
export const fullBookPriceText = (line) =>
  line.bookTotalPages && line.studentRatePaisa
    ? `(Full book: ${formatPaisa(roundUpToStep(multiplyPaisa(line.bookTotalPages, line.studentRatePaisa)))})`
    : '';

// Wording shared by the printed receipt and the PDF receipt.
export function receiptLineText(line) {
  if (line.override) return `${line.pageCount} pages (special price)`;
  return `${line.pageCount} pages x ${formatPaisa(line.studentRatePaisa)}`;
}

// Everything the student has paid on this order (the order itself plus any reprint charges).
export const receiptTotalPaid = (order) => order.payments.reduce((sum, p) => sum + p.amountPaisa, 0);

const PURPOSE_TEXT = { extra_pages: 'extra pages' };

// Payments after the first one, e.g. "Rs 20.00 cash (extra pages)".
export const receiptExtraPayments = (order) =>
  order.payments.slice(1).map((p) => `${formatPaisa(p.amountPaisa)} cash (${PURPOSE_TEXT[p.purpose] ?? 'extra'})`);
