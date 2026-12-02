import { z } from 'zod';
import {
  MAX_LINES_PER_ORDER,
  MODULE_KEYS,
  MONEY_MODULES,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PAYMENT_METHODS,
} from './constants.js';
import { BANK_REFERENCE_PATTERN } from './reference.js';

const text = (label, max) =>
  z
    .string({ error: `Please enter ${label}.` })
    .trim()
    .min(1, { error: `Please enter ${label}.` })
    .max(max, { error: `${label[0].toUpperCase()}${label.slice(1)} is too long (max ${max} characters).` });

export const usernameSchema = z
  .string({ error: 'Please enter a username.' })
  .trim()
  .toLowerCase()
  .min(3, { error: 'Username must be at least 3 characters.' })
  .max(32, { error: 'Username must be at most 32 characters.' })
  .regex(/^[a-z0-9._-]+$/, { error: 'Username can use only letters, numbers, dot, dash and underscore.' });

export const passwordSchema = z
  .string({ error: 'Please enter a password.' })
  .min(PASSWORD_MIN_LENGTH, { error: `Password must be at least ${PASSWORD_MIN_LENGTH} characters.` })
  .max(PASSWORD_MAX_LENGTH, { error: `Password must be at most ${PASSWORD_MAX_LENGTH} characters.` });

export const fullNameSchema = text('the full name', 80);

export const loginSchema = z.object({
  username: z.string().trim().toLowerCase().min(1, { error: 'Please enter your username.' }).max(64),
  password: z.string().min(1, { error: 'Please enter your password.' }).max(200),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, { error: 'Please enter your current password.' }).max(200),
    newPassword: passwordSchema,
  })
  .refine((v) => v.currentPassword !== v.newPassword, {
    path: ['newPassword'],
    error: 'The new password must be different from the current one.',
  });

// A list of module keys, e.g. ['books']. Duplicates are removed. The server also checks that each
// module exists and is available.
export const moduleKeysSchema = z
  .array(z.enum(MODULE_KEYS, { error: 'Choose a section from the list.' }), {
    error: 'Choose the sections from the list.',
  })
  .max(MODULE_KEYS.length)
  .transform((keys) => [...new Set(keys)]);

export const setModulesSchema = z.object({ modules: moduleKeysSchema });

export const createStaffSchema = z.object({
  username: usernameSchema,
  fullName: fullNameSchema,
  password: passwordSchema,
  modules: moduleKeysSchema.optional(),
});

// What receipts print for a campus: the address (one or two lines) and up to 3 phone numbers.
const phoneLine = z
  .string()
  .trim()
  .regex(/^\+?[0-9][0-9\s-]{5,19}$/, { error: 'A phone number should have digits only, like 0300-1234567.' });
const campusDetails = {
  address: z
    .string({ error: 'Please enter the address.' })
    .trim()
    .min(5, { error: 'Please enter the address.' })
    .max(200, { error: 'The address is too long (max 200 characters).' }),
  phones: z
    .array(phoneLine, { error: 'Please enter at least one phone number.' })
    .min(1, { error: 'Please enter at least one phone number.' })
    .max(3, { error: 'You can enter up to 3 phone numbers.' }),
};
// The master adds a campus. The code (1 to 10 letters or numbers) is used in order numbers and never changes.
export const createCampusSchema = z.object({
  code: z
    .string({ error: 'Please enter the campus code.' })
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{1,10}$/, {
      error: 'The campus code can have letters and numbers only (no spaces), up to 10 characters.',
    }),
  name: text('the campus name', 80),
  ...campusDetails,
});
export const editCampusSchema = z.object({ name: text('the campus name', 80), ...campusDetails });

// The master creates campus admins (with a campus) and accountants (no campus). Never staff, never another master.
export const createAccountSchema = z
  .object({
    role: z.enum(['campus_admin', 'accountant'], { error: 'Choose Campus admin or Accountant.' }),
    campusId: z.coerce.number().int().positive().optional(),
    username: usernameSchema,
    fullName: fullNameSchema,
    password: passwordSchema,
    modules: moduleKeysSchema.optional(),
  })
  .refine((v) => v.role !== 'campus_admin' || v.campusId, {
    path: ['campusId'],
    error: 'Choose the campus of this admin.',
  });

export const editAccountSchema = z.object({ username: usernameSchema, fullName: fullNameSchema });

