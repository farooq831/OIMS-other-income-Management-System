import { Router } from 'express';
import { ROLES, createPickupSchema, handOverSchema, lineIdsSchema, searchSchema } from '@skans/shared';
import { requireRole } from '../middleware/scope.js';
import { parseId, validate } from '../middleware/validate.js';
import { createVendorFlowService } from '../services/vendorFlow.js';

const counter = requireRole(ROLES.STAFF, ROLES.CAMPUS_ADMIN);

export function vendorFlowRoutes({ db }) {
  const router = Router();
  const flow = createVendorFlowService(db);

  router.get('/pickups/waiting', counter, async (req, res) => {
    res.json({ items: await flow.waitingLines(req.user) });
  });
  router.get('/pickups', async (req, res) => {
    res.json(await flow.listPickups(req.user, validate(searchSchema, req.query)));
  });
  router.post('/pickups', counter, async (req, res) => {
    const id = await flow.createPickup(req, validate(createPickupSchema, req.body));
    res.status(201).json({ pickup: await flow.getPickup(req.user, id) });
  });
  router.get('/pickups/:id', async (req, res) => {
    res.json({ pickup: await flow.getPickup(req.user, parseId(req.params.id)) });
  });
  router.get('/pickups/:id/slip.pdf', async (req, res) => {
    const id = parseId(req.params.id);
    const doc = await flow.pickupSlip(req.user, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="pickup-slip-${id}.pdf"`);
    doc.pipe(res);
  });

  router.post('/deliveries', counter, async (req, res) => {
    res.json(await flow.markDelivered(req, validate(lineIdsSchema, req.body)));
  });

  router.get('/ready-to-call', counter, async (req, res) => {
    res.json(await flow.readyToCall(req.user, validate(searchSchema, req.query)));
  });
  router.post('/orders/:id/hand-over', counter, async (req, res) => {
    res.json(await flow.handOver(req, parseId(req.params.id), validate(handOverSchema, req.body ?? {})));
  });

  return router;
}
