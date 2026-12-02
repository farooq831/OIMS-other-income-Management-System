import { describe, expect, it } from 'vitest';
import {
  fullBookPriceText,
  receiptExtraPayments,
  receiptLineText,
  receiptNumber,
  receiptTotalPaid,
} from '../src/receiptText.js';
import {
  createOrderSchema,
  deleteBookSchema,
  editBookSchema,
  editOrderSchema,
  orderLineSchema,
  ratesSchema,
  searchSchema,
  studentSchema,
} from '../src/schemas.js';

const firstError = (r) => r.error?.issues[0]?.message;

describe('rates', () => {
  it('accepts sensible rates in whole paisa', () => {
    expect(ratesSchema.safeParse({ studentRatePaisa: 250, vendorRatePaisa: 190 }).success).toBe(true);
    expect(ratesSchema.safeParse({ studentRatePaisa: 180, vendorRatePaisa: 180 }).success).toBe(true);
  });

  it('refuses a student price below the vendor rate, zero or fractions', () => {
    expect(firstError(ratesSchema.safeParse({ studentRatePaisa: 150, vendorRatePaisa: 180 }))).toMatch(
      /cannot be lower than the vendor rate/,
    );
    expect(ratesSchema.safeParse({ studentRatePaisa: 0, vendorRatePaisa: 180 }).success).toBe(false);
    expect(ratesSchema.safeParse({ studentRatePaisa: 200.5, vendorRatePaisa: 180 }).success).toBe(false);
  });
});

describe('order list filters', () => {
  it('reads dates, campus and person from the address', () => {
    const r = searchSchema.parse({ from: '2026-10-01', to: '2026-10-31', campusId: '2', staffId: '7', mine: '0' });
    expect(r).toMatchObject({ from: '2026-10-01', to: '2026-10-31', campusId: 2, staffId: 7, mine: false });
  });

  it('refuses impossible dates and ids', () => {
    expect(searchSchema.safeParse({ from: '2026-13-01' }).success).toBe(false);
    expect(searchSchema.safeParse({ to: '31-10-2026' }).success).toBe(false);
    expect(searchSchema.safeParse({ campusId: '-1' }).success).toBe(false);
    expect(searchSchema.safeParse({ staffId: 'abc' }).success).toBe(false);
  });
});

describe('books', () => {
  it('cleans the course code', () => {
    expect(editBookSchema.parse({ courseCode: ' cs101 ', title: ' Intro ', totalPages: 120 })).toEqual({
      courseCode: 'CS101',
      title: 'Intro',
      totalPages: 120,
    });
  });

  it('the campus admin must give the pages in the book', () => {
    expect(editBookSchema.safeParse({ courseCode: 'CS101', title: 'X' }).success).toBe(false);
    expect(editBookSchema.safeParse({ courseCode: 'CS101', title: 'X', totalPages: null }).success).toBe(false);
    expect(firstError(editBookSchema.safeParse({ courseCode: 'CS101', title: 'X' }))).toMatch(/pages in the book/);
  });

  it('refuses a bad page count or a too-long title', () => {
    expect(editBookSchema.safeParse({ courseCode: 'CS101', title: 'X', totalPages: 0 }).success).toBe(false);
    expect(editBookSchema.safeParse({ courseCode: 'CS101', title: 'X', totalPages: 2.5 }).success).toBe(false);
    expect(
      firstError(editBookSchema.safeParse({ courseCode: 'CS101', title: 'x'.repeat(151), totalPages: 10 })),
    ).toMatch(/too long/);
  });

  it('the title is optional (blank or missing becomes an empty title)', () => {
    expect(editBookSchema.parse({ courseCode: 'CS101', title: '  ', totalPages: 10 }).title).toBe('');
    expect(orderLineSchema.parse({ courseCode: 'cs101', pageRanges: '1-5' }).title).toBe('');
  });

  it('delete accepts no target (unused book) or a target book', () => {
    expect(deleteBookSchema.parse({})).toEqual({});
    expect(deleteBookSchema.parse({ moveToBookId: 5 })).toEqual({ moveToBookId: 5 });
    expect(deleteBookSchema.safeParse({ moveToBookId: 0 }).success).toBe(false);
  });
});

