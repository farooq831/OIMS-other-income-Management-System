import { Router } from 'express';
import { ROLES, cashHandoverSchema, moduleQuerySchema, searchSchema } from '@skans/shared';
import { requireRole } from '../middleware/scope.js';
import { parseId, validate } from '../middleware/validate.js';
import { createAccountingService } from '../services/accounting.js';

export function accountingRoutes({ db }) {
  const router = Router();
  const accounting = createAccountingService(db);
  router.use(requireRole(ROLES.ACCOUNTANT));

  router.get('/cash/balances', async (req, res) => {
    const { module } = validate(moduleQuerySchema, req.query);
    res.json({ items: await accounting.cashBalances(req.user, module) });
  });
  router.get('/cash/balances/:staffId', async (req, res) => {
    const { module } = validate(moduleQuerySchema, req.query);
    res.json({ items: await accounting.outstandingCash(req.user, parseId(req.params.staffId), module) });
  });
  router.get('/cash/handovers', async (req, res) => {
    res.json(await accounting.listHandovers(validate(searchSchema, req.query)));
  });
  router.post('/cash/handovers', async (req, res) => {
    res.status(201).json({ handover: await accounting.recordHandover(req, validate(cashHandoverSchema, req.body)) });
  });

  return router;
}
