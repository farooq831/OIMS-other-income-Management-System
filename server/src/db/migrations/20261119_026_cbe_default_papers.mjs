// CBE Unfreeze Paper admins start with the standard paper list (owner, 19 Nov 2026): nine papers at Rs 2,000.
// Admins who already have the module get it now; later admins get it when the master gives them the module.
// A paper an admin already has (same name) is left alone. Admins can edit, hide, delete or add papers.
// The list is written out here on purpose: a migration must keep working even when the app's own list changes.
const CBE_DEFAULT_FEE_PAISA = 200_000;
const CBE_DEFAULT_PAPERS = [
  'LW-GLOBAL/F4 - Corporate and Business Law',
  'FA1 - Recording Financial Transactions',
  'MA1 - Management Information',
  'FA2 - Maintaining Financial Records',
  'MA2 - Managing Costs and Finance',
  'FBT/F1 - Business and Technology',
  'FMA/F2 - Management Accounting',
  'FFA/F3 - Financial Accounting',
  'LW-ENG/F4 - Corporate and Business Law',
];

const key = (name) => name.trim().replace(/\s+/g, ' ').toLowerCase();

export async function up(knex) {
  const admins = await knex('users as u')
    .join('user_modules as m', 'm.user_id', 'u.id')
    .where({ 'u.role': 'campus_admin', 'm.module_key': 'cbe' })
    .select('u.id');
  for (const { id } of admins) {
    await knex('cbe_papers')
      .insert(
        CBE_DEFAULT_PAPERS.map((name) => ({
          team_id: id,
          name,
          name_key: key(name),
          price_paisa: CBE_DEFAULT_FEE_PAISA,
          created_by: id,
        })),
      )
      .onConflict(['team_id', 'name_key'])
      .ignore();
  }
}

// Papers may already be on registrations, so nothing is removed on the way back.
export async function down() {}
