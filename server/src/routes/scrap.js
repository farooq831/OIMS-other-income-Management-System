import fs from 'node:fs';
import { Router } from 'express';
import { ROLES, createScrapBookingSchema, deleteOrderSchema, scrapItemsQuerySchema, searchSchema } from '@skans/shared';
import { badRequest } from '../errors.js';
import { requireRole } from '../middleware/scope.js';
import { parseId, validate } from '../middleware/validate.js';
import { createScrapService } from '../services/scrap.js';
import { createScrapExportService } from '../services/scrapExport.js';
import { scrapReceiptPdf } from '../services/scrapReceiptPdf.js';
import { mailPath, proofPath, scrapUpload } from '../services/uploads.js';

const SALE_NOT_FOUND = 'We could not find that sale.';
const counterRoles = requireRole(ROLES.STAFF, ROLES.CAMPUS_ADMIN);
const admin = requireRole(ROLES.CAMPUS_ADMIN);

// Mounted under /scrap (module "scrap"). Sales belong to a campus admin's team.
export function scrapRoutes({ db }) {
  const router = Router();
  const scrap = createScrapService(db);
  const downloads = createScrapExportService(scrap);

  // Multipart: a "data" JSON field, the "mail" PDF and, for a bank transfer, a "proof" picture.
  router.post('/bookings', counterRoles, scrapUpload, async (req, res) => {
    let body;
    try {
      body = JSON.parse(req.body?.data ?? '');
    } catch {
      throw badRequest('The form could not be read. Please reload the page and try again.');
    }
    const files = { mail: req.files?.mail?.[0] ?? null, proof: req.files?.proof?.[0] ?? null };
    const input = validate(createScrapBookingSchema, body);
    const { bookingId, replayed } = await scrap.createBooking(req, input, files);
    res.status(replayed ? 200 : 201).json({ booking: await scrap.getBooking(req.user, bookingId), replayed });
  });

  router.get('/bookings', async (req, res) => {
    res.json(await scrap.listBookings(req.user, validate(searchSchema, req.query)));
  });

  // Deleted sales (admin only), for audit. These must come before '/bookings/:id'.
  router.get('/bookings/deleted', async (req, res) => {
    res.json(await scrap.listDeletedBookings(req.user, validate(searchSchema, req.query)));
  });

  // Downloads of the current list, the "Taken by" choices and item name suggestions.
  router.get('/bookings/export.xlsx', async (req, res) => {
    const { buffer, name } = await downloads.xlsx(req.user, validate(searchSchema, req.query));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(Buffer.from(buffer));
  });
  router.get('/bookings/export.pdf', async (req, res) => {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="scrap-sales.pdf"');
    (await downloads.pdf(req.user, validate(searchSchema, req.query))).pipe(res);
  });
  router.get('/takers', async (req, res) => {
    res.json({ items: await scrap.listTakers(req.user) });
  });
  router.get('/items', counterRoles, async (req, res) => {
    res.json({ items: await scrap.itemSuggestions(req.user, validate(scrapItemsQuerySchema, req.query)) });
  });

  router.get('/bookings/:id', async (req, res) => {
    res.json({ booking: await scrap.getBooking(req.user, parseId(req.params.id, SALE_NOT_FOUND)) });
  });
  router.delete('/bookings/:id', admin, async (req, res) => {
    await scrap.deleteBooking(req, parseId(req.params.id, SALE_NOT_FOUND), validate(deleteOrderSchema, req.body ?? {}));
    res.json({ deleted: true });
  });

  router.get('/bookings/:id/receipt.pdf', async (req, res) => {
    const booking = await scrap.getBooking(req.user, parseId(req.params.id, SALE_NOT_FOUND));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="receipt-${booking.number}.pdf"`);
    scrapReceiptPdf(booking).pipe(res);
  });

  // The mail PDF and the payment picture are private: the same team (or the accountant) only.
  const send = (res, filePath, mime) => {
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    fs.createReadStream(filePath)
      .on('error', () => res.destroy())
      .pipe(res);
  };
  router.get('/bookings/:id/mail', async (req, res) => {
    const { file, mime } = await scrap.getMail(req.user, parseId(req.params.id, SALE_NOT_FOUND));
    send(res, mailPath(file), mime);
  });
  router.get('/bookings/:id/proof', async (req, res) => {
    const { file, mime } = await scrap.getProof(req.user, parseId(req.params.id, SALE_NOT_FOUND));
    send(res, proofPath(file), mime);
  });

  return router;
}
