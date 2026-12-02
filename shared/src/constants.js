export const ROLES = Object.freeze({
  CAMPUS_ADMIN: 'campus_admin',
  STAFF: 'staff',
  ACCOUNTANT: 'accountant',
  MASTER: 'master',
  OWNER: 'owner',
});

export const ROLE_LABELS = Object.freeze({
  campus_admin: 'Campus admin',
  staff: 'Staff',
  accountant: 'Accountant',
  master: 'Master',
  owner: 'Owner',
});

// OIMS modules (income types): names, colours and where each one starts. Which modules are built and
// can be given to people is kept in the database table `modules` (column `available`).
export const MODULES = Object.freeze({
  books: {
    key: 'books',
    name: 'Book Sales',
    short: 'Books',
    letter: 'B',
    color: '#0f6f66',
    home: '/new-order',
  },
  acca: {
    key: 'acca',
    name: 'ACCA Notes',
    short: 'ACCA',
    letter: 'A',
    color: '#6d4ac9',
    home: '/acca/new',
  },
  cbe: {
    key: 'cbe',
    name: 'CBE Unfreeze Paper',
    short: 'CBE',
    letter: 'Cb',
    color: '#1d6fd1',
    home: '/cbe/new',
  },
  short: {
    key: 'short',
    name: 'Short Courses',
    short: 'Short',
    letter: 'Sh',
    color: '#d97706',
    home: '/home',
  },
  canteen: {
    key: 'canteen',
    name: 'Canteen',
    short: 'Canteen',
    letter: 'Ca',
    color: '#2f9e44',
    home: '/canteen/new',
  },
  scrap: {
    key: 'scrap',
    name: 'Scrap Sale',
    short: 'Scrap',
    letter: 'Sc',
    color: '#c2410c',
    home: '/scrap/new',
  },
});
export const MODULE_KEYS = Object.freeze(Object.keys(MODULES));
export const BOOKS_MODULE = 'books';
// Modules that take money from students (their payments, deposits and cash go through the accounting pages).
export const MONEY_MODULES = Object.freeze(['books', 'short', 'acca', 'cbe', 'canteen', 'scrap']);

// The papers every CBE Unfreeze Paper admin starts with (owner, 19 Nov 2026): code and name, one fee for all.
// Admins can edit, hide, delete or add papers afterwards.
export const CBE_DEFAULT_FEE_PAISA = 200_000;
export const CBE_DEFAULT_PAPERS = Object.freeze([
  { code: 'LW-GLOBAL/F4', name: 'Corporate and Business Law' },
  { code: 'FA1', name: 'Recording Financial Transactions' },
  { code: 'MA1', name: 'Management Information' },
  { code: 'FA2', name: 'Maintaining Financial Records' },
  { code: 'MA2', name: 'Managing Costs and Finance' },
  { code: 'FBT/F1', name: 'Business and Technology' },
  { code: 'FMA/F2', name: 'Management Accounting' },
  { code: 'FFA/F3', name: 'Financial Accounting' },
  { code: 'LW-ENG/F4', name: 'Corporate and Business Law' },
]);

export const LINE_STATUS = Object.freeze({
  BOOKED: 'booked',
  WITH_VENDOR: 'with_vendor',
  DELIVERED: 'delivered',
  HANDED_OVER: 'handed_over',
});

export const LINE_STATUS_LABELS = Object.freeze({
  booked: 'Booked',
  with_vendor: 'With vendor',
  delivered: 'Ready to collect',
  handed_over: 'Handed to student',
});

export const PAYMENT_METHODS = Object.freeze({
  CASH: 'cash',
  BANK_TRANSFER: 'bank_transfer',
});

export const PAYMENT_METHOD_LABELS = Object.freeze({
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
});

// Receipts a campus admin sends to the accounts office with the campus sales.
export const DEPOSIT_RECEIPT_KINDS = Object.freeze({
  bank_deposit: 'Bank deposit slip',
  transfer: 'Transfer screenshot',
});

export const DEPOSIT_STATUS_LABELS = Object.freeze({
  pending: 'Waiting for accounts',
  approved: 'Approved',
  rejected: 'Sent back',
});

// Receipts are always printed on one C5 sheet (HP 4015n, plain paper): a student copy and an office copy.
// What the receipt shows for each campus is kept here, found by the campus code.
export const CAMPUS_RECEIPT_DETAILS = Object.freeze({
  ZITM: {
    name: 'Virtual University Peshawar Road Campus',
    vuCode: 'PRWP07',
    phones: ['0336-9572033', '051-5490876'],
    addressLines: [
      'Virtual University Peshawar Road Campus Rawalpindi (PRWP07)',
      '304-A, Bangash Plaza, near Marryam Memorial Hospital, Peshawar Road, Rawalpindi',
    ],
  },
  UIHS: {
    name: 'Virtual University Chakri Road Campus',
    vuCode: 'PRWP-17',
    phones: ['0333-5224538', '051-5575083'],
    addressLines: [
      'Virtual University Chakri Road Campus Rawalpindi (PRWP-17)',
      'Opposite SS Model Town, Main Chakri Road, Rawalpindi',
    ],
  },
});

// Heading, phones and address for a receipt. A campus without details falls back to its own name.
export function receiptCampus(campus) {
  const d = CAMPUS_RECEIPT_DETAILS[campus.code];
  return d ?? { name: campus.name, vuCode: null, phones: [], addressLines: [] };
}

// Used only to fill the settings table the first time. The app reads rates from the database.
export const INITIAL_STUDENT_RATE_PAISA = 200;
export const INITIAL_VENDOR_RATE_PAISA = 180;

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 64;

export const PROOF_MAX_BYTES = 5 * 1024 * 1024;
// Canteen: the two kinds of bill the owner pays, and the largest picture or PDF of a bill.
export const BILL_TYPES = Object.freeze({ rent: 'Rent bill', electricity: 'Electricity bill' });
export const BILL_MAX_BYTES = 8 * 1024 * 1024;
export const PROOF_MIME_TYPES = Object.freeze(['image/jpeg', 'image/png']);

export const MAX_LINES_PER_ORDER = 20;
export const MAX_PAGE_NUMBER = 100000;

export const VENDOR_PAYMENT_METHOD_LABELS = Object.freeze({
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  cheque: 'Cheque',
});

export const REFUND_NOTICE = 'Fee once paid shall not be refunded for any reason.';
