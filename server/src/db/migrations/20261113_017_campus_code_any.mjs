// Owner request 13 Nov 2026: the campus code may also contain digits (and be 1 to 10 characters), e.g. "12".
// It is still capital letters and digits only, with no spaces or dashes, because it is printed in order
// numbers such as ZITM-000123.
export async function up(knex) {
  await knex.raw(`ALTER TABLE campuses
    DROP CONSTRAINT campuses_code_format,
    ADD CONSTRAINT campuses_code_format CHECK (code ~ '^[A-Z0-9]{1,10}$')`);
}

export async function down(knex) {
  await knex.raw(`ALTER TABLE campuses
    DROP CONSTRAINT campuses_code_format,
    ADD CONSTRAINT campuses_code_format CHECK (code ~ '^[A-Z]{2,10}$')`);
}
