// Owner request 10 Nov 2026: a "master" role that only manages the accounts of campus admins and the
// accountant. The master belongs to no campus, like the accountant.
export async function up(knex) {
  await knex.raw(`ALTER TABLE users
    DROP CONSTRAINT users_role,
    DROP CONSTRAINT users_campus_by_role,
    ADD CONSTRAINT users_role CHECK (role IN ('campus_admin', 'staff', 'accountant', 'master')),
    ADD CONSTRAINT users_campus_by_role CHECK ((role IN ('accountant', 'master')) = (campus_id IS NULL))`);
}

export async function down(knex) {
  await knex.raw(`ALTER TABLE users
    DROP CONSTRAINT users_role,
    DROP CONSTRAINT users_campus_by_role,
    ADD CONSTRAINT users_role CHECK (role IN ('campus_admin', 'staff', 'accountant')),
    ADD CONSTRAINT users_campus_by_role CHECK ((role = 'accountant') = (campus_id IS NULL))`);
}
