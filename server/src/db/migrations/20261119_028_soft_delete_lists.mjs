// 19 Nov 2026 (owner): nothing an admin deletes may vanish, so it can be audited later. Deleted short courses,
// ACCA notes and CBE papers stay in their tables, marked with who deleted them and when (they are hidden from
// staff and the admin's normal list, and shown in a "Deleted" list). Names or codes can be used again after a
// delete, so the "must be different" rule now applies to papers that are not deleted.
const TABLES = [
  {
    table: 'short_courses',
    constraint: 'short_courses_team_id_name_key_unique',
    columns: 'team_id, name_key',
    index: 'short_courses_team_name',
  },
  {
    table: 'acca_papers',
    constraint: 'acca_papers_team_id_name_key_unique',
    columns: 'team_id, name_key',
    index: 'acca_papers_team_name',
  },
  { table: 'cbe_papers', index: 'cbe_papers_team_code', columns: 'team_id, code_key', replaceIndex: true },
];

export async function up(knex) {
  for (const t of TABLES) {
    await knex.schema.alterTable(t.table, (c) => {
      c.timestamp('deleted_at', { useTz: true });
      c.integer('deleted_by').references('users.id');
    });
    await knex.raw(
      `ALTER TABLE ${t.table} ADD CONSTRAINT ${t.table}_delete_facts CHECK ((deleted_at IS NULL) = (deleted_by IS NULL))`,
    );
    if (t.replaceIndex) await knex.raw(`DROP INDEX ${t.index}`);
    else await knex.raw(`ALTER TABLE ${t.table} DROP CONSTRAINT ${t.constraint}`);
    await knex.raw(`CREATE UNIQUE INDEX ${t.index} ON ${t.table} (${t.columns}) WHERE deleted_at IS NULL`);
  }
}

export async function down(knex) {
  for (const t of TABLES) {
    await knex.raw(`DROP INDEX ${t.index}`);
    await knex.raw(
      `DELETE FROM ${t.table} WHERE deleted_at IS NOT NULL AND id NOT IN (SELECT ${t.table === 'short_courses' ? 'course_id' : 'paper_id'} FROM ${t.table === 'short_courses' ? 'short_booking_lines' : t.table === 'acca_papers' ? 'acca_booking_lines' : 'cbe_booking_lines'})`,
    );
    await knex.raw(`ALTER TABLE ${t.table} DROP CONSTRAINT ${t.table}_delete_facts`);
    await knex.schema.alterTable(t.table, (c) => {
      c.dropColumn('deleted_by');
      c.dropColumn('deleted_at');
    });
    if (t.replaceIndex) await knex.raw(`CREATE UNIQUE INDEX ${t.index} ON ${t.table} (${t.columns})`);
    else await knex.raw(`ALTER TABLE ${t.table} ADD CONSTRAINT ${t.constraint} UNIQUE (${t.columns})`);
  }
}
