// Owner decision 10 Nov 2026: one course code is one book, also guaranteed by the database.
// If older duplicates still exist, this stops with a clear message instead of changing anything:
// the campus admin joins them first (Books page > Delete > move the orders to the correct book).
export async function up(knex) {
  const { rows } = await knex.raw(
    `SELECT course_code, count(*) AS books FROM books WHERE merged_into_id IS NULL
     GROUP BY course_code HAVING count(*) > 1 ORDER BY course_code`,
  );
  if (rows.length) {
    const list = rows.map((r) => `${r.course_code} (${r.books} books)`).join(', ');
    throw new Error(
      `Some course codes belong to more than one book: ${list}. Join them on the Books page first, then run the migration again.`,
    );
  }
  await knex.raw('CREATE UNIQUE INDEX books_one_per_course_code ON books (course_code) WHERE merged_into_id IS NULL');
}

export async function down(knex) {
  await knex.raw('DROP INDEX IF EXISTS books_one_per_course_code');
}
