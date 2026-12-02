// A campus admin hands the campus sales to the accounts office and uploads the receipts;
// the accountant checks them and clears the dues (owner request 5 Nov 2026).
import { config } from '../../config.js';

export async function up(knex) {
  await knex.schema.createTable('deposits', (t) => {
    t.increments('id');
    t.integer('campus_id').notNullable().references('campuses.id');
    t.integer('submitted_by').notNullable().references('users.id');
    t.timestamp('submitted_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.bigInteger('total_paisa').notNullable();
    t.text('note');
    t.text('status').notNullable().defaultTo('pending');
    t.integer('reviewed_by').references('users.id');
    t.timestamp('reviewed_at', { useTz: true });
    t.text('review_note');
    t.index(['campus_id', 'submitted_at']);
    t.index(['status', 'submitted_at']);
  });
  await knex.raw(`ALTER TABLE deposits
    ADD CONSTRAINT deposits_total_positive CHECK (total_paisa > 0),
    ADD CONSTRAINT deposits_status_known CHECK (status IN ('pending', 'approved', 'rejected')),
    ADD CONSTRAINT deposits_review_facts CHECK (
      (status = 'pending') = (reviewed_by IS NULL AND reviewed_at IS NULL)),
    ADD CONSTRAINT deposits_rejection_note CHECK (status <> 'rejected' OR length(btrim(review_note)) >= 3)`);

  // The days a deposit covers, with the amount that was due for each day when it was sent.
  await knex.schema.createTable('deposit_days', (t) => {
    t.increments('id');
    t.integer('deposit_id').notNullable().references('deposits.id');
    t.integer('campus_id').notNullable().references('campuses.id');
    t.date('day').notNullable();
    t.bigInteger('amount_paisa').notNullable();
    t.unique(['deposit_id', 'day']);
    t.index(['campus_id', 'day']);
  });
  await knex.raw('ALTER TABLE deposit_days ADD CONSTRAINT deposit_days_amount_positive CHECK (amount_paisa > 0)');

  await knex.schema.createTable('deposit_receipts', (t) => {
    t.increments('id');
    t.integer('deposit_id').notNullable().references('deposits.id');
    t.text('kind').notNullable();
    t.bigInteger('amount_paisa').notNullable();
    t.text('reference');
    t.text('file').notNullable();
    t.text('mime').notNullable();
    t.index(['deposit_id']);
  });
  await knex.raw(`ALTER TABLE deposit_receipts
    ADD CONSTRAINT deposit_receipts_amount_positive CHECK (amount_paisa > 0),
    ADD CONSTRAINT deposit_receipts_kind_known CHECK (kind IN ('bank_deposit', 'transfer'))`);

  // Once the accountant has decided, the deposit can no longer be changed (not even by the app).
  await knex.raw(`CREATE FUNCTION deposits_locked_after_review() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.status <> 'pending' THEN
        RAISE EXCEPTION 'deposit already reviewed' USING ERRCODE = 'insufficient_privilege';
      END IF;
      RETURN NEW;
    END $$`);
  await knex.raw(`CREATE TRIGGER deposits_lock BEFORE UPDATE ON deposits
    FOR EACH ROW EXECUTE FUNCTION deposits_locked_after_review()`);

  // The money trail is never deleted.
  await knex.raw('REVOKE DELETE ON deposits, deposit_days, deposit_receipts FROM ??', [config.db.app.user]);
}

export async function down(knex) {
  await knex.raw('DROP TRIGGER deposits_lock ON deposits');
  await knex.raw('DROP FUNCTION deposits_locked_after_review()');
  await knex.schema.dropTable('deposit_receipts');
  await knex.schema.dropTable('deposit_days');
  await knex.schema.dropTable('deposits');
}
