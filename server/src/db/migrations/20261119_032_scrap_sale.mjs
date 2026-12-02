// Module 6 "Scrap Sale" (owner request 19 Nov 2026): the campus sells scrap to a buyer. Staff or the campus admin
// take a sale: the buyer's name, one or more items (an item name and its price each) and the PDF of the mail
// attachment (required, kept in the system). The buyer pays in full, cash or bank transfer, through the same
// payments table, deposits and accountant pages as the other modules, and gets a receipt.
import { config } from '../../config.js';

export async function up(knex) {
  await knex.schema.alterTable('campus_order_counters', (t) => {
    t.integer('last_scrap_number').notNullable().defaultTo(0);
  });

  await knex.schema.createTable('scrap_bookings', (t) => {
    t.increments('id');
    t.integer('campus_id').notNullable().references('campuses.id');
    t.integer('team_id').notNullable().references('users.id');
    t.integer('seq').notNullable();
    t.text('number').notNullable();
    t.text('buyer_name').notNullable();
    t.text('items_summary').notNullable(); // the item names joined, for lists and search
    t.bigInteger('total_paisa').notNullable();
    t.text('method').notNullable();
    t.text('reference');
    t.text('reference_key');
    t.text('proof_file');
    t.text('proof_mime');
    t.text('mail_file').notNullable(); // the PDF of the mail attachment (random file name)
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
  await knex.raw(`ALTER TABLE scrap_bookings
    ADD CONSTRAINT scrap_bookings_total_positive CHECK (total_paisa > 0),
    ADD CONSTRAINT scrap_bookings_method_known CHECK (method IN ('cash', 'bank_transfer')),
    ADD CONSTRAINT scrap_bookings_transfer_proof CHECK (method <> 'bank_transfer' OR proof_file IS NOT NULL),
    ADD CONSTRAINT scrap_bookings_delete_facts CHECK (
      (deleted_at IS NULL) = (deleted_by IS NULL AND delete_reason IS NULL))`);
  await knex.raw(
    "CREATE UNIQUE INDEX scrap_bookings_unique_reference ON scrap_bookings (reference_key) WHERE method = 'bank_transfer' AND reference_key IS NOT NULL",
  );

  await knex.schema.createTable('scrap_booking_lines', (t) => {
    t.increments('id');
    t.integer('booking_id').notNullable().references('scrap_bookings.id');
    t.integer('line_no').notNullable();
    t.text('item_name').notNullable();
    t.bigInteger('amount_paisa').notNullable();
    t.unique(['booking_id', 'line_no']);
    t.index(['booking_id']);
  });
  await knex.raw('ALTER TABLE scrap_booking_lines ADD CONSTRAINT scrap_booking_lines_amount CHECK (amount_paisa > 0)');

  // The payment goes into the shared payments table, now with a sixth kind of owner.
  await knex.schema.alterTable('payments', (t) => {
    t.integer('scrap_booking_id').references('scrap_bookings.id');
  });
  await knex.raw('ALTER TABLE payments DROP CONSTRAINT payments_one_source, DROP CONSTRAINT payments_module_matches');
  await knex.raw(`ALTER TABLE payments
    ADD CONSTRAINT payments_one_source CHECK (
      num_nonnulls(order_id, short_booking_id, acca_booking_id, cbe_booking_id, canteen_booking_id, scrap_booking_id) = 1),
    ADD CONSTRAINT payments_module_matches CHECK (
      (module_key = 'books' AND order_id IS NOT NULL)
      OR (module_key = 'short' AND short_booking_id IS NOT NULL)
      OR (module_key = 'acca' AND acca_booking_id IS NOT NULL)
      OR (module_key = 'cbe' AND cbe_booking_id IS NOT NULL)
      OR (module_key = 'canteen' AND canteen_booking_id IS NOT NULL)
      OR (module_key = 'scrap' AND scrap_booking_id IS NOT NULL))`);
  await knex.raw(
    'CREATE UNIQUE INDEX payments_one_per_scrap_booking ON payments (scrap_booking_id) WHERE scrap_booking_id IS NOT NULL',
  );

  const {
    rows: [{ schema }],
  } = await knex.raw('SELECT current_schema() AS schema');
  const fn = `${knex.client.wrapIdentifier(schema)}.delete_scrap_booking_payment(integer)`;
  await knex.raw(`
    CREATE FUNCTION ${fn} RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = ${knex.client.wrapIdentifier(schema)}
    AS $$
    BEGIN
      IF EXISTS (SELECT 1 FROM payments WHERE scrap_booking_id = $1 AND cash_handover_id IS NOT NULL) THEN
        RAISE EXCEPTION 'scrap_cash_handed_over';
      END IF;
      DELETE FROM payments WHERE scrap_booking_id = $1;
    END
    $$`);
  await knex.raw(`REVOKE ALL ON FUNCTION ${fn} FROM PUBLIC`);
  await knex.raw(`GRANT EXECUTE ON FUNCTION ${fn} TO ??`, [config.db.app.user]);

  await knex('modules').where({ key: 'scrap' }).update({ available: true });
}

export async function down(knex) {
  await knex('modules').where({ key: 'scrap' }).update({ available: false });
  const {
    rows: [{ schema }],
  } = await knex.raw('SELECT current_schema() AS schema');
  await knex.raw(`DROP FUNCTION ${knex.client.wrapIdentifier(schema)}.delete_scrap_booking_payment(integer)`);
  await knex.raw('DELETE FROM payments WHERE scrap_booking_id IS NOT NULL');
  await knex.raw('DROP INDEX payments_one_per_scrap_booking');
  await knex.raw('ALTER TABLE payments DROP CONSTRAINT payments_module_matches, DROP CONSTRAINT payments_one_source');
  await knex.raw(`ALTER TABLE payments
    ADD CONSTRAINT payments_one_source CHECK (
      num_nonnulls(order_id, short_booking_id, acca_booking_id, cbe_booking_id, canteen_booking_id) = 1),
    ADD CONSTRAINT payments_module_matches CHECK (
      (module_key = 'books' AND order_id IS NOT NULL)
      OR (module_key = 'short' AND short_booking_id IS NOT NULL)
      OR (module_key = 'acca' AND acca_booking_id IS NOT NULL)
      OR (module_key = 'cbe' AND cbe_booking_id IS NOT NULL)
      OR (module_key = 'canteen' AND canteen_booking_id IS NOT NULL))`);
  await knex.schema.alterTable('payments', (t) => t.dropColumn('scrap_booking_id'));
  await knex.schema.dropTable('scrap_booking_lines');
  await knex.schema.dropTable('scrap_bookings');
  await knex.schema.alterTable('campus_order_counters', (t) => t.dropColumn('last_scrap_number'));
}
