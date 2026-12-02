import fs from 'node:fs';
import { Router } from 'express';
import {
  ROLES,
  canteenMonthlyQuerySchema,
  canteenPaidQuerySchema,
  canteenSchema,
  createCanteenBookingSchema,
  deleteOrderSchema,
  searchSchema,
} from '@skans/shared';
import { badRequest } from '../errors.js';
import { requireRole } from '../middleware/scope.js';
import { parseId, validate } from '../middleware/validate.js';
import { createCanteenBookingExportService } from '../services/canteenBookingExport.js';
import { canteenReceiptPdf } from '../services/canteenReceiptPdf.js';
import { createCanteenService } from '../services/canteen.js';
import { billPath, billUpload, proofPath } from '../services/uploads.js';

const BOOKING_NOT_FOUND = 'We could not find that receipt.';
const CANTEEN_NOT_FOUND = 'We could not find that canteen.';
const counterRoles = requireRole(ROLES.STAFF, ROLES.CAMPUS_ADMIN);
const admin = requireRole(ROLES.CAMPUS_ADMIN);

// Mounted under /canteen (module "canteen"). Canteens belong to a campus admin's team.
export function canteenRoutes({ db }) {
  const router = Router();
  const canteen = createCanteenService(db);
  const downloads = createCanteenBookingExportService(canteen);

  router.get('/canteens', counterRoles, async (req, res) => {
    res.json({ items: await canteen.listCanteens(req.user, { all: req.query.all === '1' }) });
  });
  // The deleted canteens and receipts (admin only), for audit.
  router.get('/canteens/deleted', admin, async (req, res) => {
    res.json({ items: await canteen.listDeletedCanteens(req.user) });
  });
  router.get('/bookings/deleted', async (req, res) => {
    res.json(await canteen.listDeletedBookings(req.user, validate(searchSchema, req.query)));
  });
  router.post('/canteens', admin, async (req, res) => {
    res.status(201).json({ canteen: await canteen.saveCanteen(req, validate(canteenSchema, req.body)) });
  });
  router.put('/canteens/:id', admin, async (req, res) => {
    const id = parseId(req.params.id, CANTEEN_NOT_FOUND);
    res.json({ canteen: await canteen.saveCanteen(req, validate(canteenSchema, req.body), id) });
  });
  router.delete('/canteens/:id', admin, async (req, res) => {
    await canteen.deleteCanteen(req, parseId(req.params.id, CANTEEN_NOT_FOUND));
    res.json({ deleted: true });
  });

  // Multipart: a "data" JSON field, one "bills" file per bill line (same order) and, for a bank transfer, a "proof" picture.
  router.post('/bookings', counterRoles, billUpload, async (req, res) => {
    let body;
    try {
      body = JSON.parse(req.body?.data ?? '');
    } catch {
      throw badRequest('The form could not be read. Please reload the page and try again.');
    }
    const files = { bills: req.files?.bills ?? [], proof: req.files?.proof?.[0] ?? null };
    const input = validate(createCanteenBookingSchema, body);
    const { bookingId, replayed } = await canteen.createBooking(req, input, files);
    res.status(replayed ? 200 : 201).json({ booking: await canteen.getBooking(req.user, bookingId), replayed });
  });

  router.get('/bookings', async (req, res) => {
    res.json(await canteen.listBookings(req.user, validate(searchSchema, req.query)));
  });

  // Downloads of the current list and the "Taken by" choices. These must come before '/bookings/:id'.
  router.get('/bookings/export.xlsx', async (req, res) => {
    const { buffer, name } = await downloads.xlsx(req.user, validate(searchSchema, req.query));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(Buffer.from(buffer));
  });
  router.get('/bookings/export.pdf', async (req, res) => {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="canteen-receipts.pdf"');
    (await downloads.pdf(req.user, validate(searchSchema, req.query))).pipe(res);
  });
  // The bills already paid for a month (the warning on the entry screen), and the monthly page for admin and accountant.
  router.get('/paid', counterRoles, async (req, res) => {
    res.json({ items: await canteen.paidLines(req.user, validate(canteenPaidQuerySchema, req.query)) });
  });
  router.get('/monthly', requireRole(ROLES.CAMPUS_ADMIN, ROLES.ACCOUNTANT), async (req, res) => {
    res.json(await canteen.monthly(req.user, validate(canteenMonthlyQuerySchema, req.query)));
  });
  router.get('/takers', async (req, res) => {
    res.json({ items: await canteen.listTakers(req.user) });
  });

  router.get('/bookings/:id', async (req, res) => {
    res.json({ booking: await canteen.getBooking(req.user, parseId(req.params.id, BOOKING_NOT_FOUND)) });
  });
  router.delete('/bookings/:id', admin, async (req, res) => {
    await canteen.deleteBooking(
      req,
      parseId(req.params.id, BOOKING_NOT_FOUND),
      validate(deleteOrderSchema, req.body ?? {}),
    );
    res.json({ deleted: true });
  });

  router.get('/bookings/:id/receipt.pdf', async (req, res) => {
    const booking = await canteen.getBooking(req.user, parseId(req.params.id, BOOKING_NOT_FOUND));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="receipt-${booking.number}.pdf"`);
    canteenReceiptPdf(booking).pipe(res);
  });

  // Bill files and payment pictures are private: the same team (or the accountant) only.
  const send = (res, filePath, mime) => {
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    fs.createReadStream(filePath)
      .on('error', () => res.destroy())
      .pipe(res);
  };
  router.get('/bookings/:id/bills/:lineNo', async (req, res) => {
    const id = parseId(req.params.id, BOOKING_NOT_FOUND);
    const lineNo = parseId(req.params.lineNo, 'We could not find that bill.');
    const { file, mime } = await canteen.getBill(req.user, id, lineNo);
    send(res, billPath(file), mime);
  });
  router.get('/bookings/:id/proof', async (req, res) => {
    const { file, mime } = await canteen.getProof(req.user, parseId(req.params.id, BOOKING_NOT_FOUND));
    send(res, proofPath(file), mime);
  });

  return router;
}
