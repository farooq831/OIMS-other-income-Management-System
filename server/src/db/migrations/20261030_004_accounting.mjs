// Phase 4: the accountant checks payments and collects cash from staff.
import { config } from '../../config.js';

export async function up(knex) {
  await knex.schema.createTable('cash_handovers', (t) => {
    t.increments('id');
    t.integer('staff_id').notNullable().references('users.id');
    t.integer('campus_id').references('campuses.id');
    t.bigInteger('amount_paisa').notNullable();
    t.integer('payment_count').notNullable();
    t.integer('accountant_id').notNullable().references('users.id');
    t.timestamp('handed_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.text('note');
    t.index(['staff_id', 'handed_at']);
    t.index(['handed_at']);
  });
  await knex.raw(`ALTER TABLE cash_handovers
    ADD CONSTRAINT cash_handovers_amount_positive CHECK (amount_paisa > 0 AND payment_count > 0)`);

  await knex.schema.alterTable('payments', (t) => {
    t.integer('cash_handover_id').references('cash_handovers.id');
    t.index(['cash_handover_id']);
  });
  await knex.raw(`ALTER TABLE payments
    ADD CONSTRAINT payments_handover_only_cash CHECK (cash_handover_id IS NULL OR method = 'cash'),
    ADD CONSTRAINT payments_handover_means_checked CHECK (cash_handover_id IS NULL OR verification_status = 'verified'),
    ADD CONSTRAINT payments_verification_facts CHECK (
      (verification_status = 'unverified') = (verified_by IS NULL AND verified_at IS NULL)),
    ADD CONSTRAINT payments_rejection_note CHECK (
      verification_status <> 'rejected' OR length(btrim(verification_note)) >= 3)`);
  // Fast "cash not yet handed over" per staff member.
  await knex.raw(
    "CREATE INDEX payments_cash_outstanding ON payments (received_by) WHERE method = 'cash' AND cash_handover_id IS NULL",
  );
  // The money trail is never deleted.
  await knex.raw('REVOKE DELETE ON cash_handovers, payments FROM ??', [config.db.app.user]);
}

export async function down(knex) {
  await knex.raw(`ALTER TABLE payments
    DROP CONSTRAINT payments_handover_only_cash,
    DROP CONSTRAINT payments_handover_means_checked,
    DROP CONSTRAINT payments_verification_facts,
    DROP CONSTRAINT payments_rejection_note`);
  await knex.raw('DROP INDEX payments_cash_outstanding');
  await knex.schema.alterTable('payments', (t) => {
    t.dropIndex(['cash_handover_id']);
    t.dropColumn('cash_handover_id');
  });
  await knex.schema.dropTable('cash_handovers');
}
