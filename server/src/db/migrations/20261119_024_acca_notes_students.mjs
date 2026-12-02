// ACCA Notes correction (owner, 19 Nov 2026): the notes are sold to outside customers too, so there is no
// ACCA registration number, and the "next paper date" belongs to CBE Unfreeze Paper, not here. A sale now
// keeps the student's name, father name and mobile number (all required), and the notes sold.
// Sales saved while testing keep their other facts; their missing father name is stored as an empty text.
export async function up(knex) {
  await knex.raw('DROP INDEX IF EXISTS acca_bookings_reg_no_index');
  await knex.schema.alterTable('acca_bookings', (t) => {
    t.dropColumn('reg_no');
    t.text('father_name').notNullable().defaultTo('');
  });
  await knex.raw("UPDATE acca_bookings SET mobile = '' WHERE mobile IS NULL");
  await knex.raw('ALTER TABLE acca_bookings ALTER COLUMN mobile SET NOT NULL');
  await knex.raw('ALTER TABLE acca_bookings ALTER COLUMN father_name DROP DEFAULT');
  await knex.raw('CREATE INDEX acca_bookings_mobile_index ON acca_bookings (mobile)');
  await knex.schema.alterTable('acca_booking_lines', (t) => t.dropColumn('next_date'));
}

export async function down(knex) {
  await knex.schema.alterTable('acca_booking_lines', (t) => t.date('next_date').notNullable().defaultTo(knex.fn.now()));
  await knex.raw('DROP INDEX acca_bookings_mobile_index');
  await knex.raw('ALTER TABLE acca_bookings ALTER COLUMN mobile DROP NOT NULL');
  await knex.schema.alterTable('acca_bookings', (t) => {
    t.dropColumn('father_name');
    t.text('reg_no').notNullable().defaultTo('');
    t.index(['reg_no']);
  });
}
