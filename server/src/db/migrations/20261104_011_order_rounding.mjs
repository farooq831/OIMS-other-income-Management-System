// Owner request 4 Nov 2026: the student pays a whole multiple of Rs 10 (no coins to give back).
// The order total is the exact page price rounded UP to the next Rs 10. The rounding part is kept
// on the order, so the exact price of the pages is always total_paisa - rounding_paisa.
export async function up(knex) {
  await knex.raw(`ALTER TABLE orders
    ADD COLUMN rounding_paisa BIGINT NOT NULL DEFAULT 0,
    ADD CONSTRAINT orders_rounding_range CHECK (rounding_paisa >= 0 AND rounding_paisa < 1000)`);
}

export async function down(knex) {
  await knex.raw('ALTER TABLE orders DROP CONSTRAINT orders_rounding_range, DROP COLUMN rounding_paisa');
}