export const resetPasswordSchema = z.object({
  newPassword: passwordSchema,
  // Optional handover note, for example "Ali took over from Sara on 20 Nov".
  note: z.string().trim().max(300, { error: 'Keep the note under 300 characters.' }).optional(),
});

// ---------- students, books, orders ----------

export const vuIdSchema = z
  .string({ error: 'Please enter the VU ID.' })
  .trim()
  .toUpperCase()
  .min(1, { error: 'Please enter the VU ID.' })
  // Owner decision 5 Nov 2026: no strict format, staff must only enter something (kept short and safe).
  .max(30, { error: 'The VU ID is too long. Please check it.' });

// The phone is optional (owner decision 31 Oct 2026); empty becomes null. When given, it must look like a number.
export const phoneSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s()-]/g, ''))
  .pipe(
    z.string().regex(/^(\+?\d{7,15})?$/, {
      error: 'Phone number should be digits only, like 03001234567 (or leave it empty).',
    }),
  )
  .nullish()
  .transform((v) => v || null);

export const studentSchema = z.object({
  vuId: vuIdSchema,
  name: text('the student name', 80),
  phone: phoneSchema,
});

export const courseCodeSchema = z
  .string({ error: 'Please enter the course code.' })
  .trim()
  .toUpperCase()
  .min(1, { error: 'Please enter the course code.' })
  .max(30, { error: 'Course code is too long.' })
  .regex(/^[A-Z0-9][A-Z0-9 ./-]*$/, { error: 'Course code can use letters, numbers, dot, dash and slash.' });

// The title is optional: a book can be known by its course code alone (saved as an empty title).
export const bookTitleSchema = z
  .string()
  .trim()
  .max(150, { error: 'The book title is too long (max 150 characters).' })
  .nullish()
  .transform((v) => v ?? '');

const paisaSchema = z.int({ error: 'Enter a whole amount.' }).positive({ error: 'The price must be more than zero.' });

export const orderLineSchema = z
  .object({
    courseCode: courseCodeSchema,
    title: bookTitleSchema,
    pageRanges: z.string().trim().min(1, { error: 'Enter the pages, for example 1-10, 25-30.' }).max(500),
    bookTotalPages: z.int().positive().max(100000).nullish(),
    overrideAmountPaisa: paisaSchema.nullish(),
    overrideReason: z.string().trim().max(300).nullish(),
  })
  .refine((l) => l.overrideAmountPaisa == null || (l.overrideReason && l.overrideReason.length >= 3), {
    path: ['overrideReason'],
    error: 'Write the reason for changing the price.',
  });

export const paymentSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal(PAYMENT_METHODS.CASH) }),
  z.object({
    method: z.literal(PAYMENT_METHODS.BANK_TRANSFER),
    // Optional (owner decision 31 Oct 2026). When given it must be unique system-wide; the picture stays required.
    reference: z
      .string()
      .trim()
      .max(60, { error: 'Bank reference is too long.' })
      .nullish()
      .transform((v) => v || null)
      .refine((v) => v == null || v.length >= 3, { error: 'The bank reference number looks too short.' })
      .refine((v) => v == null || BANK_REFERENCE_PATTERN.test(v), {
        error: 'Use only letters, numbers, spaces and - _ . / in the bank reference.',
      }),
  }),
]);

export const createOrderSchema = z.object({
  idempotencyKey: z.uuid({ error: 'Please reload the page and try again.' }),
  student: studentSchema,
  lines: z
    .array(orderLineSchema)
    .min(1, { error: 'Add at least one book.' })
    .max(MAX_LINES_PER_ORDER, { error: `An order can have at most ${MAX_LINES_PER_ORDER} books.` }),
  payment: paymentSchema,
  // The total shown on screen; if the rates changed meanwhile, the server refuses instead of charging another amount.
  expectedTotalPaisa: z.int().positive().nullish(),
});

export const editOrderSchema = z.object({
  student: z.object({ name: text('the student name', 80), phone: phoneSchema }),
  lines: z
    .array(
      z.object({
        id: z.int().positive(),
        courseCode: courseCodeSchema,
        title: bookTitleSchema,
        pageRanges: z.string().trim().min(1).max(500),
        bookTotalPages: z.int().positive().max(100000).nullish(),
      }),
    )
    .min(1),
  reason: z.string().trim().min(3, { error: 'Write why the order is being changed.' }).max(300),
  // Cash taken for extra pages; must match what the server works out, so nobody is charged by mistake.
  extraCashPaisa: z.int().min(0).max(100_000_000).optional().default(0),
});

