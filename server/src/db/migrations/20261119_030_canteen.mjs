// Module 5 "Canteen" (owner request 19 Nov 2026): the canteen owner pays a rent bill and an electricity bill.
// Each campus admin keeps a list of canteens (owner name and the campus the canteen is on). Staff pick a canteen
// and take one receipt for one or more bills (each: rent or electricity, the month, the amount, and the bill's
// picture or PDF, which must be attached and is kept in the system). Payment in full, cash or bank transfer,
// through the same payments table, deposits and accountant pages as the other modules.
import { config } from '../../config.js';

export async function up(knex) {
  await knex.schema.createTable('canteens', (t) => {
    t.increments('id');
    t.integer('team_id').notNullable().references('users.id');
    t.text('owner_name').notNullable();
    t.text('owner_key').notNullable();
    t.integer('canteen_campus_id').notNullable().references('campuses.id');
    t.boolean('active').notNullable().defaultTo(true);
    t.integer('created_by').notNullable().references('users.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('deleted_at', { useTz: true });
    t.integer('deleted_by').references('users.id');
  });
  await knex.raw(
    'ALTER TABLE canteens ADD CONSTRAINT canteens_delete_facts CHECK ((deleted_at IS NULL) = (deleted_by IS NULL))',
  );
  // One owner per campus in an admin's list (a deleted canteen can be added again).
  await knex.raw(
    'CREATE UNIQUE INDEX canteens_team_owner_campus ON canteens (team_id, owner_key, canteen_campus_id) WHERE deleted_at IS NULL',
  );

  await knex.schema.alterTable('campus_order_counters', (t) => {
    t.integer('last_canteen_number').notNullable().defaultTo(0);
  });

  await knex.schema.createTable('canteen_bookings', (t) => {
    t.increments('id');
    t.integer('campus_id').notNullable().references('campuses.id'); // where the receipt was written
    t.integer('team_id').notNullable().references('users.id');
    t.integer('seq').notNullable();
    t.text('number').notNullable();
    t.integer('canteen_id').notNullable().references('canteens.id');
    t.text('owner_name').notNullable(); // what the receipt showed, even if the canteen is renamed later
    t.integer('canteen_campus_id').notNullable().references('campuses.id');
    t.text('bills_summary').notNullable(); // "Rent bill, Electricity bill", for lists and search
    t.bigInteger('total_paisa').notNullable();
    t.text('method').notNullable();
    t.text('reference');
    t.text('reference_key');
    t.text('proof_file');
    t.text('proof_mime');
    t.integer('created_by').notNullable().references('users.id');
    t.uuid('idempotency_key').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('deleted_at', { useTz: true });
    t.integer('deleted_by').references('users.id');
    t.text('delete_reason');
    t.unique(['campus_id', 'seq']);
    t.unique(['created_by', 'idempotency_key']);
    t.index(['team_id', 'created_at']);
  });
  await knex.raw(`ALTER TABLE canteen_bookings
    ADD CONSTRAINT canteen_bookings_total_positive CHECK (total_paisa > 0),
    ADD CONSTRAINT canteen_bookings_method_known CHECK (method IN ('cash', 'bank_transfer')),
    ADD CONSTRAINT canteen_bookings_transfer_proof CHECK (method <> 'bank_transfer' OR proof_file IS NOT NULL),
    ADD CONSTRAINT canteen_bookings_delete_facts CHECK (
      (deleted_at IS NULL) = (deleted_by IS NULL AND delete_reason IS NULL))`);
  await knex.raw(
    "CREATE UNIQUE INDEX canteen_bookings_unique_reference ON canteen_bookings (reference_key) WHERE method = 'bank_transfer' AND reference_key IS NOT NULL",
  );

  await knex.schema.createTable('canteen_booking_lines', (t) => {
    t.increments('id');
    t.integer('booking_id').notNullable().references('canteen_bookings.id');
    t.integer('line_no').notNullable();
    t.text('bill_type').notNullable();
    t.date('period').notNullable(); // the first day of the month the bill is for
    t.bigInteger('amount_paisa').notNullable();
    t.text('bill_file').notNullable(); // the attached picture or PDF of the bill (random file name)
    t.text('bill_mime').notNullable();
    t.unique(['booking_id', 'line_no']);
    t.index(['booking_id']);
  });
  await knex.raw(`ALTER TABLE canteen_booking_lines
    ADD CONSTRAINT canteen_booking_lines_type CHECK (bill_type IN ('rent', 'electricity')),
    ADD CONSTRAINT canteen_booking_lines_amount CHECK (amount_paisa > 0)`);

  // The payment goes into the shared payments table, now with a fifth kind of owner.
  await knex.schema.alterTable('payments', (t) => {
    t.integer('canteen_booking_id').references('canteen_bookings.id');
  });
  await knex.raw('ALTER TABLE payments DROP CONSTRAINT payments_one_source, DROP CONSTRAINT payments_module_matches');
  await knex.raw(`ALTER TABLE payments
    ADD CONSTRAINT payments_one_source CHECK (
      num_nonnulls(order_id, short_booking_id, acca_booking_id, cbe_booking_id, canteen_booking_id) = 1),
    ADD CONSTRAINT payments_module_matches CHECK (
      (module_key = 'books' AND order_id IS NOT NULL)
      OR (module_key = 'short' AND short_booking_id IS NOT NULL)
      OR (module_key = 'acca' AND acca_booking_id IS NOT NULL)
      OR (module_key = 'cbe' AND cbe_booking_id IS NOT NULL)
      OR (module_key = 'canteen' AND canteen_booking_id IS NOT NULL))`);
  await knex.raw(
    'CREATE UNIQUE INDEX payments_one_per_canteen_booking ON payments (canteen_booking_id) WHERE canteen_booking_id IS NOT NULL',
  );

  const {
    rows: [{ schema }],
  } = await knex.raw('SELECT current_schema() AS schema');
  const fn = `${knex.client.wrapIdentifier(schema)}.delete_canteen_booking_payment(integer)`;
  await knex.raw(`
    CREATE FUNCTION ${fn} RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = ${knex.client.wrapIdentifier(schema)}
    AS $$
    BEGIN
      IF EXISTS (SELECT 1 FROM payments WHERE canteen_booking_id = $1 AND cash_handover_id IS NOT NULL) THEN
        RAISE EXCEPTION 'canteen_cash_handed_over';
      END IF;
      DELETE FROM payments WHERE canteen_booking_id = $1;
    END
    $$`);
  await knex.raw(`REVOKE ALL ON FUNCTION ${fn} FROM PUBLIC`);
  await knex.raw(`GRANT EXECUTE ON FUNCTION ${fn} TO ??`, [config.db.app.user]);

  await knex('modules').where({ key: 'canteen' }).update({ available: true });
}

export async function down(knex) {
  await knex('modules').where({ key: 'canteen' }).update({ available: false });
  const {
    rows: [{ schema }],
  } = await knex.raw('SELECT current_schema() AS schema');
  await knex.raw(`DROP FUNCTION ${knex.client.wrapIdentifier(schema)}.delete_canteen_booking_payment(integer)`);
  await knex.raw('DELETE FROM payments WHERE canteen_booking_id IS NOT NULL');
  await knex.raw('DROP INDEX payments_one_per_canteen_booking');
  await knex.raw('ALTER TABLE payments DROP CONSTRAINT payments_module_matches, DROP CONSTRAINT payments_one_source');
  await knex.raw(`ALTER TABLE payments
    ADD CONSTRAINT payments_one_source CHECK (
      num_nonnulls(order_id, short_booking_id, acca_booking_id, cbe_booking_id) = 1),
    ADD CONSTRAINT payments_module_matches CHECK (
      (module_key = 'books' AND order_id IS NOT NULL)
      OR (module_key = 'short' AND short_booking_id IS NOT NULL)
      OR (module_key = 'acca' AND acca_booking_id IS NOT NULL)
      OR (module_key = 'cbe' AND cbe_booking_id IS NOT NULL))`);
  await knex.schema.alterTable('payments', (t) => t.dropColumn('canteen_booking_id'));
  await knex.schema.dropTable('canteen_booking_lines');
  await knex.schema.dropTable('canteen_bookings');
  await knex.schema.alterTable('campus_order_counters', (t) => t.dropColumn('last_canteen_number'));
  await knex.schema.dropTable('canteens');
}
