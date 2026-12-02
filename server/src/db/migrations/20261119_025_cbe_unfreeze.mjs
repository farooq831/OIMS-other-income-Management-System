// Module 4 "CBE Unfreeze Paper" (owner request 19 Nov 2026).
// A registration only: staff take the order, print the receipt and the record is saved (nothing tracks
// whether the student attends). Each campus admin keeps a paper list (name and a fixed fee). A registration
// has the ACCA registration number, the student's name and one or more papers, each with the date of the
// student's next paper (kept only with that registration). Payment in full, cash or bank transfer, through
// the same payments table, deposits and accountant pages as the other modules.
import { config } from '../../config.js';

export async function up(knex) {
  await knex.schema.createTable('cbe_papers', (t) => {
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
  await knex.raw('ALTER TABLE cbe_papers ADD CONSTRAINT cbe_papers_price_positive CHECK (price_paisa > 0)');

  await knex.schema.alterTable('campus_order_counters', (t) => {
    t.integer('last_cbe_number').notNullable().defaultTo(0);
  });

  await knex.schema.createTable('cbe_bookings', (t) => {
    t.increments('id');
    t.integer('campus_id').notNullable().references('campuses.id');
    t.integer('team_id').notNullable().references('users.id');
    t.integer('seq').notNullable();
    t.text('number').notNullable();
    t.text('reg_no').notNullable();
    t.text('student_name').notNullable();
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
  await knex.raw(`ALTER TABLE cbe_bookings
    ADD CONSTRAINT cbe_bookings_total_positive CHECK (total_paisa > 0),
    ADD CONSTRAINT cbe_bookings_method_known CHECK (method IN ('cash', 'bank_transfer')),
    ADD CONSTRAINT cbe_bookings_transfer_proof CHECK (method <> 'bank_transfer' OR proof_file IS NOT NULL),
    ADD CONSTRAINT cbe_bookings_delete_facts CHECK (
      (deleted_at IS NULL) = (deleted_by IS NULL AND delete_reason IS NULL))`);
  await knex.raw(
    "CREATE UNIQUE INDEX cbe_bookings_unique_reference ON cbe_bookings (reference_key) WHERE method = 'bank_transfer' AND reference_key IS NOT NULL",
  );

  await knex.schema.createTable('cbe_booking_lines', (t) => {
    t.increments('id');
    t.integer('booking_id').notNullable().references('cbe_bookings.id');
    t.integer('line_no').notNullable();
    t.integer('paper_id').notNullable().references('cbe_papers.id');
    t.text('paper_name').notNullable();
    t.date('next_date').notNullable(); // the student's next paper, printed on the receipt
    t.bigInteger('price_paisa').notNullable();
    t.unique(['booking_id', 'line_no']);
    t.index(['booking_id']);
  });
  await knex.raw('ALTER TABLE cbe_booking_lines ADD CONSTRAINT cbe_booking_lines_price CHECK (price_paisa > 0)');

  // The payment goes into the shared payments table, now with a fourth kind of owner.
  await knex.schema.alterTable('payments', (t) => {
    t.integer('cbe_booking_id').references('cbe_bookings.id');
  });
  await knex.raw(`ALTER TABLE payments
    DROP CONSTRAINT payments_one_source,
    DROP CONSTRAINT payments_module_matches`);
  await knex.raw(`ALTER TABLE payments
    ADD CONSTRAINT payments_one_source CHECK (
      num_nonnulls(order_id, short_booking_id, acca_booking_id, cbe_booking_id) = 1),
    ADD CONSTRAINT payments_module_matches CHECK (
      (module_key = 'books' AND order_id IS NOT NULL)
      OR (module_key = 'short' AND short_booking_id IS NOT NULL)
      OR (module_key = 'acca' AND acca_booking_id IS NOT NULL)
      OR (module_key = 'cbe' AND cbe_booking_id IS NOT NULL))`);
  await knex.raw(
    'CREATE UNIQUE INDEX payments_one_per_cbe_booking ON payments (cbe_booking_id) WHERE cbe_booking_id IS NOT NULL',
  );

  // The app never DELETEs payments itself; this function removes the payment of a deleted registration and
  // refuses when the cash was already handed to the accountant.
  const {
    rows: [{ schema }],
  } = await knex.raw('SELECT current_schema() AS schema');
  const fn = `${knex.client.wrapIdentifier(schema)}.delete_cbe_booking_payment(integer)`;
  await knex.raw(`
    CREATE FUNCTION ${fn} RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = ${knex.client.wrapIdentifier(schema)}
    AS $$
    BEGIN
      IF EXISTS (SELECT 1 FROM payments WHERE cbe_booking_id = $1 AND cash_handover_id IS NOT NULL) THEN
        RAISE EXCEPTION 'cbe_cash_handed_over';
      END IF;
      DELETE FROM payments WHERE cbe_booking_id = $1;
    END
    $$`);
  await knex.raw(`REVOKE ALL ON FUNCTION ${fn} FROM PUBLIC`);
  await knex.raw(`GRANT EXECUTE ON FUNCTION ${fn} TO ??`, [config.db.app.user]);

  await knex('modules').where({ key: 'cbe' }).update({ available: true });
}

export async function down(knex) {
  await knex('modules').where({ key: 'cbe' }).update({ available: false });
  const {
    rows: [{ schema }],
  } = await knex.raw('SELECT current_schema() AS schema');
  await knex.raw(`DROP FUNCTION ${knex.client.wrapIdentifier(schema)}.delete_cbe_booking_payment(integer)`);
  await knex.raw('DELETE FROM payments WHERE cbe_booking_id IS NOT NULL');
  await knex.raw('DROP INDEX payments_one_per_cbe_booking');
  await knex.raw('ALTER TABLE payments DROP CONSTRAINT payments_module_matches, DROP CONSTRAINT payments_one_source');
  await knex.raw(`ALTER TABLE payments
    ADD CONSTRAINT payments_one_source CHECK (num_nonnulls(order_id, short_booking_id, acca_booking_id) = 1),
    ADD CONSTRAINT payments_module_matches CHECK (
      (module_key = 'books' AND order_id IS NOT NULL)
      OR (module_key = 'short' AND short_booking_id IS NOT NULL)
      OR (module_key = 'acca' AND acca_booking_id IS NOT NULL))`);
  await knex.schema.alterTable('payments', (t) => t.dropColumn('cbe_booking_id'));
  await knex.schema.dropTable('cbe_booking_lines');
  await knex.schema.dropTable('cbe_bookings');
  await knex.schema.alterTable('campus_order_counters', (t) => t.dropColumn('last_cbe_number'));
  await knex.schema.dropTable('cbe_papers');
}