// A campus admin deletes an order that has not gone to the vendor; the reason is kept in the locked history.
export const deleteOrderSchema = z.object({
  reason: z
    .string({ error: 'Write why the order is being deleted.' })
    .trim()
    .min(3, { error: 'Write why the order is being deleted.' })
    .max(300, { error: 'The reason is too long. Please make it shorter.' }),
});

export const ratesSchema = z
  .object({
    studentRatePaisa: z
      .int({ error: 'Enter the student price per page.' })
      .positive({ error: 'The student price must be more than zero.' })
      .max(100_000, { error: 'The student price is too high.' }),
    vendorRatePaisa: z
      .int({ error: 'Enter the vendor rate per page.' })
      .positive({ error: 'The vendor rate must be more than zero.' })
      .max(100_000, { error: 'The vendor rate is too high.' }),
  })
  .refine((r) => r.studentRatePaisa >= r.vendorRatePaisa, {
    path: ['studentRatePaisa'],
    error: 'The student price cannot be lower than the vendor rate.',
  });

// ---------- vendor flow (Phase 3) ----------

const lineIds = z
  .array(z.int().positive(), { error: 'Choose at least one book.' })
  .min(1, { error: 'Choose at least one book.' })
  .max(1000, { error: 'Too many books at once. Please do it in smaller parts.' });

export const createPickupSchema = z.object({
  vendorPerson: text('the name of the vendor person', 80),
  notes: z.string().trim().max(300).optional().default(''),
  lineIds,
});

export const lineIdsSchema = z.object({ lineIds });
export const handOverSchema = z.object({ lineIds: lineIds.optional() });

// ---------- accountant (Phase 4) ----------

// Which module's money a page shows. Left out = the person's own module (Book Sales first).
export const moneyModuleSchema = z.enum(MONEY_MODULES, { error: 'Choose a section.' }).optional();
export const moduleQuerySchema = z.object({ module: moneyModuleSchema });

export const cashHandoverSchema = z.object({
  staffId: z.int().positive(),
  paymentIds: z.array(z.int().positive()).min(1, { error: 'Choose at least one payment.' }).max(5000),
  note: z.string().trim().max(300).optional().default(''),
});

// ---------- deposits: campus sales sent to the accounts office ----------

export const submitDepositSchema = z.object({
  module: moneyModuleSchema,
  days: z
    .array(z.iso.date({ error: 'Choose valid days.' }))
    .min(1, { error: 'Choose at least one day.' })
    .max(62),
  receipts: z
    .array(
      z.object({
        kind: z.enum(['bank_deposit', 'transfer'], { error: 'Choose the kind of receipt.' }),
        amountPaisa: z
          .int({ error: 'Enter the amount of this receipt.' })
          .positive({ error: 'Enter the amount of this receipt.' }),
        reference: z.string().trim().max(60).optional().default(''),
      }),
    )
    .min(1, { error: 'Add at least one receipt.' })
    .max(5, { error: 'You can add up to 5 receipts at a time.' }),
  note: z.string().trim().max(300).optional().default(''),
});

export const reviewDepositSchema = z
  .object({
    decision: z.enum(['approved', 'rejected'], { error: 'Choose "Approve" or "Send back".' }),
    note: z.string().trim().max(300).optional().default(''),
  })
  .refine((v) => v.decision !== 'rejected' || v.note.length >= 3, {
    path: ['note'],
    error: 'Write why it is sent back.',
  });

export const depositListSchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected', 'all']).optional().default('all'),
  module: moneyModuleSchema,
  campusId: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).max(10000).optional().default(1),
  pageSize: z.coerce.number().int().min(5).max(100).optional().default(15),
});

export const depositDaysSchema = z.object({
  module: moneyModuleSchema,
  campusId: z.coerce.number().int().positive().optional(),
});

// Which days a deposit download covers: money still to send, waiting for accounts, cleared, or all.
export const depositExportSchema = z.object({
  module: moneyModuleSchema,
  campusId: z.coerce.number().int().positive().optional(),
  state: z.enum(['due', 'pending', 'cleared', 'all']).default('all'),
});

