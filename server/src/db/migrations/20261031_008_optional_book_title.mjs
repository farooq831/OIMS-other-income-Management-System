// Owner decision 31 Oct 2026: the book title is optional. A book without a title is stored with an
// empty title, so there is at most one untitled book per course code (books_unique_active).
export async function up(knex) {
  await knex.raw('ALTER TABLE books DROP CONSTRAINT books_title_present');
}

export async function down(knex) {
  await knex.raw("ALTER TABLE books ADD CONSTRAINT books_title_present CHECK (btrim(title) <> '')");
}
