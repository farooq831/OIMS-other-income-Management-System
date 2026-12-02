// Phase B of Short Courses (14 Nov 2026): the money of every module goes through the same payments table,
// tagged with its module. Deposits are sent per module. A short-course payment belongs to one booking.
import { config } from '../../config.js';

export async function up(knex) {
  await knex.raw('ALTER TABLE payments ALTER COLUMN order_id DROP NOT NULL');
  await knex.schema.alterTable('payments', (t) => {
    t.integer('short_booking_id').references('short_bookings.id');
    t.text('module_key').notNullable().defaultTo('books');
  });
  await knex.raw(`ALTER TABLE payments
    ADD CONSTRAINT payments_one_source CHECK ((order_id IS NULL) <> (short_booking_id IS NULL)),
    ADD CONSTRAINT payments_module_matches CHECK (
      (module_key = 'books' AND order_id IS NOT NULL) OR (module_key = 'short' AND short_booking_id IS NOT NULL))`);
  await knex.raw(
    'CREATE UNIQUE INDEX payments_one_per_short_booking ON payments (short_booking_id) WHERE short_booking_id IS NOT NULL',
  );
  await knex.raw('CREATE INDEX payments_team_module_day ON payments (team_id, module_key, received_at)');

  await knex.schema.alterTable('deposits', (t) => t.text('module_key').notNullable().defaultTo('books'));
  await knex.schema.alterTable('deposit_days', (t) => t.text('module_key').notNullable().defaultTo('books'));
  await knex.raw('CREATE INDEX deposits_team_module ON deposits (team_id, module_key)');
  await knex.raw('CREATE INDEX deposit_days_team_module_day ON deposit_days (team_id, module_key, day)');

  // Short bookings made before this change get their payment record now.
  await knex.raw(`INSERT INTO payments
      (short_booking_id, module_key, campus_id, team_id, method, amount_paisa, reference, reference_key,
       proof_file, proof_mime, received_by, received_at, verification_status, verified_by, verified_at)
    SELECT id, 'short', campus_id, team_id, method, total_paisa, reference, reference_key,
       proof_file, proof_mime, created_by, created_at, 'verified', created_by, created_at
    FROM short_bookings WHERE deleted_at IS NULL`);

  // The app may never DELETE from payments by itself; deleting a short booking goes through this function,
  // which refuses when the cash was already handed to the accountant.
  const {
    rows: [{ schema }],
  } = await knex.raw('SELECT current_schema() AS schema');
  const fn = `${knex.client.wrapIdentifier(schema)}.delete_short_booking_payment(integer)`;
  await knex.raw(`
    CREATE FUNCTION ${fn} RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = ${knex.client.wrapIdentifier(schema)}
    AS $$
    BEGIN
      IF EXISTS (SELECT 1 FROM payments WHERE short_booking_id = $1 AND cash_handover_id IS NOT NULL) THEN
        RAISE EXCEPTION 'short_cash_handed_over';
      END IF;
      DELETE FROM payments WHERE short_booking_id = $1;
    END
    $$`);
  await knex.raw(`REVOKE ALL ON FUNCTION ${fn} FROM PUBLIC`);
  await knex.raw(`GRANT EXECUTE ON FUNCTION ${fn} TO ??`, [config.db.app.user]);
}

export async function down(knex) {
  const {
    rows: [{ schema }],
  } = await knex.raw('SELECT current_schema() AS schema');
  await knex.raw(`DROP FUNCTION ${knex.client.wrapIdentifier(schema)}.delete_short_booking_payment(integer)`);
  await knex.raw('DROP INDEX deposit_days_team_module_day');
  await knex.raw('DROP INDEX deposits_team_module');
  await knex.schema.alterTable('deposit_days', (t) => t.dropColumn('module_key'));
  await knex.schema.alterTable('deposits', (t) => t.dropColumn('module_key'));
  await knex.raw('DELETE FROM payments WHERE short_booking_id IS NOT NULL');
  await knex.raw('DROP INDEX payments_team_module_day');
  await knex.raw('DROP INDEX payments_one_per_short_booking');
  await knex.raw('ALTER TABLE payments DROP CONSTRAINT payments_module_matches, DROP CONSTRAINT payments_one_source');
  await knex.schema.alterTable('payments', (t) => {
    t.dropColumn('module_key');
    t.dropColumn('short_booking_id');
  });
  await knex.raw('ALTER TABLE payments ALTER COLUMN order_id SET NOT NULL');
}