// ---------- reprints and vendor account (Phase 5) ----------

export const monthSchema = z
  .string({ error: 'Choose a month.' })
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, { error: 'Choose a month.' });

export const createStatementSchema = z.object({ month: monthSchema });

export const receivedListSchema = z.object({
  campusId: z.coerce.number().int().positive().optional(),
  staffId: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).max(10000).optional().default(1),
  pageSize: z.coerce.number().int().min(5).max(100).optional().default(25),
});

export const vendorPaymentSchema = z.object({
  amountPaisa: z
    .int({ error: 'Enter the amount paid.' })
    .positive({ error: 'Enter the amount paid.' })
    .max(10_000_000_000),
  method: z.enum(['cash', 'bank_transfer', 'cheque'], { error: 'Choose how the vendor was paid.' }),
  reference: z.string().trim().max(60).optional().default(''),
  note: z.string().trim().max(300).optional().default(''),
});

// ---------- reports (Phase 6) ----------

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Choose a date.' });
export const reportRangeSchema = z
  .object({
    from: day.optional(),
    to: day.optional(),
    module: moneyModuleSchema,
    campusId: z.coerce.number().int().positive().optional(),
  })
  .refine((r) => !r.from || !r.to || r.from <= r.to, {
    path: ['to'],
    error: 'The end date must be after the start date.',
  })
  .refine((r) => !r.from || !r.to || (Date.parse(r.to) - Date.parse(r.from)) / 86_400_000 <= 366, {
    path: ['to'],
    error: 'Choose at most one year.',
  });

export const mergeBooksSchema = z.object({
  fromBookId: z.int().positive(),
  intoBookId: z.int().positive(),
});

export const editBookSchema = z.object({
  courseCode: courseCodeSchema,
  title: bookTitleSchema,
  // Owner decision 5 Nov 2026: the campus admin must always give the pages in the book (the receipt shows the full book price).
  totalPages: z
    .int({ error: 'Please enter the pages in the book, for example 320.' })
    .positive({ error: 'Pages in book must be more than zero.' })
    .max(100000, { error: 'Pages in book is too large.' }),
});

// Deleting a book that is already on orders needs the correct book to move those orders to.
export const deleteBookSchema = z.object({ moveToBookId: z.int().positive().nullish() });

// ---------- short courses (module: short) ----------

const rupeePaisa = (label) =>
  z
    .int({ error: `Enter ${label} as a whole amount.` })
    .positive({ error: `${label[0].toUpperCase()}${label.slice(1)} must be more than zero.` })
    .max(100_000_000, { error: `${label[0].toUpperCase()}${label.slice(1)} is too large.` });

// Admin adds or changes a course. The approved discount is optional and is a fixed amount off the price.
export const shortCourseSchema = z
  .object({
    name: text('the course name', 100),
    pricePaisa: rupeePaisa('the price'),
    discountPaisa: rupeePaisa('the discount').nullish(),
    active: z.boolean().optional().default(true),
  })
  .refine((c) => c.discountPaisa == null || c.discountPaisa < c.pricePaisa, {
    path: ['discountPaisa'],
    error: 'The discount must be less than the price.',
  });

// A mobile number as a lookup key (when one is typed). Short courses and ACCA notes use optionalMobileSchema.
export const mobileSchema = z
  .string({ error: 'Please enter the mobile number.' })
  .trim()
  .transform((v) => v.replace(/[\s()-]/g, ''))
  .pipe(z.string().regex(/^\+?\d{7,15}$/, { error: 'Mobile number should be digits only, like 03001234567.' }));

const dobSchema = z.iso
  .date({ error: 'Choose the date of birth.' })
  .refine((d) => d >= '1920-01-01' && d <= new Date().toISOString().slice(0, 10), {
    error: 'Please check the date of birth.',
  });

// Short courses and ACCA notes: some students do not share a mobile number, so it may be left empty (saved as ''). A number that is
// typed must still look like one.
export const optionalMobileSchema = z
  .string()
  .trim()
  .optional()
  .default('')
  .transform((v) => v.replace(/[\s()-]/g, ''))
  .pipe(z.string().regex(/^(\+?\d{7,15})?$/, { error: 'Mobile number should be digits only, like 03001234567.' }));

