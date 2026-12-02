// Owner decision 5 Nov 2026: a campus admin can delete an order that has not gone to the vendor yet.
// The order, its books and its payments disappear completely (reports, cash balances, bank transfers),
// and one locked note stays in the audit history.
//
// The app role may still never DELETE from payments by itself (see the accounting migration). Deleting goes
// through this one function, which checks the rules itself:
//   - every book of the order is still "booked" and in no vendor pickup;
//   - no cash of the order has been handed to the accountant yet.
import { config } from '../../config.js';

export async function up(knex) {
  const {
    rows: [{ schema }],
  } = await knex.raw('SELECT current_schema() AS schema');
  const fn = `${knex.client.wrapIdentifier(schema)}.delete_unsent_order(integer)`;
  await knex.raw(`
    CREATE FUNCTION ${fn} RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = ${knex.client.wrapIdentifier(schema)}
    AS $$
    BEGIN
      IF EXISTS (SELECT 1 FROM order_lines WHERE order_id = $1 AND (line_status <> 'booked' OR pickup_id IS NOT NULL)) THEN
        RAISE EXCEPTION 'order_already_sent';
      END IF;
      IF EXISTS (SELECT 1 FROM payments WHERE order_id = $1 AND cash_handover_id IS NOT NULL) THEN
        RAISE EXCEPTION 'order_cash_handed_over';
      END IF;
      DELETE FROM payments WHERE order_id = $1;
      DELETE FROM order_lines WHERE order_id = $1;
      DELETE FROM orders WHERE id = $1;
    END
    $$`);
  await knex.raw(`REVOKE ALL ON FUNCTION ${fn} FROM PUBLIC`);
  await knex.raw(`GRANT EXECUTE ON FUNCTION ${fn} TO ??`, [config.db.app.user]);
}

export async function down(knex) {
  const {
    rows: [{ schema }],
  } = await knex.raw('SELECT current_schema() AS schema');
  await knex.raw(`DROP FUNCTION ${knex.client.wrapIdentifier(schema)}.delete_unsent_order(integer)`);
}
