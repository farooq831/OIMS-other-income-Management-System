import fs from 'node:fs';
import { Router } from 'express';
import { ROLES, createOrderSchema, deleteOrderSchema, editOrderSchema, searchSchema } from '@skans/shared';
import { badRequest } from '../errors.js';
import { requireRole } from '../middleware/scope.js';
import { parseId, validate } from '../middleware/validate.js';
import { createOrderExportService } from '../services/orderExport.js';
import { createOrderService } from '../services/orders.js';
import { receiptPdf } from '../services/receiptPdf.js';
import { proofPath, proofUpload } from '../services/uploads.js';

const ORDER_NOT_FOUND = 'We could not find that order.';
const counterRoles = requireRole(ROLES.STAFF, ROLES.CAMPUS_ADMIN);

export function orderRoutes({ db }) {
  const router = Router();
  const orders = createOrderService(db);
  const downloads = createOrderExportService(orders);

  // Accepts JSON, or multipart with a "data" JSON field plus a "proof" picture for bank transfers.
  router.post('/', counterRoles, proofUpload.single('proof'), async (req, res) => {
    let body = req.body;
    if (req.is('multipart/form-data')) {
      try {
        body = JSON.parse(req.body?.data ?? '');
      } catch {
        throw badRequest('The order could not be read. Please reload the page and try again.');
      }
    }
    const input = validate(createOrderSchema, body);
    const { orderId, replayed } = await orders.createOrder(req, input, req.file);
    res.status(replayed ? 200 : 201).json({ order: await orders.getOrder(req.user, orderId), replayed });
  });

  router.get('/', async (req, res) => {
    res.json(await orders.listOrders(req.user, validate(searchSchema, req.query)));
  });

  // Downloads of the current list (same search and filters, no paging). Must come before '/:id'.
  router.get('/export.xlsx', async (req, res) => {
    const { buffer, name } = await downloads.xlsx(req.user, validate(searchSchema, req.query));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(Buffer.from(buffer));
  });

  router.get('/export.pdf', async (req, res) => {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="orders.pdf"');
    (await downloads.pdf(req.user, validate(searchSchema, req.query))).pipe(res);
  });

  // Deleted orders: admin (team), staff (own), accountant (all, read-only). Before '/:id'.
  router.get('/deleted', async (req, res) => {
    res.json(await orders.listDeletedOrders(req.user, validate(searchSchema, req.query)));
  });

  router.get('/takers', async (req, res) => {
    res.json({ items: await orders.listOrderTakers(req.user) });
  });

  router.get('/:id', async (req, res) => {
    res.json({ order: await orders.getOrder(req.user, parseId(req.params.id, ORDER_NOT_FOUND)) });
  });

  router.put('/:id', counterRoles, async (req, res) => {
    const input = validate(editOrderSchema, req.body);
    res.json({ order: await orders.editOrder(req, parseId(req.params.id, ORDER_NOT_FOUND), input) });
  });

  // Only a campus admin, only for their own campus, only before the books go to the vendor.
  router.delete('/:id', requireRole(ROLES.CAMPUS_ADMIN), async (req, res) => {
    const input = validate(deleteOrderSchema, req.body ?? {});
    await orders.deleteOrder(req, parseId(req.params.id, ORDER_NOT_FOUND), input);
    res.json({ deleted: true });
  });

  router.get('/:id/receipt.pdf', async (req, res) => {
    const order = await orders.getOrder(req.user, parseId(req.params.id, ORDER_NOT_FOUND));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="receipt-${order.orderNumber}.pdf"`);
    receiptPdf(order).pipe(res);
  });

  return router;
}

export function paymentRoutes({ db }) {
  const router = Router();
  const orders = createOrderService(db);

  // Payment pictures are private: only signed-in users of the same campus (or the accountant).
  router.get('/:id/proof', async (req, res) => {
    const payment = await orders.getPaymentForProof(req.user, parseId(req.params.id));
    res.setHeader('Content-Type', payment.proof_mime);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, no-store');
    fs.createReadStream(proofPath(payment.proof_file))
      .on('error', () => res.destroy())
      .pipe(res);
  });

  return router;
}
