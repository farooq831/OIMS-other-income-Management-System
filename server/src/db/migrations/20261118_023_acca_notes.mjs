// Module 3 "ACCA Notes" (owner request 18 Nov 2026).
// Each campus admin keeps a paper list (name and a fixed price). Staff sell notes: the receipt shows the
// ACCA registration number, student name, paper name and the date of the student's next paper. The date is
// typed at the sale and kept only with that sale (no paper calendar). Payment in full: cash or bank transfer,
// through the same payments table, deposits and accountant pages as the other modules.
import { config } from '../../config.js';

export async function up(knex) {
  await knex.schema.createTable('acca_papers', (t) => {
    t.increments('id');
    t.integer('team_id').notNullable().references('users.id');
    t.text('name').notNullable();
    t.text('name_key').notNullable();
    t.bigInteger('price_paisa').notNullable();
    t.boolean('active').notNullable().defaultTo(true);
    t.integer('created_by').notNullable().references('users.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['team_id', 'name_key']);
  });
  await knex.raw('ALTER TABLE acca_papers ADD CONSTRAINT acca_papers_price_positive CHECK (price_paisa > 0)');

  await knex.schema.alterTable('campus_order_counters', (t) => {
    t.integer('last_acca_number').notNullable().defaultTo(0);
  });

  await knex.schema.createTable('acca_bookings', (t) => {
    t.increments('id');
    t.integer('campus_id').notNullable().references('campuses.id');
    t.integer('team_id').notNullable().references('users.id');
    t.integer('seq').notNullable();
    t.text('number').notNullable();
    t.text('reg_no').notNullable();
    t.text('student_name').notNullable();
    t.text('mobile'); // optional
    t.text('paper_name').notNullable(); // all paper names joined, for lists and search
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
    t.index(['reg_no']);
  });
  await knex.raw(`ALTER TABLE acca_bookings
    ADD CONSTRAINT acca_bookings_total_positive CHECK (total_paisa > 0),
    ADD CONSTRAINT acca_bookings_method_known CHECK (method IN ('cash', 'bank_transfer')),
    ADD CONSTRAINT acca_bookings_transfer_proof CHECK (method <> 'bank_transfer' OR proof_file IS NOT NULL),
    ADD CONSTRAINT acca_bookings_delete_facts CHECK (
      (deleted_at IS NULL) = (deleted_by IS NULL AND delete_reason IS NULL))`);
  await knex.raw(
    "CREATE UNIQUE INDEX acca_bookings_unique_reference ON acca_bookings (reference_key) WHERE method = 'bank_transfer' AND reference_key IS NOT NULL",
  );

  await knex.schema.createTable('acca_booking_lines', (t) => {
    t.increments('id');
    t.integer('booking_id').notNullable().references('acca_bookings.id');
    t.integer('line_no').notNullable();
    t.integer('paper_id').notNullable().references('acca_papers.id');
    t.text('paper_name').notNullable();
    t.date('next_date').notNullable(); // the student's next paper, printed on the receipt
    t.bigInteger('price_paisa').notNullable();
    t.unique(['booking_id', 'line_no']);
    t.index(['booking_id']);
  });
  await knex.raw('ALTER TABLE acca_booking_lines ADD CONSTRAINT acca_booking_lines_price CHECK (price_paisa > 0)');

  // The payment of a sale goes into the shared payments table, now with a third kind of owner.
  await knex.schema.alterTable('payments', (t) => {
    t.integer('acca_booking_id').references('acca_bookings.id');
  });
  await knex.raw(`ALTER TABLE payments
    DROP CONSTRAINT payments_one_source,
    DROP CONSTRAINT payments_module_matches`);
  await knex.raw(`ALTER TABLE payments
    ADD CONSTRAINT payments_one_source CHECK (num_nonnulls(order_id, short_booking_id, acca_booking_id) = 1),
    ADD CONSTRAINT payments_module_matches CHECK (
      (module_key = 'books' AND order_id IS NOT NULL)
      OR (module_key = 'short' AND short_booking_id IS NOT NULL)
      OR (module_key = 'acca' AND acca_booking_id IS NOT NULL))`);
  await knex.raw(
    'CREATE UNIQUE INDEX payments_one_per_acca_booking ON payments (acca_booking_id) WHERE acca_booking_id IS NOT NULL',
  );

  // Same rule as for short courses: the app never DELETEs payments itself; this function removes the payment
  // of a deleted sale and refuses when the cash was already handed to the accountant.
  const {
    rows: [{ schema }],
  } = await knex.raw('SELECT current_schema() AS schema');
  const fn = `${knex.client.wrapIdentifier(schema)}.delete_acca_booking_payment(integer)`;
  await knex.raw(`
    CREATE FUNCTION ${fn} RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = ${knex.client.wrapIdentifier(schema)}
    AS $$
    BEGIN
      IF EXISTS (SELECT 1 FROM payments WHERE acca_booking_id = $1 AND cash_handover_id IS NOT NULL) THEN
        RAISE EXCEPTION 'acca_cash_handed_over';
      END IF;
      DELETE FROM payments WHERE acca_booking_id = $1;
    END
    $$`);
  await knex.raw(`REVOKE ALL ON FUNCTION ${fn} FROM PUBLIC`);
  await knex.raw(`GRANT EXECUTE ON FUNCTION ${fn} TO ??`, [config.db.app.user]);

  await knex('modules').where({ key: 'acca' }).update({ available: true });
}

export async function down(knex) {
  await knex('modules').where({ key: 'acca' }).update({ available: false });
  const {
    rows: [{ schema }],
  } = await knex.raw('SELECT current_schema() AS schema');
  await knex.raw(`DROP FUNCTION ${knex.client.wrapIdentifier(schema)}.delete_acca_booking_payment(integer)`);
  await knex.raw('DELETE FROM payments WHERE acca_booking_id IS NOT NULL');
  await knex.raw('DROP INDEX payments_one_per_acca_booking');
  await knex.raw('ALTER TABLE payments DROP CONSTRAINT payments_module_matches, DROP CONSTRAINT payments_one_source');
  await knex.raw(`ALTER TABLE payments
    ADD CONSTRAINT payments_one_source CHECK ((order_id IS NULL) <> (short_booking_id IS NULL)),
    ADD CONSTRAINT payments_module_matches CHECK (
      (module_key = 'books' AND order_id IS NOT NULL) OR (module_key = 'short' AND short_booking_id IS NOT NULL))`);
  await knex.schema.alterTable('payments', (t) => t.dropColumn('acca_booking_id'));
  await knex.schema.dropTable('acca_booking_lines');
  await knex.schema.dropTable('acca_bookings');
  await knex.schema.alterTable('campus_order_counters', (t) => t.dropColumn('last_acca_number'));
  await knex.schema.dropTable('acca_papers');
}
