import { Router } from 'express';
import { ROLES, moduleQuerySchema, reportRangeSchema } from '@skans/shared';
import { requireRole } from '../middleware/scope.js';
import { validate } from '../middleware/validate.js';
import { createReportService } from '../services/reports.js';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function reportRoutes({ db }) {
  const router = Router();
  const reports = createReportService(db);
  const sendXlsx = (res, { buffer, name }) => {
    res.setHeader('Content-Type', XLSX);
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(Buffer.from(buffer));
  };
  const sendPdf = (res, doc, name) => {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${name}"`);
    doc.pipe(res);
  };

  // Everyone: staff get their own work, campus admins their campus, the accountant all campuses.
  router.get('/daily', async (req, res) =>
    res.json(await reports.daily(req.user, validate(reportRangeSchema, req.query))),
  );
  router.get('/trend', async (req, res) =>
    res.json(await reports.trend(req.user, validate(reportRangeSchema, req.query))),
  );
  router.get('/daily.xlsx', async (req, res) =>
    sendXlsx(res, await reports.dailyXlsx(req.user, validate(reportRangeSchema, req.query))),
  );
  router.get('/daily.pdf', async (req, res) =>
    sendPdf(res, await reports.dailyPdf(req.user, validate(reportRangeSchema, req.query)), 'daily-report.pdf'),
  );

  const accountant = requireRole(ROLES.ACCOUNTANT);
  const moduleOf = (req) => validate(moduleQuerySchema, req.query).module;
  router.get('/overview', accountant, async (req, res) => res.json(await reports.overview(req.user, moduleOf(req))));
  router.get('/overview.xlsx', accountant, async (req, res) =>
    sendXlsx(res, await reports.overviewXlsx(req.user, moduleOf(req))),
  );
  router.get('/overview.pdf', accountant, async (req, res) =>
    sendPdf(res, await reports.overviewPdf(req.user, moduleOf(req)), 'money-overview.pdf'),
  );
  return router;
}
