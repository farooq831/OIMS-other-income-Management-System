// npm run seed:demo — fills PRACTICE data (fake students, books, orders for both campuses).
// It lives in the "demo" area of the TEST database (skans_booking_test), never in the real one.
// Running it again wipes and recreates the practice data. Remove it with: npm run demo:clear
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PAYMENT_METHODS, ROLES } from '@skans/shared';
import { config } from '../src/config.js';
import { createDb, dropSchema, migrateLatest } from '../src/db/knex.js';
import { hashPassword } from '../src/services/auth.js';
import { importCourseCodes } from '../src/services/courseCodes.js';
import { createAccountingService } from '../src/services/accounting.js';
import { createOrderService } from '../src/services/orders.js';
import { createVendorFlowService } from '../src/services/vendorFlow.js';
import { fail, projectRoot } from './lib.js';

const DEMO_PASSWORD = 'Skans@123';
const DEMO_USERS = [
  { username: 'zitm.admin', fullName: 'Sana Tariq', role: ROLES.CAMPUS_ADMIN, campus: 'ZITM' },
  { username: 'zitm.staff1', fullName: 'Bilal Ahmed', role: ROLES.STAFF, campus: 'ZITM' },
  { username: 'zitm.staff2', fullName: 'Hina Javed', role: ROLES.STAFF, campus: 'ZITM' },
  { username: 'uihs.admin', fullName: 'Usman Raza', role: ROLES.CAMPUS_ADMIN, campus: 'UIHS' },
  { username: 'uihs.staff1', fullName: 'Ayesha Noor', role: ROLES.STAFF, campus: 'UIHS' },
  { username: 'accountant', fullName: 'Kamran Saleem', role: ROLES.ACCOUNTANT, campus: null },
  { username: 'master', fullName: 'Master Account', role: ROLES.MASTER, campus: null },
];
const BOOKS = [
  ['CS101', 'Introduction to Computing'],
  ['CS201', 'Introduction to Programming'],
  ['CS304', 'Object Oriented Programming'],
  ['CS302', 'Digital Logic Design'],
  ['ENG101', 'English Comprehension'],
  ['ENG201', 'Business and Technical English Writing'],
  ['MTH101', 'Calculus and Analytical Geometry'],
  ['MTH202', 'Discrete Mathematics'],
  ['MGT101', 'Financial Accounting'],
  ['MGT201', 'Financial Management'],
  ['ECO401', 'Economics'],
  ['PAK301', 'Pakistan Studies'],
  ['ISL201', 'Islamic Studies'],
  ['STA301', 'Statistics and Probability'],
  ['PSY101', 'Introduction to Psychology'],
  ['SOC101', 'Introduction to Sociology'],
  ['MCM301', 'Communication Skills'],
  ['EDU301', 'General Methods of Teaching'],
];
const FIRST = [
  'Ali',
  'Fatima',
  'Hamza',
  'Zainab',
  'Ahmed',
  'Maryam',
  'Usama',
  'Areeba',
  'Hassan',
  'Iqra',
  'Saad',
  'Mahnoor',
  'Talha',
  'Khadija',
  'Fahad',
  'Noor',
  'Danish',
  'Rabia',
  'Imran',
  'Sidra',
];
const LAST = ['Khan', 'Malik', 'Butt', 'Sheikh', 'Qureshi', 'Chaudhry', 'Mirza', 'Abbasi', 'Siddiqui', 'Raza'];
// A valid 1x1 white PNG, used as the "bank transfer screenshot" in practice data.
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);

// Small fixed-seed random generator so the practice data is the same every time.
let seed = 20261030;
const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
const pick = (list) => list[Math.floor(rand() * list.length)];

// --empty: only the campuses, one admin and one staff member per campus, the accountant and the
// course codes. No fake students or orders, so the owner can test with their own entries.
const EMPTY = process.argv.includes('--empty');

