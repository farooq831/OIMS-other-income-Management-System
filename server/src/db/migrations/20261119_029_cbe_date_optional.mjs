// 19 Nov 2026 (owner): the date of the next paper is optional on a CBE registration (the student may not know it yet).
export async function up(knex) {
  await knex.raw('ALTER TABLE cbe_booking_lines ALTER COLUMN next_date DROP NOT NULL');
}

export async function down(knex) {
  await knex.raw('UPDATE cbe_booking_lines SET next_date = CURRENT_DATE WHERE next_date IS NULL');
  await knex.raw('ALTER TABLE cbe_booking_lines ALTER COLUMN next_date SET NOT NULL');
}
