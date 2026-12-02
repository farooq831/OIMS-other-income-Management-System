import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { tooMany, unauthorized } from '../errors.js';
import { audit } from './audit.js';

export const SESSION_COOKIE = 'skans_session';
export const CSRF_COOKIE = 'skans_csrf';
export const WRONG_LOGIN = 'Wrong username or password.';
const LOCKED_MESSAGE = (minutes) =>
  `Too many wrong tries. For safety, sign-in is paused for ${minutes} minutes. Please try again later.`;

export const randomToken = () => crypto.randomBytes(32).toString('base64url');

export function cookieOptions(maxAgeMs) {
  return { httpOnly: true, secure: true, sameSite: 'strict', path: '/', ...(maxAgeMs && { maxAge: maxAgeMs }) };
}

// Passwords are stored with scrypt, which Node runs on its own worker threads, so many people signing in at the same
// moment do not freeze everyone else (the old bcrypt code ran on the one main thread: 10 sign-ins froze the system for
// 4 seconds). Old bcrypt hashes still work and are upgraded to scrypt the next time that person signs in.
// Format: scrypt$N$r$p$salt$hash. N = 2^15 (about 32 MB, ~80 ms). Tests use a tiny N to stay fast.
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const scryptN = () => (config.bcryptRounds <= 4 ? 1024 : 32768);
const scryptAsync = (password, salt, keylen, opts) =>
  new Promise((resolve, reject) =>
    crypto.scrypt(password.normalize('NFKC'), salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key))),
  );
const scryptOpts = (N, r, p) => ({ N, r, p, maxmem: 128 * N * r * 2 + 1024 * 1024 });

export async function hashPassword(password) {
  const N = scryptN();
  const salt = crypto.randomBytes(16);
  const key = await scryptAsync(password, salt, 32, scryptOpts(N, SCRYPT_R, SCRYPT_P));
  return `scrypt$${N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${key.toString('base64')}`;
}
export const isLegacyHash = (hash) => !hash.startsWith('scrypt$');
export async function checkPassword(password, hash) {
  if (isLegacyHash(hash)) return bcrypt.compare(password, hash);
  const [, N, r, p, salt, expected] = hash.split('$');
  const want = Buffer.from(expected, 'base64');
  const got = await scryptAsync(password, Buffer.from(salt, 'base64'), want.length, scryptOpts(+N, +r, +p));
  return crypto.timingSafeEqual(got, want);
}

// Used when the username does not exist, so a wrong username takes as long as a wrong password.
let dummyHash;
const getDummyHash = async () => (dummyHash ??= await hashPassword(randomToken()));

// Locks a username (existing or not, so locks reveal nothing) after repeated failures.
// Kept in memory: the app runs as a single process. A restart clears locks; the per-IP limiter
// still applies.
export class LoginThrottle {
  constructor({ maxFailures, lockMs }) {
    this.maxFailures = maxFailures;
    this.lockMs = lockMs;
    this.entries = new Map();
  }
  #entry(key) {
    const now = Date.now();
    let e = this.entries.get(key);
    if (e && e.firstAt + this.lockMs < now && !(e.lockedUntil > now)) e = undefined;
    if (!e) {
      e = { failures: 0, firstAt: now, lockedUntil: 0 };
      this.entries.set(key, e);
    }
    return e;
  }
  lockedMinutes(key) {
    const e = this.entries.get(key);
    const left = e ? e.lockedUntil - Date.now() : 0;
    return left > 0 ? Math.ceil(left / 60_000) : 0;
  }
  fail(key) {
    const e = this.#entry(key);
    e.failures += 1;
    if (e.failures >= this.maxFailures) e.lockedUntil = Date.now() + this.lockMs;
    if (this.entries.size > 10_000) this.#sweep();
  }
  succeed(key) {
    this.entries.delete(key);
  }
  #sweep() {
    const now = Date.now();
    for (const [k, e] of this.entries) if (e.lockedUntil < now && e.firstAt + this.lockMs < now) this.entries.delete(k);
  }
}

