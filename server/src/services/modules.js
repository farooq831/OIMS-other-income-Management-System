// OIMS modules: which income types exist and which people may use them.
// The master gives modules to campus admins and accountants; a campus admin gives some of their own
// modules to their staff. The server checks this on every request (see requireModule in scope.js).
import { BOOKS_MODULE, CBE_DEFAULT_FEE_PAISA, CBE_DEFAULT_PAPERS, MONEY_MODULES, ROLES } from '@skans/shared';
import { badRequest, forbidden } from '../errors.js';

export async function listModules(q) {
  const rows = await q('modules').orderBy('sort_order').select('key', 'name', 'available');
  return rows.map((m) => ({ key: m.key, name: m.name, available: m.available }));
}

export async function modulesOf(q, userId) {
  const rows = await q('user_modules').where({ user_id: userId }).orderBy('module_key').select('module_key');
  return rows.map((r) => r.module_key);
}

export async function assertAssignable(q, keys) {
  if (!keys.length) return;
  const ok = await q('modules').whereIn('key', keys).where({ available: true }).select('key');
  if (ok.length !== keys.length) {
    const message = 'One of these sections is not available yet.';
    throw badRequest(message, { modules: message });
  }
}

// Gives a CBE Unfreeze Paper admin the standard paper list (a paper they already have is left alone).
export async function seedCbeDefaultPapers(q, adminId) {
  const rows = CBE_DEFAULT_PAPERS.map((p) => ({
    team_id: adminId,
    code: p.code,
    code_key: p.code.trim().replace(/\s+/g, ' ').toLowerCase(),
    name: p.name,
    price_paisa: CBE_DEFAULT_FEE_PAISA,
    created_by: adminId,
  }));
  // A paper with the same code (that is not deleted) is left alone.
  await q('cbe_papers').insert(rows).onConflict(q.raw('(team_id, code_key) WHERE deleted_at IS NULL')).ignore();
}

// Makes the person's modules exactly `keys`. Returns what was added and removed.
export async function setModules(trx, userId, keys, grantedBy) {
  const current = await modulesOf(trx, userId);
  const added = keys.filter((k) => !current.includes(k));
  const removed = current.filter((k) => !keys.includes(k));
  if (removed.length) await trx('user_modules').where({ user_id: userId }).whereIn('module_key', removed).del();
  if (added.length) {
    await trx('user_modules').insert(added.map((k) => ({ user_id: userId, module_key: k, granted_by: grantedBy })));
    // A campus admin who is given CBE Unfreeze Paper starts with the standard paper list.
    if (added.includes('cbe')) {
      const person = await trx('users').where({ id: userId }).first('role');
      if (person?.role === ROLES.CAMPUS_ADMIN) await seedCbeDefaultPapers(trx, userId);
    }
  }
  return { added, removed };
}

// When a module is taken from a campus admin, that admin's staff lose it too: they work only under
// their admin, so nobody would be responsible for that work.
export async function pruneStaffModules(trx, adminId, removedKeys) {
  return trx('user_modules')
    .whereIn('module_key', removedKeys)
    .whereIn('user_id', trx('users').where({ team_id: adminId, role: ROLES.STAFF }).select('id'))
    .del();
}

// The module whose money a page shows. A person may only ask for one of their own money modules; when they
// do not ask, Book Sales comes first. (Staff, admins and accountants only; the master has no modules.)
export function pickMoneyModule(user, requested) {
  const mine = (user.modules ?? []).filter((k) => MONEY_MODULES.includes(k));
  if (!mine.length) throw forbidden('You do not have access to this part of the system.');
  if (requested) {
    if (!mine.includes(requested)) throw forbidden('You do not have access to that section.');
    return requested;
  }
  return mine.includes(BOOKS_MODULE) ? BOOKS_MODULE : mine[0];
}

// Available modules that no active accountant handles: their cash would have nobody to receive it.
export async function modulesWithoutAccountant(q) {
  const rows = await q('modules as m')
    .where('m.available', true)
    .whereNotExists(
      q('user_modules as um')
        .join('users as u', 'u.id', 'um.user_id')
        .whereRaw('um.module_key = m.key')
        .where({ 'u.role': ROLES.ACCOUNTANT, 'u.active': true }),
    )
    .orderBy('m.sort_order')
    .select('m.key', 'm.name');
  return rows;
}