export const shortStudentSchema = z.object({
  name: text('the student name', 80),
  fatherName: text("the father's name", 80),
  dob: dobSchema,
  mobile: optionalMobileSchema,
  address: text('the address', 250),
});

export const createShortBookingSchema = z.object({
  idempotencyKey: z.uuid({ error: 'Please reload the page and try again.' }),
  student: shortStudentSchema,
  // One or more courses on the same receipt; each line may take the course's approved discount.
  lines: z
    .array(
      z.object({
        courseId: z.int({ error: 'Choose the short course.' }).positive({ error: 'Choose the short course.' }),
        applyDiscount: z.boolean().optional().default(false),
      }),
    )
    .min(1, { error: 'Add at least one course.' })
    .max(5, { error: 'A booking can have at most 5 courses, so that the receipt fits on one sheet.' }),
  payment: paymentSchema,
  // The amount shown on screen; if the price changed meanwhile the server refuses instead of charging another amount.
  expectedTotalPaisa: z.int().positive().nullish(),
});

// Staff may fix the student's details after payment. The course and the amount never change.
export const editShortBookingSchema = z.object({ student: shortStudentSchema });

// ---------- ACCA notes (module: acca) ----------
// (In the code a "paper" is one item of the notes list: the screens call it "notes".)

// Admin adds or changes a notes item: a name and a fixed price.
export const accaPaperSchema = z.object({
  name: text('the notes name', 100),
  pricePaisa: rupeePaisa('the price'),
  active: z.boolean().optional().default(true),
});

// Notes are also sold to outside customers, so there is no ACCA registration number: the student's name,
// father name and mobile number are all needed (owner, 19 Nov 2026).
export const accaStudentSchema = z.object({
  name: text('the student name', 80),
  fatherName: text("the father's name", 80),
  mobile: optionalMobileSchema,
});

export const createAccaBookingSchema = z.object({
  idempotencyKey: z.uuid({ error: 'Please reload the page and try again.' }),
  student: accaStudentSchema,
  // One or more notes on the same receipt.
  lines: z
    .array(
      z.object({
        paperId: z.int({ error: 'Choose the notes.' }).positive({ error: 'Choose the notes.' }),
      }),
    )
    .min(1, { error: 'Add at least one notes item.' })
    .max(5, { error: 'A sale can have at most 5 notes, so that the receipt fits on one sheet.' }),
  payment: paymentSchema,
  expectedTotalPaisa: z.int().positive().nullish(),
});

// Staff may fix the student's details after payment. The notes and the amount never change.
export const editAccaBookingSchema = z.object({ student: accaStudentSchema });
// ---------- CBE Unfreeze Paper (module: cbe) ----------
// A registration: the ACCA registration number, the student's name and one or more papers, each with the
// date of the student's next paper (owner, 19 Nov 2026). Nothing tracks whether the student attends.

export const cbePaperSchema = z.object({
  code: text('the paper code', 30),
  name: text('the paper name', 100),
  pricePaisa: rupeePaisa('the fee'),
  active: z.boolean().optional().default(true),
});

// The ACCA registration number has no strict format.
export const cbeRegNoSchema = z
  .string({ error: 'Please enter the ACCA registration number.' })
  .trim()
  .min(1, { error: 'Please enter the ACCA registration number.' })
  .max(30, { error: 'The registration number is too long.' })
  .transform((v) => v.replace(/\s+/g, ' ').toUpperCase());

// The warning when the same reg no is registered again for a paper that is already registered.
export const cbeDuplicatesQuerySchema = z.object({
  regNo: cbeRegNoSchema,
  paperIds: z
    .string()
    .regex(/^\d+(,\d+){0,9}$/, { error: 'Choose the papers.' })
    .transform((v) => v.split(',').map(Number)),
});

export const cbeStudentSchema = z.object({
  regNo: cbeRegNoSchema,
  name: text('the student name', 80),
});

export const createCbeBookingSchema = z.object({
  idempotencyKey: z.uuid({ error: 'Please reload the page and try again.' }),
  student: cbeStudentSchema,
  lines: z
    .array(
      z.object({
        paperId: z.int({ error: 'Choose the paper.' }).positive({ error: 'Choose the paper.' }),
        // Optional: the student may not know the date yet.
        nextDate: z.iso.date({ error: 'Choose a valid date for the next paper.' }).nullish(),
      }),
    )
    .min(1, { error: 'Add at least one paper.' })
    .max(5, { error: 'A registration can have at most 5 papers, so that the receipt fits on one sheet.' }),
  payment: paymentSchema,
  expectedTotalPaisa: z.int().positive().nullish(),
});