describe('orders', () => {
  const line = { courseCode: 'CS101', title: 'Intro', pageRanges: '1-10' };

  it('a change after payment states the extra cash (default none)', () => {
    const base = { student: { name: 'Ali', phone: '03001234567' }, lines: [{ id: 1, ...line }], reason: 'Fix' };
    expect(editOrderSchema.parse(base).extraCashPaisa).toBe(0);
    expect(editOrderSchema.parse({ ...base, extraCashPaisa: 1000 }).extraCashPaisa).toBe(1000);
    expect(editOrderSchema.safeParse({ ...base, extraCashPaisa: -1 }).success).toBe(false);
    expect(firstError(editOrderSchema.safeParse({ ...base, reason: '' }))).toMatch(/why the order is being changed/);
  });

  it('a new order may carry the total shown on screen', () => {
    const order = {
      idempotencyKey: '7f1d2c8e-4b8a-4c1e-9f3a-1d2e3f4a5b6c',
      student: { vuId: 'bc123456789', name: 'Ali', phone: '0300-123 4567' },
      lines: [line],
      payment: { method: 'cash' },
      expectedTotalPaisa: 2000,
    };
    const r = createOrderSchema.parse(order);
    expect(r.expectedTotalPaisa).toBe(2000);
    expect(r.student).toEqual({ vuId: 'BC123456789', name: 'Ali', phone: '03001234567' });
  });

  it('a special price needs a reason', () => {
    const order = {
      idempotencyKey: '7f1d2c8e-4b8a-4c1e-9f3a-1d2e3f4a5b6c',
      student: { vuId: 'BC123456789', name: 'Ali', phone: '03001234567' },
      lines: [{ ...line, overrideAmountPaisa: 1900 }],
      payment: { method: 'cash' },
    };
    expect(firstError(createOrderSchema.safeParse(order))).toMatch(/reason for changing the price/);
  });

  it('the bank reference is optional, but a given one must not be too short', () => {
    const order = (reference) => ({
      idempotencyKey: '7f1d2c8e-4b8a-4c1e-9f3a-1d2e3f4a5b6c',
      student: { vuId: 'BC123456789', name: 'Ali', phone: '03001234567' },
      lines: [line],
      payment: { method: 'bank_transfer', reference },
    });
    expect(createOrderSchema.parse(order('  ')).payment.reference).toBeNull();
    expect(createOrderSchema.parse(order(undefined)).payment.reference).toBeNull();
    expect(firstError(createOrderSchema.safeParse(order('AB')))).toMatch(/too short/);
  });

  it('the receipt shows the complete book price, rounded up to a whole Rs 10, only when the size is known', () => {
    expect(fullBookPriceText({ bookTotalPages: 500, studentRatePaisa: 200 })).toBe('(Full book: Rs 1,000.00)');
    expect(fullBookPriceText({ bookTotalPages: 55, studentRatePaisa: 200 })).toBe('(Full book: Rs 110.00)');
    expect(fullBookPriceText({ bookTotalPages: 13, studentRatePaisa: 200 })).toBe('(Full book: Rs 30.00)');
    expect(fullBookPriceText({ bookTotalPages: null, studentRatePaisa: 200 })).toBe('');
  });

  it('student details are checked; the phone is optional', () => {
    // The VU ID has no strict format: anything typed is accepted, only an empty one is refused.
    expect(studentSchema.parse({ vuId: ' abc2 ', name: 'A', phone: '03001234567' }).vuId).toBe('ABC2');
    expect(studentSchema.safeParse({ vuId: 'BC 12-x', name: 'A' }).success).toBe(true);
    expect(studentSchema.safeParse({ vuId: '   ', name: 'A' }).success).toBe(false);
    expect(studentSchema.safeParse({ vuId: 'BC123456789', name: 'A', phone: '12' }).success).toBe(false);
    expect(studentSchema.parse({ vuId: 'BC123456789', name: 'A', phone: ' ' }).phone).toBeNull();
    expect(studentSchema.parse({ vuId: 'BC123456789', name: 'A' }).phone).toBeNull();
  });
});

describe('receipt wording', () => {
  it('shows only the running number on the receipt', () => {
    expect(receiptNumber('ZITM-000061')).toBe('000061');
    expect(receiptNumber('UIHS-000007')).toBe('000007');
  });

  const order = {
    payments: [
      { method: 'bank_transfer', amountPaisa: 4000, purpose: 'order' },
      { method: 'cash', amountPaisa: 1000, purpose: 'extra_pages' },
    ],
  };

  it('totals every payment and lists the later ones', () => {
    expect(receiptTotalPaid(order)).toBe(5000);
    expect(receiptExtraPayments(order)).toEqual(['Rs 10.00 cash (extra pages)']);
    expect(receiptExtraPayments({ payments: [order.payments[0]] })).toEqual([]);
  });

  it('describes normal and special-price lines', () => {
    expect(receiptLineText({ pageCount: 10, studentRatePaisa: 200 })).toBe('10 pages x Rs 2.00');
    expect(receiptLineText({ pageCount: 10, override: {} })).toBe('10 pages (special price)');
  });
});