export function createAuthService(db, { throttle } = {}) {
  throttle ??= new LoginThrottle({ maxFailures: config.login.maxFailures, lockMs: config.login.lockMs });

  async function login({ username, password, req }) {
    const key = username.toLowerCase();
    const locked = throttle.lockedMinutes(key);
    if (locked) {
      await audit(db, { req, actor: { username: key }, action: 'login_blocked', details: { minutesLeft: locked } });
      throw tooMany(LOCKED_MESSAGE(locked));
    }

    const user = await db('users').where({ username: key }).first();
    const ok = await checkPassword(password, user?.password_hash ?? (await getDummyHash()));
    if (!user || !ok || !user.active) {
      throttle.fail(key);
      await audit(db, {
        req,
        actor: { id: user?.id, username: key, campusId: user?.campus_id },
        action: 'login_failed',
        details: { reason: !user ? 'unknown_user' : !ok ? 'wrong_password' : 'inactive' },
      });
      const nowLocked = throttle.lockedMinutes(key);
      if (nowLocked) throw tooMany(LOCKED_MESSAGE(nowLocked));
      throw unauthorized(WRONG_LOGIN);
    }
    throttle.succeed(key);
    // Move an old bcrypt password to scrypt (same password; nothing else changes).
    if (isLegacyHash(user.password_hash)) {
      await db('users')
        .where({ id: user.id })
        .update({ password_hash: await hashPassword(password) });
    }

    const csrfToken = randomToken();
    const expiresAt = new Date(Date.now() + config.session.absoluteMs);
    const [session] = await db('sessions')
      .insert({
        user_id: user.id,
        expires_at: expiresAt,
        csrf_token: csrfToken,
        ip: req.ip,
        user_agent: (req.get('user-agent') || '').slice(0, 300),
      })
      .returning(['id']);
    await audit(db, {
      req,
      actor: { id: user.id, username: user.username, campusId: user.campus_id },
      action: 'login_success',
      entityType: 'session',
      entityId: session.id,
    });

    const token = jwt.sign({ sid: session.id }, config.jwtSecret, {
      algorithm: 'HS256',
      subject: String(user.id),
      expiresIn: Math.floor(config.session.absoluteMs / 1000),
      issuer: 'skans',
      audience: 'skans-web',
    });
    return { token, csrfToken, userId: user.id };
  }

  async function revokeSessions(where, reason) {
    return db('sessions')
      .where(where)
      .whereNull('revoked_at')
      .update({ revoked_at: db.fn.now(), revoked_reason: reason });
  }

  // Returns the signed-in user for a session cookie, or throws 401.
  async function resolveSession(token) {
    let payload;
    try {
      payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'], issuer: 'skans', audience: 'skans-web' });
    } catch {
      throw unauthorized('Your sign-in has ended. Please sign in again.');
    }
    const row = await db('sessions as s')
      .join('users as u', 'u.id', 's.user_id')
      .leftJoin('campuses as c', 'c.id', 'u.campus_id')
      .where('s.id', payload.sid)
      .first(
        's.id as session_id',
        's.last_seen_at',
        's.expires_at',
        's.revoked_at',
        's.csrf_token',
        'u.id',
        'u.username',
        'u.full_name',
        'u.role',
        'u.campus_id',
        'u.team_id',
        'u.active',
        'u.must_change_password',
        'c.code as campus_code',
        'c.name as campus_name',
      );
    const now = Date.now();
    if (!row || row.revoked_at || !row.active || String(row.id) !== payload.sub || row.expires_at.getTime() <= now) {
      throw unauthorized('Your sign-in has ended. Please sign in again.');
    }
    if (row.last_seen_at.getTime() + config.session.idleMs <= now) {
      await revokeSessions({ id: row.session_id }, 'idle');
      throw unauthorized('You were signed out because the system was not used for a while. Please sign in again.');
    }
    if (now - row.last_seen_at.getTime() > 60_000) {
      await db('sessions').where({ id: row.session_id }).update({ last_seen_at: db.fn.now() });
    }
    // Only modules that are built (available) count; the master can pre-assign the others later.
    const modules = (
      await db('user_modules as um')
        .join('modules as m', 'm.key', 'um.module_key')
        .where({ 'um.user_id': row.id, 'm.available': true })
        .orderBy('m.sort_order')
        .select('um.module_key')
    ).map((m) => m.module_key);
    return {
      sessionId: row.session_id,
      csrfToken: row.csrf_token,
      expiresAt: row.expires_at,
      user: {
        id: row.id,
        username: row.username,
        fullName: row.full_name,
        role: row.role,
        campusId: row.campus_id,
        teamId: row.team_id,
        campusCode: row.campus_code,
        campusName: row.campus_name,
        mustChangePassword: row.must_change_password,
        modules,
      },
    };
  }

  return { login, resolveSession, revokeSessions, throttle };
}
