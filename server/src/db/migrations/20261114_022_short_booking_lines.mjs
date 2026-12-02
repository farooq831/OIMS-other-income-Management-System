// Short Courses: one booking (one receipt, one payment) can hold several courses (owner request 14 Nov 2026).
// Each line keeps its own price and the approved discount applied to it. The booking keeps the totals;
// short_bookings.course_name holds the course names joined with commas, for lists and searching.
export async function up(knex) {
  await knex.schema.createTable('short_booking_lines', (t) => {
    t.increments('id');
    t.integer('booking_id').notNullable().references('short_bookings.id');
    t.integer('line_no').notNullable();
    t.integer('course_id').notNullable().references('short_courses.id');
    t.text('course_name').notNullable();
    t.bigInteger('price_paisa').notNullable();
    t.bigInteger('discount_paisa').notNullable().defaultTo(0);
    t.bigInteger('amount_paisa').notNullable();
    t.unique(['booking_id', 'line_no']);
    t.index(['booking_id']);
  });
  await knex.raw(`ALTER TABLE short_booking_lines
    ADD CONSTRAINT short_booking_lines_money CHECK (
      price_paisa > 0 AND discount_paisa >= 0 AND discount_paisa < price_paisa AND amount_paisa = price_paisa - discount_paisa)`);
  // Bookings made so far have exactly one course.
  await knex.raw(`INSERT INTO short_booking_lines (booking_id, line_no, course_id, course_name, price_paisa, discount_paisa, amount_paisa)
    SELECT id, 1, course_id, course_name, price_paisa, discount_paisa, total_paisa FROM short_bookings`);
}

export async function down(knex) {
  await knex.schema.dropTable('short_booking_lines');
}
