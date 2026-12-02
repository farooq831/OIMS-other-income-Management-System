import fs from 'node:fs';
import { Router } from 'express';
import {
  ROLES,
  depositDaysSchema,
  depositExportSchema,
  depositListSchema,
  moduleQuerySchema,
  reviewDepositSchema,
  submitDepositSchema,
} from '@skans/shared';
import { badRequest } from '../errors.js';
import { requireRole } from '../middleware/scope.js';
import { parseId, validate } from '../middleware/validate.js';
import { createDepositService } from '../services/deposits.js';
import { createDepositExportService } from '../services/depositExport.js';
import { proofPath, receiptsUpload } from '../services/uploads.js';

// Campus admins (own campus) and the accountant. Staff never reach this page.
export function depositRoutes({ db }) {
  const router = Router();
  const deposits = createDepositService(db);
  const downloads = createDepositExportService(deposits);
  router.use(requireRole(ROLES.CAMPUS_ADMIN, ROLES.ACCOUNTANT));

  router.get('/summary', async (req, res) => {
    res.json(await deposits.summary(req.user, validate(moduleQuerySchema, req.query)));
  });

  router.get('/days', async (req, res) => {
    res.json(await deposits.listDays(req.user, validate(depositDaysSchema, req.query)));
  });

  router.get('/days/:day/orders', async (req, res) => {
    const day = req.params.day;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw badRequest('Choose a valid day.');
    res.json({ items: await deposits.dayOrders(req.user, day, validate(depositDaysSchema, req.query)) });
  });

  router.get('/days/:day/deposits', async (req, res) => {
    const day = req.params.day;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw badRequest('Choose a valid day.');
    res.json({ items: await deposits.dayDeposits(req.user, day, validate(depositDaysSchema, req.query)) });
  });

  router.get('/export.xlsx', async (req, res) => {
    const { buffer, name } = await downloads.xlsx(req.user, validate(depositExportSchema, req.query));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(Buffer.from(buffer));
  });

  router.get('/export.pdf', async (req, res) => {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="deposits.pdf"');
    (await downloads.pdf(req.user, validate(depositExportSchema, req.query))).pipe(res);
  });

  router.get('/receipts/:id/picture', async (req, res) => {
    const { file, mime } = await deposits.receiptFile(
      req.user,
      parseId(req.params.id, 'We could not find that receipt.'),
    );
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, no-store');
    fs.createReadStream(proofPath(file))
      .on('error', () => res.destroy())
      .pipe(res);
  });

  router.get('/', async (req, res) => {
    res.json(await deposits.list(req.user, validate(depositListSchema, req.query)));
  });

  // Multipart: a "data" JSON field plus one "receipts" picture for every receipt, in the same order.
  router.post('/', requireRole(ROLES.CAMPUS_ADMIN), receiptsUpload.array('receipts', 5), async (req, res) => {
    let body;
    try {
      body = JSON.parse(req.body?.data ?? '');
    } catch {
      throw badRequest('The form could not be read. Please reload the page and try again.');
    }
    const input = validate(submitDepositSchema, body);
    res.status(201).json({ deposit: await deposits.submit(req, input, req.files ?? []) });
  });

  router.post('/:id/review', requireRole(ROLES.ACCOUNTANT), async (req, res) => {
    const input = validate(reviewDepositSchema, req.body);
    res.json({ deposit: await deposits.review(req, parseId(req.params.id, 'We could not find that deposit.'), input) });
  });

  return router;
}
