import { Router } from 'express';
import { changePasswordSchema, loginSchema } from '@skans/shared';
import { config } from '../config.js';
import { badRequest, tooMany } from '../errors.js';
import { validate } from '../middleware/validate.js';
import { audit } from '../services/audit.js';
import {
  CSRF_COOKIE,
  SESSION_COOKIE,
  checkPassword,
  cookieOptions,
  hashPassword,
  LoginThrottle,
  randomToken,
} from '../services/auth.js';
import { assertGoodPassword } from '../services/passwordPolicy.js';

export function authRoutes({ db, authService, requireAuth, loginIpMaxFailures = config.login.ipMaxFailures }) {
  const router = Router();

  // Counts only failed sign-ins per computer (IP), so a whole campus behind one address is not
  // blocked by people signing in normally at the start of a shift.
  // Only wrong sign-ins count (not sign-ins still being checked), so a campus signing in all at once is never blocked.
  const ipThrottle = new LoginThrottle({ maxFailures: loginIpMaxFailures, lockMs: 15 * 60_000 });
  const loginLimiter = (req, _res, next) =>
    ipThrottle.lockedMinutes(req.ip)
      ? next(tooMany('Too many wrong sign-in tries from this computer. Please wait 15 minutes and try again.'))
      : next();

  const userView = (user) => ({
    id: user.id,
    username: user.username,
    fullName: user.fullName,
    role: user.role,
    campusId: user.campusId,
    campusCode: user.campusCode,
    campusName: user.campusName,
    mustChangePassword: user.mustChangePassword,
    modules: user.modules ?? [],
  });

  router.get('/csrf', (req, res) => {
    const token = req.cookies?.[CSRF_COOKIE] || randomToken();
    res.cookie(CSRF_COOKIE, token, cookieOptions(config.session.absoluteMs));
    res.json({ csrfToken: token });
  });

  router.post('/login', loginLimiter, async (req, res) => {
    const input = validate(loginSchema, req.body);
    let result;
    try {
      result = await authService.login({ ...input, req });
    } catch (err) {
      if (err?.status === 401) ipThrottle.fail(req.ip);
      throw err;
    }
    const { token, csrfToken } = result;
    const session = await authService.resolveSession(token);
    res.cookie(SESSION_COOKIE, token, cookieOptions(config.session.absoluteMs));
    res.cookie(CSRF_COOKIE, csrfToken, cookieOptions(config.session.absoluteMs));
    res.json({ user: userView(session.user), csrfToken, sessionExpiresAt: session.expiresAt });
  });

  router.post('/logout', requireAuth, async (req, res) => {
    await authService.revokeSessions({ id: req.sessionId }, 'logout');
    await audit(db, { req, action: 'logout', entityType: 'session', entityId: req.sessionId });
    res.clearCookie(SESSION_COOKIE, cookieOptions());
    res.clearCookie(CSRF_COOKIE, cookieOptions());
    res.status(204).end();
  });

  router.get('/me', requireAuth, async (req, res) => {
    res.cookie(CSRF_COOKIE, req.csrfToken, cookieOptions(config.session.absoluteMs));
    const { expires_at: sessionExpiresAt } = await db('sessions').where({ id: req.sessionId }).first('expires_at');
    res.json({ user: userView(req.user), csrfToken: req.csrfToken, sessionExpiresAt });
  });

  router.post('/change-password', requireAuth, async (req, res) => {
    const { currentPassword, newPassword } = validate(changePasswordSchema, req.body);
    const throttleKey = `change-password:${req.user.id}`;
    if (authService.throttle.lockedMinutes(throttleKey)) {
      throw tooMany('Too many wrong tries. Please wait a few minutes and try again.');
    }
    const row = await db('users').where({ id: req.user.id }).first('password_hash');
    if (!(await checkPassword(currentPassword, row.password_hash))) {
      authService.throttle.fail(throttleKey);
      await audit(db, { req, action: 'password_change_failed', entityType: 'user', entityId: req.user.id });
      const message = 'That is not your current password.';
      throw badRequest(message, { currentPassword: message });
    }
    authService.throttle.succeed(throttleKey);
    assertGoodPassword(newPassword, req.user);

    await db.transaction(async (trx) => {
      await trx('users')
        .where({ id: req.user.id })
        .update({
          password_hash: await hashPassword(newPassword),
          must_change_password: false,
          password_changed_at: trx.fn.now(),
          updated_at: trx.fn.now(),
        });
      // Sign out everywhere else; this browser stays signed in.
      await trx('sessions')
        .where({ user_id: req.user.id })
        .whereNot({ id: req.sessionId })
        .whereNull('revoked_at')
        .update({ revoked_at: trx.fn.now(), revoked_reason: 'password_changed' });
      await audit(trx, { req, action: 'password_changed', entityType: 'user', entityId: req.user.id });
    });
    res.json({ user: userView({ ...req.user, mustChangePassword: false }) });
  });

  return router;
}
