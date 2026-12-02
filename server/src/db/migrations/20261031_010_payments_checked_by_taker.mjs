// Owner decision 31 Oct 2026: the person who takes a payment checks it before giving the receipt.
// Payments still waiting for the accountant's check are marked as checked by the person who took them.
// (The real database has no orders yet; this only affects practice and test data.)
export async function up(knex) {
  await knex.raw(`UPDATE payments
    SET verification_status = 'verified', verified_by = received_by, verified_at = received_at
    WHERE verification_status = 'unverified'`);
}

export async function down() {
  // Nothing to undo: the earlier "not checked" state cannot be told apart afterwards.
}
