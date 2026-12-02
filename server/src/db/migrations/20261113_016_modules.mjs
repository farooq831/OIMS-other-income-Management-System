// OIMS step 1: modules (income types) and who may use them.
// Book Sales is module 1: everyone who works with books today (campus admins, staff, accountant) is
// given it, so nothing changes for them. The other modules are listed but not available yet.
const MODULES = [
  ['books', 'Book Sales', true, 1],
  ['acca', 'ACCA Notes', false, 2],
  ['cbe', 'CBE Unfreeze Paper', false, 3],
  ['short', 'Short Courses', false, 4],
  ['canteen', 'Canteen', false, 5],
  ['scrap', 'Scrap Sale', false, 6],
];

export async function up(knex) {
  await knex.schema.createTable('modules', (t) => {
    t.text('key').primary();
    t.text('name').notNullable();
    t.boolean('available').notNullable().defaultTo(false);
    t.integer('sort_order').notNullable();
  });
  await knex('modules').insert(
    MODULES.map(([key, name, available, sort_order]) => ({ key, name, available, sort_order })),
  );

  await knex.schema.createTable('user_modules', (t) => {
    t.integer('user_id').notNullable().references('users.id');
    t.text('module_key').notNullable().references('modules.key');
    t.integer('granted_by').references('users.id');
    t.timestamp('granted_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.primary(['user_id', 'module_key']);
    t.index('module_key');
  });

  // Everyone except the master (who manages accounts only) keeps working with books.
  await knex.raw(`INSERT INTO user_modules (user_id, module_key)
    SELECT id, 'books' FROM users WHERE role IN ('campus_admin', 'staff', 'accountant')`);
}

export async function down(knex) {
  await knex.schema.dropTable('user_modules');
  await knex.schema.dropTable('modules');
}
