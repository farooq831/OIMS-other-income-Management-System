import fs from 'node:fs';
import { Router } from 'express';
import {
  ROLES,
  createShortBookingSchema,
  deleteOrderSchema,
  editShortBookingSchema,
  mobileSchema,
  searchSchema,
  shortCourseSchema,
} from '@skans/shared';
import { badRequest } from '../errors.js';
import { requireRole } from '../middleware/scope.js';
import { parseId, validate } from '../middleware/validate.js';
import { createShortBookingExportService } from '../services/shortBookingExport.js';
import { createShortCourseService } from '../services/shortCourses.js';
import { shortReceiptPdf } from '../services/shortReceiptPdf.js';
import { proofPath, proofUpload } from '../services/uploads.js';

const BOOKING_NOT_FOUND = 'We could not find that booking.';
const COURSE_NOT_FOUND = 'We could not find that course.';
const counterRoles = requireRole(ROLES.STAFF, ROLES.CAMPUS_ADMIN);
const admin = requireRole(ROLES.CAMPUS_ADMIN);

// Mounted under /short (module "short"). Courses belong to a campus admin's team.
export function shortCourseRoutes({ db }) {
  const router = Router();
  const short = createShortCourseService(db);
  const downloads = createShortBookingExportService(short);

  router.get('/courses', counterRoles, async (req, res) => {
    res.json({ items: await short.listCourses(req.user, { all: req.query.all === '1' }) });
  });
  // The deleted courses and bookings (admin only), for audit. Before the '/:id' routes.
  router.get('/courses/deleted', admin, async (req, res) => {
    res.json({ items: await short.listDeletedCourses(req.user) });
  });
  router.get('/bookings/deleted', async (req, res) => {
    res.json(await short.listDeletedBookings(req.user, validate(searchSchema, req.query)));
  });
  router.post('/courses', admin, async (req, res) => {
    res.status(201).json({ course: await short.saveCourse(req, validate(shortCourseSchema, req.body)) });
  });
  router.put('/courses/:id', admin, async (req, res) => {
    const id = parseId(req.params.id, COURSE_NOT_FOUND);
    res.json({ course: await short.saveCourse(req, validate(shortCourseSchema, req.body), id) });
  });

  router.delete('/courses/:id', admin, async (req, res) => {
    await short.deleteCourse(req, parseId(req.params.id, COURSE_NOT_FOUND));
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
    const { bookingId, replayed } = await short.createBooking(req, validate(createShortBookingSchema, body), req.file);
    res.status(replayed ? 200 : 201).json({ booking: await short.getBooking(req.user, bookingId), replayed });
  });

  router.get('/bookings', async (req, res) => {
    res.json(await short.listBookings(req.user, validate(searchSchema, req.query)));
  });

  // Downloads of the current list (same search and filters, no paging) and the "Taken by" choices.
  // These must come before '/bookings/:id'.
  router.get('/bookings/export.xlsx', async (req, res) => {
    const { buffer, name } = await downloads.xlsx(req.user, validate(searchSchema, req.query));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(Buffer.from(buffer));
  });
  router.get('/bookings/export.pdf', async (req, res) => {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="short-bookings.pdf"');
    (await downloads.pdf(req.user, validate(searchSchema, req.query))).pipe(res);
  });
  router.get('/takers', async (req, res) => {
    res.json({ items: await short.listTakers(req.user) });
  });

  // A returning student, found by mobile number. Before '/:id'.
  router.get('/students/lookup', counterRoles, async (req, res) => {
    const mobile = validate(mobileSchema, req.query.mobile ?? '');
    res.json({ student: await short.lookupStudent(req.user, mobile) });
  });

  router.get('/bookings/:id', async (req, res) => {
    res.json({ booking: await short.getBooking(req.user, parseId(req.params.id, BOOKING_NOT_FOUND)) });
  });
  router.put('/bookings/:id', counterRoles, async (req, res) => {
    const input = validate(editShortBookingSchema, req.body);
    res.json({ booking: await short.editBooking(req, parseId(req.params.id, BOOKING_NOT_FOUND), input) });
  });
  router.delete('/bookings/:id', admin, async (req, res) => {
    await short.deleteBooking(
      req,
      parseId(req.params.id, BOOKING_NOT_FOUND),
      validate(deleteOrderSchema, req.body ?? {}),
    );
    res.json({ deleted: true });
  });

  router.get('/bookings/:id/receipt.pdf', async (req, res) => {
    const booking = await short.getBooking(req.user, parseId(req.params.id, BOOKING_NOT_FOUND));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="receipt-${booking.number}.pdf"`);
    shortReceiptPdf(booking).pipe(res);
  });

  // Payment pictures are private: the same team (or the accountant) only.
  router.get('/bookings/:id/proof', async (req, res) => {
    const { file, mime } = await short.getProof(req.user, parseId(req.params.id, BOOKING_NOT_FOUND));
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, no-store');
    fs.createReadStream(proofPath(file))
      .on('error', () => res.destroy())
      .pipe(res);
  });

  return router;
}