async function seedDemo(db) {
  const campuses = {};
  for (const [code, name] of [
    ['ZITM', 'SKANS ZITM Campus'],
    ['UIHS', 'SKANS UIHS Campus'],
  ]) {
    [campuses[code]] = await db('campuses').insert({ code, name }).returning('*');
  }
  const hash = await hashPassword(DEMO_PASSWORD);
  const users = {};
  for (const u of EMPTY ? DEMO_USERS.filter((x) => x.username !== 'zitm.staff2') : DEMO_USERS) {
    const [row] = await db('users')
      .insert({
        username: u.username,
        full_name: u.fullName,
        role: u.role,
        campus_id: u.campus ? campuses[u.campus].id : null,
        // Staff belong to the team of the admin of their campus (the admin is listed first).
        ...(u.role === ROLES.STAFF && {
          team_id: users[DEMO_USERS.find((a) => a.role === ROLES.CAMPUS_ADMIN && a.campus === u.campus).username].id,
        }),
        password_hash: hash,
        must_change_password: false,
      })
      .returning('*');
    if (u.role !== 'master') await db('user_modules').insert({ user_id: row.id, module_key: 'books' });
    users[u.username] = {
      id: row.id,
      username: row.username,
      fullName: row.full_name,
      role: row.role,
      campusId: row.campus_id,
      teamId: row.team_id,
      campusCode: u.campus,
    };
  }
  const codes = await importCourseCodes(db, path.join(projectRoot, 'Course codes.xlsx'));
  if (EMPTY) return { users: Object.keys(users).length, students: 0, orders: 0, courseCodes: codes.imported };

  const students = Array.from({ length: 40 }, (_, i) => ({
    vuId: `${i % 3 === 0 ? 'MC' : 'BC'}${String(230400000 + i * 7919).padStart(9, '0')}`,
    name: `${pick(FIRST)} ${pick(LAST)}`,
    phone: `03${pick(['00', '01', '21', '33', '45'])}${String(1000000 + Math.floor(rand() * 8999999))}`,
  }));

  const orders = createOrderService(db);
  const counterStaff = ['zitm.staff1', 'zitm.staff2', 'zitm.admin', 'uihs.staff1', 'uihs.admin'];
  let created = 0;
  for (let i = 0; i < 90; i++) {
    const user = users[pick(counterStaff)];
    const req = { user, ip: '127.0.0.1', get: () => '' };
    const lineCount = rand() < 0.7 ? 1 : 2;
    const lines = Array.from({ length: lineCount }, () => {
      const [courseCode, title] = pick(BOOKS);
      const start = 1 + Math.floor(rand() * 40);
      const pageRanges =
        rand() < 0.5 ? `1-${80 + Math.floor(rand() * 200)}` : `${start}-${start + 20}, ${start + 40}-${start + 55}`;
      return { courseCode, title, pageRanges };
    });
    const transfer = rand() < 0.3;
    const payment = transfer
      ? { method: PAYMENT_METHODS.BANK_TRANSFER, reference: `TRX${String(900000 + i * 37)}` }
      : { method: PAYMENT_METHODS.CASH };
    const { orderId } = await orders.createOrder(
      req,
      { idempotencyKey: crypto.randomUUID(), student: students[Math.floor(rand() * students.length)], lines, payment },
      transfer ? { buffer: TINY_PNG } : undefined,
    );
    // Spread the practice orders over the last 40 days (so last month has some too).
    const minutesAgo = Math.floor(rand() * 40 * 24 * 60);
    await db.raw(
      "UPDATE orders SET created_at = now() - (? * interval '1 minute'), updated_at = now() - (? * interval '1 minute') WHERE id = ?",
      [minutesAgo, minutesAgo, orderId],
    );
    await db.raw("UPDATE payments SET received_at = now() - (? * interval '1 minute') WHERE order_id = ?", [
      minutesAgo,
      orderId,
    ]);
    created += 1;
  }
  await runPracticeWorkflow(db, users);
  return { users: DEMO_USERS.length, students: students.length, orders: created, courseCodes: codes.imported };
}

