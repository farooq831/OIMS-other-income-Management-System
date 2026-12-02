// Module 2 "Short Courses" (owner requests 13-14 Nov 2026).
// Each campus admin keeps their own course list (name, price, optional approved discount). Staff of the
// team book a student into a course and take the full payment (cash or bank transfer). The booking is
// kept with its own payment fields; a booking is never edited on price/course, and only the admin can
// delete it (soft delete with a written reason).
export async function up(knex) {
  await knex.schema.createTable('short_courses', (t) => {
    t.increments('id');
    t.integer('team_id').notNullable().references('users.id');
    t.text('name').notNullable();
    t.text('name_key').notNullable();
    t.bigInteger('price_paisa').notNullable();
    t.bigInteger('discount_paisa');
    t.boolean('active').notNullable().defaultTo(true);
    t.integer('created_by').notNullable().references('users.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['team_id', 'name_key']);
  });
  await knex.raw(`ALTER TABLE short_courses
    ADD CONSTRAINT short_courses_price_positive CHECK (price_paisa > 0),
    ADD CONSTRAINT short_courses_discount_valid CHECK (discount_paisa IS NULL OR (discount_paisa > 0 AND discount_paisa < price_paisa))`);

  await knex.schema.alterTable('campus_order_counters', (t) => {
    t.integer('last_short_number').notNullable().defaultTo(0);
  });

  await knex.schema.createTable('short_bookings', (t) => {
    t.increments('id');
    t.integer('campus_id').notNullable().references('campuses.id');
    t.integer('team_id').notNullable().references('users.id');
    t.integer('seq').notNullable();
    t.text('number').notNullable();
    t.text('student_name').notNullable();
    t.text('father_name').notNullable();
    t.date('dob').notNullable();
    t.text('mobile').notNullable();
    t.text('address').notNullable();
    t.integer('course_id').notNullable().references('short_courses.id');
    t.text('course_name').notNullable(); // what the receipt showed, even if the course is renamed later
    t.bigInteger('price_paisa').notNullable();
    t.bigInteger('discount_paisa').notNullable().defaultTo(0);
    t.bigInteger('total_paisa').notNullable();
    t.text('method').notNullable();
    t.text('reference');
    t.text('reference_key');
    t.text('proof_file');
    t.text('proof_mime');
    t.integer('created_by').notNullable().references('users.id');
    t.uuid('idempotency_key').notNullable();
    t.integer('edit_count').notNullable().defaultTo(0);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('deleted_at', { useTz: true });
    t.integer('deleted_by').references('users.id');
    t.text('delete_reason');
    t.unique(['campus_id', 'seq']);
    t.unique(['created_by', 'idempotency_key']);
    t.index(['team_id', 'created_at']);
    t.index(['mobile']);
  });
  await knex.raw(`ALTER TABLE short_bookings
    ADD CONSTRAINT short_bookings_money CHECK (price_paisa > 0 AND discount_paisa >= 0 AND discount_paisa < price_paisa
      AND total_paisa = price_paisa - discount_paisa),
    ADD CONSTRAINT short_bookings_method_known CHECK (method IN ('cash', 'bank_transfer')),
    ADD CONSTRAINT short_bookings_transfer_proof CHECK (method <> 'bank_transfer' OR proof_file IS NOT NULL),
    ADD CONSTRAINT short_bookings_delete_facts CHECK (
      (deleted_at IS NULL) = (deleted_by IS NULL AND delete_reason IS NULL))`);
  await knex.raw(
    "CREATE UNIQUE INDEX short_bookings_unique_reference ON short_bookings (reference_key) WHERE method = 'bank_transfer' AND reference_key IS NOT NULL",
  );

  await knex('modules').where({ key: 'short' }).update({ available: true });
}

export async function down(knex) {
  await knex('modules').where({ key: 'short' }).update({ available: false });
  await knex.schema.dropTable('short_bookings');
  await knex.schema.alterTable('campus_order_counters', (t) => t.dropColumn('last_short_number'));
  await knex.schema.dropTable('short_courses');
}
