// Team scoping. EVERY query that reads or changes booking data must go through scoped() or
// assertSameTeam(). A campus admin and their staff only ever see their own team's data (the campus is just
// a label); the accountant sees all teams.
import { ROLES } from '@skans/shared';
import { forbidden, notFound } from '../errors.js';

// The campus this user is limited to, or null for "all campuses" (accountant).
export function campusScopeOf(user) {
  if (!user) throw new Error('campusScopeOf() needs a signed-in user');
  if (user.role === ROLES.ACCOUNTANT) return null;
  // The master manages accounts only and never touches campus data.
  if (user.role === ROLES.MASTER || user.role === ROLES.OWNER) throw forbidden();
  if (!user.campusId) throw new Error(`User ${user.id} has no campus`);
  return user.campusId;
}

// The team this user works in: a campus admin heads their own team, staff belong to the admin who
// created them. Null for the accountant (sees every team). The campus is only a label.
export function teamScopeOf(user) {
  if (!user) throw new Error('teamScopeOf() needs a signed-in user');
  if (user.role === ROLES.ACCOUNTANT) return null;
  if (user.role === ROLES.MASTER || user.role === ROLES.OWNER) throw forbidden();
  if (!user.teamId) throw new Error(`User ${user.id} has no team`);
  return user.teamId;
}

// Adds "WHERE <column> = <user's team>" for admins and staff. Usage:
//   scoped(db('orders'), req.user).where(...)           // orders.team_id
//   scoped(db('orders as o'), req.user, 'o.campus_id')  // any "...campus_id" column means "...team_id"
// A column that is not a campus_id (such as campuses.id) is matched against the user's campus.
export function scoped(query, user, column = 'campus_id') {
  if (/(^|\.)(campus|team)_id$/.test(column)) {
    const teamId = teamScopeOf(user);
    return teamId == null ? query : query.where(column.replace(/campus_id$/, 'team_id'), teamId);
  }
  const campusId = campusScopeOf(user);
  return campusId == null ? query : query.where(column, campusId);
}

// For a record already loaded: other teams' records look exactly like missing ones (404), so
// nothing about them leaks.
export function assertSameTeam(user, teamId, message) {
  const scope = teamScopeOf(user);
  if (scope != null && scope !== teamId) throw notFound(message);
}

// The person must have been given this module (by the master or their campus admin). The master
// never works inside a module.
export function requireModule(key) {
  return (req, _res, next) => {
    if (!req.user) return next(new Error('requireModule() used before requireAuth'));
    if (req.user.role === ROLES.MASTER || req.user.role === ROLES.OWNER || !req.user.modules?.includes(key)) {
      return next(forbidden('You do not have access to this part of the system.'));
    }
    next();
  };
}

// For pages shared by several modules (money pages): any one of the modules is enough. Each page then
// narrows itself to one module the person really has (see pickMoneyModule).
export function requireAnyModule(keys) {
  return (req, _res, next) => {
    if (!req.user) return next(new Error('requireAnyModule() used before requireAuth'));
    if (
      req.user.role === ROLES.MASTER ||
      req.user.role === ROLES.OWNER ||
      !keys.some((k) => req.user.modules?.includes(k))
    ) {
      return next(forbidden('You do not have access to this part of the system.'));
    }
    next();
  };
}

export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) return next(new Error('requireRole() used before requireAuth'));
    if (!roles.includes(req.user.role)) return next(forbidden());
    next();
  };
}
