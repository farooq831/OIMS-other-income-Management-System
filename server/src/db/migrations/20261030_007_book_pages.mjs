// Owner request: a book can store its total number of pages (filled in on the New Order screen).
export async function up(knex) {
  await knex.schema.alterTable('books', (t) => {
    t.integer('total_pages');
  });
  await knex.raw(
    'ALTER TABLE books ADD CONSTRAINT books_total_pages_positive CHECK (total_pages IS NULL OR total_pages > 0)',
  );
}

export async function down(knex) {
  await knex.raw('ALTER TABLE books DROP CONSTRAINT books_total_pages_positive');
  await knex.schema.alterTable('books', (t) => t.dropColumn('total_pages'));
}
