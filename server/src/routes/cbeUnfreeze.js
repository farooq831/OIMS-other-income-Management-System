import fs from 'node:fs';
import { Router } from 'express';
import {
  ROLES,
  cbePaperSchema,
  createCbeBookingSchema,
  deleteOrderSchema,
  editCbeBookingSchema,
  cbeDuplicatesQuerySchema,
  cbeRegNoSchema,
  searchSchema,
} from '@skans/shared';
import { badRequest } from '../errors.js';
import { requireRole } from '../middleware/scope.js';
import { parseId, validate } from '../middleware/validate.js';
import { createCbeBookingExportService } from '../services/cbeBookingExport.js';
import { createCbeService } from '../services/cbeUnfreeze.js';
import { cbeReceiptPdf } from '../services/cbeReceiptPdf.js';
import { proofPath, proofUpload } from '../services/uploads.js';

const BOOKING_NOT_FOUND = 'We could not find that registration.';
const PAPER_NOT_FOUND = 'We could not find that paper.';
const counterRoles = requireRole(ROLES.STAFF, ROLES.CAMPUS_ADMIN);
const admin = requireRole(ROLES.CAMPUS_ADMIN);

// Mounted under /cbe (module "cbe"). Papers belong to a campus admin's team.
export function cbeRoutes({ db }) {
  const router = Router();
  const cbe = createCbeService(db);
  const downloads = createCbeBookingExportService(cbe);

  router.get('/papers', counterRoles, async (req, res) => {
    res.json({ items: await cbe.listPapers(req.user, { all: req.query.all === '1' }) });
  });
  // The deleted papers (admin only), for audit. Before '/papers/:id'.
  router.get('/papers/deleted', admin, async (req, res) => {
    res.json({ items: await cbe.listDeletedPapers(req.user) });
  });
  router.post('/papers', admin, async (req, res) => {
    res.status(201).json({ paper: await cbe.savePaper(req, validate(cbePaperSchema, req.body)) });
  });
  router.put('/papers/:id', admin, async (req, res) => {
    const id = parseId(req.params.id, PAPER_NOT_FOUND);
    res.json({ paper: await cbe.savePaper(req, validate(cbePaperSchema, req.body), id) });
  });
  router.delete('/papers/:id', admin, async (req, res) => {
    await cbe.deletePaper(req, parseId(req.params.id, PAPER_NOT_FOUND));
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
    const { bookingId, replayed } = await cbe.createBooking(req, validate(createCbeBookingSchema, body), req.file);
    res.status(replayed ? 200 : 201).json({ booking: await cbe.getBooking(req.user, bookingId), replayed });
  });

  router.get('/bookings', async (req, res) => {
    res.json(await cbe.listBookings(req.user, validate(searchSchema, req.query)));
  });

  // Deleted registrations (admin only), for audit.
  router.get('/bookings/deleted', async (req, res) => {
    res.json(await cbe.listDeletedBookings(req.user, validate(searchSchema, req.query)));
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
    res.setHeader('Content-Disposition', 'inline; filename="cbe-registrations.pdf"');
    (await downloads.pdf(req.user, validate(searchSchema, req.query))).pipe(res);
  });
  router.get('/takers', async (req, res) => {
    res.json({ items: await cbe.listTakers(req.user) });
  });

  // Has this reg no already got this paper? (a warning on the entry screen, never a block)
  router.get('/duplicates', counterRoles, async (req, res) => {
    const { regNo, paperIds } = validate(cbeDuplicatesQuerySchema, req.query);
    res.json({ items: await cbe.findDuplicates(req.user, regNo, paperIds) });
  });

  // A returning student, found by registration number.
  router.get('/students/lookup', counterRoles, async (req, res) => {
    const regNo = validate(cbeRegNoSchema, req.query.regNo ?? '');
    res.json({ student: await cbe.lookupStudent(req.user, regNo) });
  });

  router.get('/bookings/:id', async (req, res) => {
    res.json({ booking: await cbe.getBooking(req.user, parseId(req.params.id, BOOKING_NOT_FOUND)) });
  });
  router.put('/bookings/:id', counterRoles, async (req, res) => {
    const input = validate(editCbeBookingSchema, req.body);
    res.json({ booking: await cbe.editBooking(req, parseId(req.params.id, BOOKING_NOT_FOUND), input) });
  });
  router.delete('/bookings/:id', admin, async (req, res) => {
    await cbe.deleteBooking(
      req,
      parseId(req.params.id, BOOKING_NOT_FOUND),
      validate(deleteOrderSchema, req.body ?? {}),
    );
    res.json({ deleted: true });
  });

  router.get('/bookings/:id/receipt.pdf', async (req, res) => {
    const booking = await cbe.getBooking(req.user, parseId(req.params.id, BOOKING_NOT_FOUND));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="receipt-${booking.number}.pdf"`);
    cbeReceiptPdf(booking).pipe(res);
  });

  // Payment pictures are private: the same team (or the accountant) only.
  router.get('/bookings/:id/proof', async (req, res) => {
    const { file, mime } = await cbe.getProof(req.user, parseId(req.params.id, BOOKING_NOT_FOUND));
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, no-store');
    fs.createReadStream(proofPath(file))
      .on('error', () => res.destroy())
      .pipe(res);
  });

  return router;
}
