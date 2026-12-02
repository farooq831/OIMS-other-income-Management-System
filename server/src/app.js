import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express, { Router } from 'express';
import helmet from 'helmet';
import { config } from './config.js';
import { logger } from './logger.js';
import { csrfProtection, requireAuth as requireAuthFactory, requirePasswordChanged } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { BOOKS_MODULE, MONEY_MODULES } from '@skans/shared';
import { ipAllowlist } from './middleware/ipAllowlist.js';
import { requireAnyModule, requireModule } from './middleware/scope.js';
import { accaNotesRoutes } from './routes/accaNotes.js';
import { canteenRoutes } from './routes/canteen.js';
import { scrapRoutes } from './routes/scrap.js';
import { cbeRoutes } from './routes/cbeUnfreeze.js';
import { accountingRoutes } from './routes/accounting.js';
import { authRoutes } from './routes/auth.js';
import { accountRoutes } from './routes/accounts.js';
import { ownerRoutes } from './routes/owner.js';
import { campusRoutes, masterCampusRoutes, settingsRoutes } from './routes/campuses.js';
import { catalogRoutes } from './routes/catalog.js';
import { depositRoutes } from './routes/deposits.js';
import { vendorAccountRoutes } from './routes/ledger.js';
import { orderRoutes, paymentRoutes } from './routes/orders.js';
import { reportRoutes } from './routes/reports.js';
import { userRoutes } from './routes/users.js';
import { shortCourseRoutes } from './routes/shortCourses.js';
import { vendorFlowRoutes } from './routes/vendor.js';
import { createAuthService } from './services/auth.js';

function requestLog(req, res, next) {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    // Path only: query strings can contain student names and phone numbers.
    logger.info(
      { method: req.method, path: req.path, status: res.statusCode, ms: Math.round(ms), user: req.user?.username },
      'request',
    );
  });
  next();
}

export function createApp({
  db,
  authService = createAuthService(db),
  allowlist = config.ipAllowlist,
  loginIpMaxFailures,
} = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          fontSrc: ["'self'"],
          connectSrc: ["'self'"],
          frameSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'self'"],
          ...(config.isProduction && { upgradeInsecureRequests: [] }),
        },
      },
      strictTransportSecurity: config.isProduction ? { maxAge: 180 * 24 * 3600 } : false,
      crossOriginEmbedderPolicy: false,
      referrerPolicy: { policy: 'same-origin' },
    }),
  );
  app.use(ipAllowlist(allowlist));
  if (!config.isTest) app.use(requestLog);

  const requireAuth = requireAuthFactory(authService);
  const api = Router();
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  api.use(express.json({ limit: '200kb' }));
  api.use(cookieParser());
  api.use(csrfProtection);

  api.get('/health', async (_req, res) => {
    await db.raw('SELECT 1');
    res.json({ status: 'ok', demo: config.demo });
  });
  api.use('/auth', authRoutes({ db, authService, requireAuth, loginIpMaxFailures }));

  // Everything below needs a signed-in user who has set their own password.
  const secured = Router();
  secured.use(requireAuth, requirePasswordChanged);
  secured.use('/users', userRoutes({ db, authService }));
  secured.use('/accounts', accountRoutes({ db, authService }));
  secured.use('/owner', ownerRoutes({ db, authService }));
  secured.use('/master/campuses', masterCampusRoutes({ db }));
  secured.use('/campuses', campusRoutes({ db }));

  // Short Courses is module 2. It is mounted before the Book Sales block, whose module check would
  // otherwise stop everybody who has no "books" module.
  const shortModule = Router();
  shortModule.use(requireModule('short'));
  shortModule.use(shortCourseRoutes({ db }));
  secured.use('/short', shortModule);

  // ACCA Notes is module 3, mounted the same way.
  const accaModule = Router();
  accaModule.use(requireModule('acca'));
  accaModule.use(accaNotesRoutes({ db }));
  secured.use('/acca', accaModule);

  // CBE Unfreeze Paper is module 4, mounted the same way.
  const cbeModule = Router();
  cbeModule.use(requireModule('cbe'));
  cbeModule.use(cbeRoutes({ db }));
  secured.use('/cbe', cbeModule);

  // Canteen is module 5, mounted the same way.
  const canteenModule = Router();
  canteenModule.use(requireModule('canteen'));
  canteenModule.use(canteenRoutes({ db }));
  secured.use('/canteen', canteenModule);

  // Scrap Sale is module 6, mounted the same way.
  const scrapModule = Router();
  scrapModule.use(requireModule('scrap'));
  scrapModule.use(scrapRoutes({ db }));
  secured.use('/scrap', scrapModule);

  // The money pages serve every module that takes money from students; each request names one module and
  // the server checks the person really has it.
  const anyMoney = requireAnyModule(MONEY_MODULES);
  secured.use('/accounting', anyMoney, accountingRoutes({ db }));
  secured.use('/deposits', anyMoney, depositRoutes({ db }));
  secured.use('/reports', anyMoney, reportRoutes({ db }));

  // Book Sales is module 1: everything below needs the "books" module (given by the master or the
  // campus admin). Other modules will get their own block like this one.
  const books = Router();
  books.use(requireModule(BOOKS_MODULE));
  books.use('/settings', settingsRoutes({ db }));
  books.use('/orders', orderRoutes({ db }));
  books.use('/payments', paymentRoutes({ db }));
  books.use('/', catalogRoutes({ db }));
  books.use('/', vendorFlowRoutes({ db }));
  books.use('/vendor-account', vendorAccountRoutes({ db }));
  secured.use(books);
  api.use(secured);
  api.use(notFoundHandler);
  app.use('/api', api);

  // The built web app (npm run build). In development Vite serves it instead.
  const indexHtml = path.join(config.clientDist, 'index.html');
  if (fs.existsSync(indexHtml)) {
    app.use(express.static(config.clientDist, { index: false, maxAge: '7d', immutable: true }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtml);
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
