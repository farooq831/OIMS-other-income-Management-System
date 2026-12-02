// Owner request 2 Dec 2026: an "owner" role above the master. It sees every account (who created whom) and can
// change passwords, sign people out and turn accounts on or off. It never sees sales, balances or reports,
// and belongs to no campus or team.
export async function up(knex) {
  await knex.raw(`ALTER TABLE users
    DROP CONSTRAINT users_role,
    DROP CONSTRAINT users_campus_by_role,
    ADD CONSTRAINT users_role CHECK (role IN ('campus_admin', 'staff', 'accountant', 'master', 'owner')),
    ADD CONSTRAINT users_campus_by_role CHECK ((role IN ('accountant', 'master', 'owner')) = (campus_id IS NULL))`);
}

export async function down(knex) {
  await knex.raw(`ALTER TABLE users
    DROP CONSTRAINT users_role,
    DROP CONSTRAINT users_campus_by_role,
    ADD CONSTRAINT users_role CHECK (role IN ('campus_admin', 'staff', 'accountant', 'master')),
    ADD CONSTRAINT users_campus_by_role CHECK ((role IN ('accountant', 'master')) = (campus_id IS NULL))`);
}
