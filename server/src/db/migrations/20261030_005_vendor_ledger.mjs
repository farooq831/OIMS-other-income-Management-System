// Phase 5: reprints (reissues) with vendor credits, monthly vendor statements and vendor payments.
import { config } from '../../config.js';

export async function up(knex) {
  const appRole = config.db.app.user;

  await knex.schema.createTable('vendor_statements', (t) => {
    t.increments('id');
    t.date('month').notNullable().unique(); // first day of the month (Pakistan time)
    t.timestamp('period_end', { useTz: true }).notNullable(); // everything delivered before this moment
    t.integer('line_count').notNullable();
    t.integer('pages').notNullable();
    t.bigInteger('gross_paisa').notNullable();
    t.bigInteger('credits_paisa').notNullable();
    t.bigInteger('total_paisa').notNullable();
    t.integer('edited_line_count').notNullable();
    t.integer('created_by').notNullable().references('users.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw(`ALTER TABLE vendor_statements
    ADD CONSTRAINT vendor_statements_counts CHECK (line_count >= 0 AND pages >= 0 AND edited_line_count >= 0),
    ADD CONSTRAINT vendor_statements_money CHECK (
      gross_paisa >= 0 AND credits_paisa >= 0 AND total_paisa = gross_paisa - credits_paisa),
    ADD CONSTRAINT vendor_statements_first_day CHECK (extract(day FROM month) = 1)`);

  await knex.schema.createTable('vendor_payments', (t) => {
    t.increments('id');
    t.integer('statement_id').notNullable().references('vendor_statements.id');
    t.bigInteger('amount_paisa').notNullable();
    t.text('method').notNullable();
    t.text('reference');
    t.text('note');
    t.timestamp('paid_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('recorded_by').notNullable().references('users.id');
    t.index(['statement_id']);
  });
  await knex.raw(`ALTER TABLE vendor_payments
    ADD CONSTRAINT vendor_payments_amount_positive CHECK (amount_paisa > 0),
    ADD CONSTRAINT vendor_payments_method CHECK (method IN ('cash', 'bank_transfer', 'cheque'))`);

  // Reprint lines go through pickup and delivery like any other line, but may be free.
  await knex.schema.alterTable('order_lines', (t) => {
    t.boolean('is_reissue').notNullable().defaultTo(false);
    t.integer('reissue_of_line_id').references('order_lines.id');
    t.integer('vendor_statement_id').references('vendor_statements.id');
    t.index(['vendor_statement_id']);
  });
  await knex.raw(`ALTER TABLE order_lines
    DROP CONSTRAINT order_lines_amounts_positive,
    DROP CONSTRAINT order_lines_price_floor`);
  await knex.raw(`ALTER TABLE order_lines
    ADD CONSTRAINT order_lines_amounts_positive CHECK (
      student_rate_paisa > 0 AND standard_amount_paisa > 0 AND vendor_rate_paisa > 0 AND vendor_cost_paisa > 0
      AND (amount_paisa > 0 OR (is_reissue AND amount_paisa = 0))),
    ADD CONSTRAINT order_lines_price_floor CHECK (is_reissue OR amount_paisa >= vendor_cost_paisa),
    ADD CONSTRAINT order_lines_reissue_link CHECK (is_reissue = (reissue_of_line_id IS NOT NULL)),
    ADD CONSTRAINT order_lines_billed_when_delivered CHECK (
      vendor_statement_id IS NULL OR line_status IN ('delivered', 'handed_over'))`);
  await knex.raw(
    "CREATE INDEX order_lines_unbilled ON order_lines (delivered_at) WHERE vendor_statement_id IS NULL AND line_status IN ('delivered', 'handed_over')",
  );

  await knex.schema.alterTable('payments', (t) => {
    t.text('purpose').notNullable().defaultTo('order');
  });
  await knex.raw("ALTER TABLE payments ADD CONSTRAINT payments_purpose CHECK (purpose IN ('order', 'reprint_charge'))");

  await knex.schema.createTable('reissues', (t) => {
    t.increments('id');
    t.integer('order_id').notNullable().references('orders.id');
    t.integer('campus_id').notNullable().references('campuses.id');
    t.integer('original_line_id').notNullable().references('order_lines.id');
    t.integer('new_line_id').notNullable().unique().references('order_lines.id');
    t.text('reason').notNullable();
    t.text('note').notNullable();
    t.bigInteger('charge_paisa').notNullable().defaultTo(0);
    t.integer('payment_id').references('payments.id');
    t.boolean('vendor_fault').notNullable().defaultTo(false);
    t.bigInteger('credit_paisa').notNullable().defaultTo(0);
    t.integer('vendor_statement_id').references('vendor_statements.id');
    t.integer('created_by').notNullable().references('users.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['order_id']);
    t.index(['campus_id', 'created_at']);
  });
  await knex.raw(`ALTER TABLE reissues
    ADD CONSTRAINT reissues_reason CHECK (reason IN ('bad_print', 'lost', 'other')),
    ADD CONSTRAINT reissues_note CHECK (length(btrim(note)) >= 3),
    ADD CONSTRAINT reissues_charge CHECK (charge_paisa >= 0 AND ((charge_paisa > 0) = (payment_id IS NOT NULL))),
    ADD CONSTRAINT reissues_credit CHECK (credit_paisa >= 0 AND (vendor_fault = (credit_paisa > 0)))`);
  await knex.raw(
    'CREATE INDEX reissues_unbilled_credits ON reissues (created_at) WHERE vendor_fault AND vendor_statement_id IS NULL',
  );

  // History of money with the vendor is never changed or removed by the app.
  await knex.raw('REVOKE UPDATE, DELETE ON vendor_statements, vendor_payments FROM ??', [appRole]);
  await knex.raw('REVOKE DELETE ON reissues FROM ??', [appRole]);
}

export async function down(knex) {
  await knex.schema.dropTable('reissues');
  await knex.raw('ALTER TABLE payments DROP CONSTRAINT payments_purpose');
  await knex.schema.alterTable('payments', (t) => t.dropColumn('purpose'));
  await knex.raw('DROP INDEX order_lines_unbilled');
  await knex.raw(`ALTER TABLE order_lines
    DROP CONSTRAINT order_lines_amounts_positive,
    DROP CONSTRAINT order_lines_price_floor,
    DROP CONSTRAINT order_lines_reissue_link,
    DROP CONSTRAINT order_lines_billed_when_delivered`);
  await knex.schema.alterTable('order_lines', (t) => {
    t.dropIndex(['vendor_statement_id']);
    t.dropColumns('is_reissue', 'reissue_of_line_id', 'vendor_statement_id');
  });
  await knex.raw(`ALTER TABLE order_lines
    ADD CONSTRAINT order_lines_amounts_positive CHECK (
      student_rate_paisa > 0 AND standard_amount_paisa > 0 AND amount_paisa > 0
      AND vendor_rate_paisa > 0 AND vendor_cost_paisa > 0),
    ADD CONSTRAINT order_lines_price_floor CHECK (amount_paisa >= vendor_cost_paisa)`);
  await knex.schema.dropTable('vendor_payments');
  await knex.schema.dropTable('vendor_statements');
}
