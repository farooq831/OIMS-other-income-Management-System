import { Router } from 'express';
import { ROLES, createStatementSchema, monthSchema, receivedListSchema, vendorPaymentSchema } from '@skans/shared';
import { requireRole } from '../middleware/scope.js';
import { parseId, validate } from '../middleware/validate.js';
import { createVendorLedgerService } from '../services/vendorLedger.js';

// Vendor account: accountant only.
export function vendorAccountRoutes({ db }) {
  const router = Router();
  const ledger = createVendorLedgerService(db);
  router.use(requireRole(ROLES.ACCOUNTANT));

  router.get('/summary', async (_req, res) => res.json(await ledger.summary()));
  router.get('/received', async (req, res) =>
    res.json(await ledger.receivedBooks(validate(receivedListSchema, req.query))),
  );
  router.get('/preview', async (req, res) => res.json(await ledger.preview(validate(monthSchema, req.query.month))));
  router.post('/statements', async (req, res) => {
    const id = await ledger.createStatement(req, validate(createStatementSchema, req.body).month);
    res.status(201).json({ statement: await ledger.getStatement(id) });
  });
  router.get('/statements/:id', async (req, res) => {
    res.json({ statement: await ledger.getStatement(parseId(req.params.id)) });
  });
  router.post('/statements/:id/payments', async (req, res) => {
    res.status(201).json({
      statement: await ledger.recordPayment(req, parseId(req.params.id), validate(vendorPaymentSchema, req.body)),
    });
  });
  router.get('/statements/:id/statement.pdf', async (req, res) => {
    const doc = await ledger.statementPdf(parseId(req.params.id));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="vendor-statement.pdf"');
    doc.pipe(res);
  });
  router.get('/statements/:id/statement.xlsx', async (req, res) => {
    const { buffer, name } = await ledger.statementXlsx(parseId(req.params.id));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(Buffer.from(buffer));
  });
  return router;
}