// Moves the practice orders along so every screen has something to show: pickups, deliveries,
// handovers, checked payments, cash handed over Uses the real services.
async function runPracticeWorkflow(db, users) {
  const reqFor = (username) => ({ user: users[username], ip: '127.0.0.1', get: () => '' });
  const flow = createVendorFlowService(db);
  const lineIdsOlderThan = (campusId, days) =>
    db('order_lines as l')
      .join('orders as o', 'o.id', 'l.order_id')
      .where({ 'o.campus_id': campusId, 'l.line_status': 'booked' })
      .whereRaw("o.created_at < now() - (? * interval '1 day')", [days])
      .pluck('l.id');

  for (const counter of ['zitm.staff1', 'uihs.staff1']) {
    const req = reqFor(counter);
    const campusId = users[counter].campusId;
    for (const [days, deliveredShare] of [
      [15, 1],
      [4, 0.7],
    ]) {
      const ids = await lineIdsOlderThan(campusId, days);
      if (!ids.length) continue;
      const pickupId = await flow.createPickup(req, { vendorPerson: 'Aslam (printer)', notes: '', lineIds: ids });
      await db('vendor_pickups')
        .where({ id: pickupId })
        .update({ picked_up_at: db.raw("now() - (? * interval '1 day')", [days]) });
      const delivered = ids.filter(() => rand() < deliveredShare);
      if (delivered.length) await flow.markDelivered(req, { lineIds: delivered });
    }
    // Received a few days after the order; most students have collected theirs.
    await db.raw(
      `UPDATE order_lines l SET delivered_at = least(o.created_at + interval '3 days', now())
       FROM orders o WHERE o.id = l.order_id AND o.campus_id = ? AND l.delivered_at IS NOT NULL`,
      [campusId],
    );
    const ready = await db('order_lines as l')
      .join('orders as o', 'o.id', 'l.order_id')
      .where({ 'o.campus_id': campusId, 'l.line_status': 'delivered' })
      .distinct('l.order_id')
      .pluck('l.order_id');
    for (const orderId of ready.filter(() => rand() < 0.6)) await flow.handOver(req, orderId, {});
    await db.raw(
      `UPDATE order_lines SET handed_at = least(delivered_at + interval '1 day', now())
       WHERE handed_at IS NOT NULL AND order_id IN (SELECT id FROM orders WHERE campus_id = ?)`,
      [campusId],
    );
  }

  // The accountant has checked most transfers and collected older cash from one staff member.
  const accounting = createAccountingService(db);
  const accountant = reqFor('accountant');
  const transfers = await db('payments').where({ method: 'bank_transfer' }).orderBy('received_at').pluck('id');
  // Every payment is saved as checked by the person who took it; one transfer shows a problem as an example.
  if (transfers.length)
    await accounting.verifyPayment(accountant, transfers[0], {
      decision: 'rejected',
      note: 'Not in the bank statement yet',
    });
  const oldCash = await db('payments')
    .where({ method: 'cash', received_by: users['zitm.staff1'].id })
    .whereNull('cash_handover_id')
    .whereRaw("received_at < now() - interval '7 days'")
    .pluck('id');
  if (oldCash.length) {
    await accounting.recordHandover(accountant, {
      staffId: users['zitm.staff1'].id,
      paymentIds: oldCash,
      note: 'Weekly collection',
    });
  }
}

try {
  if (!config.demo) throw new Error('Run this with: npm run seed:demo');
  await dropSchema('demo');
  await fs.rm(config.uploadDir, { recursive: true, force: true });
  await migrateLatest('demo');
  const db = createDb({ role: 'migrator', schema: 'demo' });
  try {
    const r = await seedDemo(db);
    console.log(`Practice data ready in ${config.db.database} (schema "demo"):`);
    console.log(
      `  ${r.users} practice accounts, ${r.students} students, ${r.orders} orders, ${r.courseCodes} course codes.`,
    );
    console.log('\nStart it with: npm run dev:demo   then open http://localhost:5173');
    if (EMPTY) console.log('No orders yet: everything you see is what you enter yourself.');
    console.log('Sign in as zitm.admin, zitm.staff1, uihs.admin, uihs.staff1 or accountant');
    console.log(`Password for all practice accounts: ${DEMO_PASSWORD}`);
  } finally {
    await db.destroy();
  }
} catch (err) {
  fail(err);
}