// Staff may fix the registration number or name after payment. The papers, dates and fee never change.
export const editCbeBookingSchema = z.object({ student: cbeStudentSchema });
// ---------- Canteen (module: canteen) ----------
// The canteen owner pays a rent bill and an electricity bill. Each line has its bill's picture or PDF attached
// (sent as a file next to the JSON, in the same order as the lines). Owner, campus and amounts are typed by staff
// from the bill; the admin keeps the list of canteens (owner name and campus).

export const canteenSchema = z.object({
  ownerName: text('the owner name', 80),
  // The campus is the admin's own (the server fixes it); sending another one is refused.
  campusId: z.int({ error: 'Choose the campus.' }).positive({ error: 'Choose the campus.' }).optional(),
  // The agreed monthly rent is optional: when set, 'Who has paid' can tell a part payment.
  agreedRentPaisa: rupeePaisa('the rent').nullish(),
  active: z.boolean().optional().default(true),
});

// A month such as 2026-11 (a bill is for one month).
const billMonthSchema = z
  .string({ error: 'Choose the month of the bill.' })
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, { error: 'Choose the month of the bill.' })
  .refine((m) => m >= '2020-01', { error: 'Please check the month of the bill.' });

// Which bills were already paid for a month (the warning on the entry screen, and the monthly page).
export const canteenPaidQuerySchema = z.object({
  month: billMonthSchema,
  canteenId: z.coerce.number().int().positive().optional(),
});
export const canteenMonthlyQuerySchema = z.object({ month: billMonthSchema });

export const createCanteenBookingSchema = z.object({
  idempotencyKey: z.uuid({ error: 'Please reload the page and try again.' }),
  canteenId: z.int({ error: 'Choose the canteen.' }).positive({ error: 'Choose the canteen.' }),
  lines: z
    .array(
      z.object({
        billType: z.enum(['rent', 'electricity'], { error: 'Choose rent bill or electricity bill.' }),
        month: billMonthSchema,
        amountPaisa: rupeePaisa('the amount'),
      }),
    )
    .min(1, { error: 'Add at least one bill.' })
    .max(5, { error: 'A receipt can have at most 5 bills, so that it fits on one sheet.' }),
  payment: paymentSchema,
});
// ---------- Scrap Sale (module: scrap) ----------
// The campus sells scrap to a buyer: the buyer's name, one or more items (a name and the price of each) and the PDF of
// the mail attachment (sent as a file next to the JSON). Item names are typed (no list to keep); the price is the
// total price of that item.
export const createScrapBookingSchema = z.object({
  idempotencyKey: z.uuid({ error: 'Please reload the page and try again.' }),
  buyerName: text('the buyer name', 80),
  lines: z
    .array(
      z.object({
        // 50 characters keep an item on one line of the receipt, so that 6 items fit the sheet.
        itemName: text('the item name', 50),
        amountPaisa: rupeePaisa('the price'),
      }),
    )
    .min(1, { error: 'Add at least one item.' })
    .max(6, { error: 'A receipt can have at most 6 items, so that it fits on one sheet.' }),
  payment: paymentSchema,
});

// Item names used before (suggestions while typing).
export const scrapItemsQuerySchema = z.object({ q: z.string().trim().max(60).optional().default('') });
export const searchSchema = z.object({
  q: z.string().trim().max(100).optional().default(''),
  page: z.coerce.number().int().min(1).max(10000).optional().default(1),
  pageSize: z.coerce.number().int().min(5).max(100).optional().default(25),
  mine: z
    .enum(['0', '1'])
    .optional()
    .transform((v) => v === '1'),
  // Narrow the list to one campus (accountant) and/or one person who took the orders.
  campusId: z.coerce.number().int().positive().optional(),
  staffId: z.coerce.number().int().positive().optional(),
  // Order dates (Pakistan days), inclusive.
  from: z.iso.date({ error: 'Choose a valid start date.' }).optional(),
  to: z.iso.date({ error: 'Choose a valid end date.' }).optional(),
});
