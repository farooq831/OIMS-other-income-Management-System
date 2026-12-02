// Owner decision: pages can be changed after payment. Extra pages are paid in cash as a separate payment.
export async function up(knex) {
  await knex.raw('ALTER TABLE payments DROP CONSTRAINT payments_purpose');
  await knex.raw(
    "ALTER TABLE payments ADD CONSTRAINT payments_purpose CHECK (purpose IN ('order', 'reprint_charge', 'extra_pages'))",
  );
}

export async function down(knex) {
  await knex.raw('ALTER TABLE payments DROP CONSTRAINT payments_purpose');
  await knex.raw("ALTER TABLE payments ADD CONSTRAINT payments_purpose CHECK (purpose IN ('order', 'reprint_charge'))");
}
