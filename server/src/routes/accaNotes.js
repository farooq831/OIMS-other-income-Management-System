import fs from 'node:fs';
import { Router } from 'express';
import {
  ROLES,
  accaPaperSchema,
  createAccaBookingSchema,
  deleteOrderSchema,
  editAccaBookingSchema,
  mobileSchema,
  searchSchema,
} from '@skans/shared';
import { badRequest } from '../errors.js';
import { requireRole } from '../middleware/scope.js';
import { parseId, validate } from '../middleware/validate.js';
import { createAccaBookingExportService } from '../services/accaBookingExport.js';
import { createAccaNotesService } from '../services/accaNotes.js';
import { accaReceiptPdf } from '../services/accaReceiptPdf.js';
import { proofPath, proofUpload } from '../services/uploads.js';

const BOOKING_NOT_FOUND = 'We could not find that sale.';
const PAPER_NOT_FOUND = 'We could not find that notes item.';
const counterRoles = requireRole(ROLES.STAFF, ROLES.CAMPUS_ADMIN);
const admin = requireRole(ROLES.CAMPUS_ADMIN);

// Mounted under /acca (module "acca"). Papers belong to a campus admin's team.
export function accaNotesRoutes({ db }) {
  const router = Router();
  const acca = createAccaNotesService(db);
  const downloads = createAccaBookingExportService(acca);

  router.get('/papers', counterRoles, async (req, res) => {
    res.json({ items: await acca.listPapers(req.user, { all: req.query.all === '1' }) });
  });
  // The deleted notes and sales (admin only), for audit. Before the '/:id' routes.
  router.get('/papers/deleted', admin, async (req, res) => {
    res.json({ items: await acca.listDeletedPapers(req.user) });
  });
  router.get('/bookings/deleted', async (req, res) => {
    res.json(await acca.listDeletedBookings(req.user, validate(searchSchema, req.query)));
  });
  router.post('/papers', admin, async (req, res) => {
    res.status(201).json({ paper: await acca.savePaper(req, validate(accaPaperSchema, req.body)) });
  });
  router.put('/papers/:id', admin, async (req, res) => {
    const id = parseId(req.params.id, PAPER_NOT_FOUND);
    res.json({ paper: await acca.savePaper(req, validate(accaPaperSchema, req.body), id) });
  });
  router.delete('/papers/:id', admin, async (req, res) => {
    await acca.deletePaper(req, parseId(req.params.id, PAPER_NOT_FOUND));
    res.json({ deleted: true });
  });

  // Accepts JSON, or multipart with a "data" JSON field plus a "proof" picture for bank transfers.
  router.post('/bookings', counterRoles, proofUpload.single('proof'), async (req, res) => {
    let body = req.body;
    if (req.is('multipart/form-data')) {
      try {
        body = JSON.parse(req.body?.data ?? '');
      } catch {
        throw badRequest('The form could not be read. Please reload the page and try again.');
      }
    }
    const { bookingId, replayed } = await acca.createBooking(req, validate(createAccaBookingSchema, body), req.file);
    res.status(replayed ? 200 : 201).json({ booking: await acca.getBooking(req.user, bookingId), replayed });
  });

  router.get('/bookings', async (req, res) => {
    res.json(await acca.listBookings(req.user, validate(searchSchema, req.query)));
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
    res.setHeader('Content-Disposition', 'inline; filename="acca-sales.pdf"');
    (await downloads.pdf(req.user, validate(searchSchema, req.query))).pipe(res);
  });
  router.get('/takers', async (req, res) => {
    res.json({ items: await acca.listTakers(req.user) });
  });

  // A returning student, found by mobile number.
  router.get('/students/lookup', counterRoles, async (req, res) => {
    const mobile = validate(mobileSchema, req.query.mobile ?? '');
    res.json({ student: await acca.lookupStudent(req.user, mobile) });
  });

  router.get('/bookings/:id', async (req, res) => {
    res.json({ booking: await acca.getBooking(req.user, parseId(req.params.id, BOOKING_NOT_FOUND)) });
  });
  router.put('/bookings/:id', counterRoles, async (req, res) => {
    const input = validate(editAccaBookingSchema, req.body);
    res.json({ booking: await acca.editBooking(req, parseId(req.params.id, BOOKING_NOT_FOUND), input) });
  });
  router.delete('/bookings/:id', admin, async (req, res) => {
    await acca.deleteBooking(
      req,
      parseId(req.params.id, BOOKING_NOT_FOUND),
      validate(deleteOrderSchema, req.body ?? {}),
    );
    res.json({ deleted: true });
  });

  router.get('/bookings/:id/receipt.pdf', async (req, res) => {
    const booking = await acca.getBooking(req.user, parseId(req.params.id, BOOKING_NOT_FOUND));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="receipt-${booking.number}.pdf"`);
    accaReceiptPdf(booking).pipe(res);
  });

  // Payment pictures are private: the same team (or the accountant) only.
  router.get('/bookings/:id/proof', async (req, res) => {
    const { file, mime } = await acca.getProof(req.user, parseId(req.params.id, BOOKING_NOT_FOUND));
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, no-store');
    fs.createReadStream(proofPath(file))
      .on('error', () => res.destroy())
      .pipe(res);
  });

  return router;
}
