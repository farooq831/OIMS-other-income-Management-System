// 19 Nov 2026 (owner): a canteen may have an agreed monthly rent (optional). The entry screen shows it as a hint and
// the "Who has paid" page marks a month "Part paid" when less rent was paid, or "More than agreed" when more.
export async function up(knex) {
  await knex.schema.alterTable('canteens', (t) => t.bigInteger('agreed_rent_paisa'));
  await knex.raw(
    'ALTER TABLE canteens ADD CONSTRAINT canteens_agreed_rent_positive CHECK (agreed_rent_paisa IS NULL OR agreed_rent_paisa > 0)',
  );
}

export async function down(knex) {
  await knex.raw('ALTER TABLE canteens DROP CONSTRAINT canteens_agreed_rent_positive');
  await knex.schema.alterTable('canteens', (t) => t.dropColumn('agreed_rent_paisa'));
}
