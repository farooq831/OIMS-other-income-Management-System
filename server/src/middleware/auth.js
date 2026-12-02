import crypto from 'node:crypto';
import { AppError, unauthorized } from '../errors.js';
import { CSRF_COOKIE, SESSION_COOKIE } from '../services/auth.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const sameToken = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
};

const csrfFailed = () =>
  new AppError(403, 'CSRF_FAILED', 'This page is out of date. Please reload the page and try again.');

// Double-submit check for every request that changes something: the X-CSRF-Token header must
// match the CSRF cookie. Signed-in requests must also match the token stored with the session.
export function csrfProtection(req, _res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  if (!sameToken(req.get('x-csrf-token'), req.cookies?.[CSRF_COOKIE])) return next(csrfFailed());
  next();
}

export function requireAuth(authService) {
  return async (req, _res, next) => {
    const token = req.cookies?.[SESSION_COOKIE];
    if (!token) throw unauthorized();
    const session = await authService.resolveSession(token);
    if (!SAFE_METHODS.has(req.method) && !sameToken(req.get('x-csrf-token'), session.csrfToken)) {
      throw csrfFailed();
    }
    req.user = session.user;
    req.sessionId = session.sessionId;
    req.csrfToken = session.csrfToken;
    next();
  };
}

// Users with a temporary password may only change it (and sign out) until they do.
export function requirePasswordChanged(req, _res, next) {
  if (req.user?.mustChangePassword) {
    return next(new AppError(403, 'PASSWORD_CHANGE_REQUIRED', 'Please choose a new password before you continue.'));
  }
  next();
}
