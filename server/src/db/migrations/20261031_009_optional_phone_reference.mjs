// Owner decision 31 Oct 2026: the student's phone and the bank reference number are optional.
// A missing value is stored as NULL. A reference that is given stays unique (payments_unique_bank_reference),
// and a bank transfer still needs its picture.
export async function up(knex) {
  await knex.raw('ALTER TABLE students ALTER COLUMN phone DROP NOT NULL');
  await knex.raw('ALTER TABLE orders ALTER COLUMN student_phone DROP NOT NULL');
  await knex.raw(`ALTER TABLE payments
    DROP CONSTRAINT payments_method_details,
    ADD CONSTRAINT payments_method_details CHECK (
      (method = 'cash' AND reference IS NULL AND reference_key IS NULL AND proof_file IS NULL)
      OR (method = 'bank_transfer' AND (reference_key IS NULL OR reference_key <> '') AND proof_file IS NOT NULL
          AND proof_mime IN ('image/jpeg', 'image/png')))`);
}

export async function down(knex) {
  await knex.raw(`ALTER TABLE payments
    DROP CONSTRAINT payments_method_details,
    ADD CONSTRAINT payments_method_details CHECK (
      (method = 'cash' AND reference IS NULL AND reference_key IS NULL AND proof_file IS NULL)
      OR (method = 'bank_transfer' AND reference_key <> '' AND proof_file IS NOT NULL
          AND proof_mime IN ('image/jpeg', 'image/png')))`);
  await knex.raw('ALTER TABLE orders ALTER COLUMN student_phone SET NOT NULL');
  await knex.raw('ALTER TABLE students ALTER COLUMN phone SET NOT NULL');
}
