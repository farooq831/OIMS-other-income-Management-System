export async function up(knex) {
  // Course codes imported from the university list (autocomplete only; no titles).
  await knex.schema.createTable('course_codes', (t) => {
    t.increments('id');
    t.text('code').notNullable().unique();
    t.text('source').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw(
    "ALTER TABLE course_codes ADD CONSTRAINT course_codes_upper CHECK (code = upper(code) AND code <> '')",
  );
  await knex.raw('CREATE INDEX course_codes_prefix ON course_codes (code text_pattern_ops)');

  // Students are shared by both campuses: the VU ID is the unique key.
  await knex.schema.createTable('students', (t) => {
    t.increments('id');
    t.text('vu_id').notNullable().unique();
    t.text('name').notNullable();
    t.text('phone').notNullable();
    t.integer('created_by').notNullable().references('users.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw(`ALTER TABLE students
    ADD CONSTRAINT students_vu_id_format CHECK (vu_id ~ '^[A-Z0-9]{5,20}$'),
    ADD CONSTRAINT students_name_present CHECK (btrim(name) <> ''),
    ADD CONSTRAINT students_phone_format CHECK (phone ~ '^\\+\\?[0-9]{7,15}$')`); // "\?" = literal ? for knex
  await knex.raw('CREATE INDEX students_vu_prefix ON students (vu_id text_pattern_ops)');
  await knex.raw('CREATE INDEX students_phone_prefix ON students (phone text_pattern_ops)');

  // Books: campus-agnostic, added by staff at booking time. Duplicates are merged by an admin.
  await knex.schema.createTable('books', (t) => {
    t.increments('id');
    t.text('course_code').notNullable();
    t.text('title').notNullable();
    t.integer('merged_into_id').references('books.id');
    t.integer('created_by').notNullable().references('users.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw(`ALTER TABLE books
    ADD COLUMN title_key text GENERATED ALWAYS AS (lower(regexp_replace(btrim(title), '\\s+', ' ', 'g'))) STORED,
    ADD CONSTRAINT books_code_upper CHECK (course_code = upper(course_code) AND course_code <> ''),
    ADD CONSTRAINT books_title_present CHECK (btrim(title) <> ''),
    ADD CONSTRAINT books_not_merged_into_self CHECK (merged_into_id IS NULL OR merged_into_id <> id)`);
  await knex.raw(
    'CREATE UNIQUE INDEX books_unique_active ON books (course_code, title_key) WHERE merged_into_id IS NULL',
  );
  await knex.raw('CREATE INDEX books_code_prefix ON books (course_code text_pattern_ops) WHERE merged_into_id IS NULL');

  // One row per campus; locking it with UPDATE ... RETURNING hands out order numbers without gaps
  // or duplicates, even when many staff save at the same moment.
  await knex.schema.createTable('campus_order_counters', (t) => {
    t.integer('campus_id').primary().references('campuses.id');
    t.integer('last_number').notNullable().defaultTo(0);
  });

  await knex.schema.createTable('orders', (t) => {
    t.increments('id');
    t.integer('campus_id').notNullable().references('campuses.id');
    t.integer('order_seq').notNullable();
    t.text('order_number').notNullable().unique();
    t.integer('student_id').notNullable().references('students.id');
    // Name and phone as given on this order, so old receipts never change.
    t.text('student_name').notNullable();
    t.text('student_phone').notNullable();
    t.integer('total_pages').notNullable();
    t.bigInteger('total_paisa').notNullable();
    t.bigInteger('vendor_cost_paisa').notNullable();
    t.boolean('has_price_override').notNullable().defaultTo(false);
    t.boolean('edited_after_payment').notNullable().defaultTo(false);
    t.integer('edit_count').notNullable().defaultTo(0);
    t.uuid('idempotency_key').notNullable();
    t.integer('created_by').notNullable().references('users.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['campus_id', 'order_seq']);
    t.unique(['created_by', 'idempotency_key']);
    t.index(['campus_id', 'created_at']);
    t.index(['created_by', 'created_at']);
    t.index(['student_id']);
  });
  await knex.raw(`ALTER TABLE orders
    ADD CONSTRAINT orders_seq_positive CHECK (order_seq > 0),
    ADD CONSTRAINT orders_pages_positive CHECK (total_pages > 0),
    ADD CONSTRAINT orders_amounts_positive CHECK (total_paisa > 0 AND vendor_cost_paisa > 0),
    ADD CONSTRAINT orders_price_floor CHECK (total_paisa >= vendor_cost_paisa)`);

  await knex.schema.createTable('order_lines', (t) => {
    t.increments('id');
    t.integer('order_id').notNullable().references('orders.id');
    t.smallint('line_no').notNullable();
    t.integer('book_id').notNullable().references('books.id');
    t.text('course_code').notNullable();
    t.text('title').notNullable();
    t.text('page_ranges').notNullable();
    t.integer('page_count').notNullable();
    t.integer('book_total_pages');
    t.bigInteger('student_rate_paisa').notNullable();
    t.bigInteger('standard_amount_paisa').notNullable();
    t.bigInteger('amount_paisa').notNullable();
    t.bigInteger('override_original_paisa');
    t.bigInteger('override_new_paisa');
    t.text('override_reason');
    t.integer('override_by').references('users.id');
    t.timestamp('override_at', { useTz: true });
    t.bigInteger('vendor_rate_paisa').notNullable();
    t.bigInteger('vendor_cost_paisa').notNullable();
    t.text('line_status').notNullable().defaultTo('booked');
    t.integer('pickup_id');
    t.boolean('edited_after_pickup').notNullable().defaultTo(false);
    t.timestamp('status_changed_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['order_id', 'line_no']);
    t.index(['book_id']);
    t.index(['line_status']);
  });
  await knex.raw(`ALTER TABLE order_lines
    ADD CONSTRAINT order_lines_pages_positive CHECK (page_count > 0 AND (book_total_pages IS NULL OR book_total_pages > 0)),
    ADD CONSTRAINT order_lines_amounts_positive CHECK (
      student_rate_paisa > 0 AND standard_amount_paisa > 0 AND amount_paisa > 0
      AND vendor_rate_paisa > 0 AND vendor_cost_paisa > 0),
    ADD CONSTRAINT order_lines_price_floor CHECK (amount_paisa >= vendor_cost_paisa),
    ADD CONSTRAINT order_lines_status CHECK (line_status IN ('booked', 'with_vendor', 'delivered', 'handed_over')),
    ADD CONSTRAINT order_lines_override_complete CHECK (
      (override_new_paisa IS NULL AND override_original_paisa IS NULL AND override_reason IS NULL AND override_by IS NULL AND override_at IS NULL)
      OR (override_new_paisa IS NOT NULL AND override_original_paisa IS NOT NULL AND length(btrim(override_reason)) >= 3
          AND override_by IS NOT NULL AND override_at IS NOT NULL AND amount_paisa = override_new_paisa))`);

  await knex.schema.createTable('payments', (t) => {
    t.increments('id');
    t.integer('order_id').notNullable().references('orders.id');
    t.integer('campus_id').notNullable().references('campuses.id');
    t.text('method').notNullable();
    t.bigInteger('amount_paisa').notNullable();
    t.text('reference');
    t.text('reference_key');
    t.text('proof_file');
    t.text('proof_mime');
    t.integer('received_by').notNullable().references('users.id');
    t.timestamp('received_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.text('verification_status').notNullable().defaultTo('unverified');
    t.integer('verified_by').references('users.id');
    t.timestamp('verified_at', { useTz: true });
    t.text('verification_note');
    t.index(['order_id']);
    t.index(['campus_id', 'received_at']);
    t.index(['received_by', 'received_at']);
  });
  await knex.raw(`ALTER TABLE payments
    ADD CONSTRAINT payments_amount_positive CHECK (amount_paisa > 0),
    ADD CONSTRAINT payments_method CHECK (method IN ('cash', 'bank_transfer')),
    ADD CONSTRAINT payments_method_details CHECK (
      (method = 'cash' AND reference IS NULL AND reference_key IS NULL AND proof_file IS NULL)
      OR (method = 'bank_transfer' AND reference_key <> '' AND proof_file IS NOT NULL
          AND proof_mime IN ('image/jpeg', 'image/png'))),
    ADD CONSTRAINT payments_verification CHECK (verification_status IN ('unverified', 'verified', 'rejected'))`);
  // A bank reference can be used only once in the whole system.
  await knex.raw(
    "CREATE UNIQUE INDEX payments_unique_bank_reference ON payments (reference_key) WHERE method = 'bank_transfer'",
  );
  await knex.raw("CREATE INDEX payments_unverified ON payments (campus_id) WHERE verification_status = 'unverified'");
}

export async function down(knex) {
  for (const table of [
    'payments',
    'order_lines',
    'orders',
    'campus_order_counters',
    'books',
    'students',
    'course_codes',
  ]) {
    await knex.schema.dropTable(table);
  }
}
