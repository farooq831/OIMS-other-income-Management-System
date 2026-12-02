// 19 Nov 2026 (owner): CBE papers have a code and a name shown in separate columns (for example code FA1, name
// "Recording Financial Transactions"). Until now both were stored together in one text ("FA1 - Recording ...").
// Existing papers and registration lines are split at the first " - "; one without it gets the whole text as
// the name and its first word as the code. The code is what must be different within one admin's list.
const split = (text) => {
  const i = text.indexOf(' - ');
  if (i > 0) return { code: text.slice(0, i).trim(), name: text.slice(i + 3).trim() };
  const [first, ...rest] = text.trim().split(/\s+/);
  return { code: first, name: rest.join(' ') || text.trim() };
};
const key = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase();

export async function up(knex) {
  await knex.schema.alterTable('cbe_papers', (t) => {
    t.text('code');
    t.text('code_key');
  });
  await knex.schema.alterTable('cbe_booking_lines', (t) => t.text('paper_code'));

  for (const p of await knex('cbe_papers').select('id', 'name')) {
    const { code, name } = split(p.name);
    await knex('cbe_papers')
      .where({ id: p.id })
      .update({ code, code_key: key(code), name });
  }
  for (const l of await knex('cbe_booking_lines').select('id', 'paper_name')) {
    const { code, name } = split(l.paper_name);
    await knex('cbe_booking_lines').where({ id: l.id }).update({ paper_code: code, paper_name: name });
  }

  await knex.raw('ALTER TABLE cbe_papers ALTER COLUMN code SET NOT NULL, ALTER COLUMN code_key SET NOT NULL');
  await knex.raw('ALTER TABLE cbe_booking_lines ALTER COLUMN paper_code SET NOT NULL');
  // The code, not the name, must differ (two papers may share a name, like the two Corporate and Business Law).
  await knex.raw('ALTER TABLE cbe_papers DROP CONSTRAINT cbe_papers_team_id_name_key_unique');
  await knex.schema.alterTable('cbe_papers', (t) => t.dropColumn('name_key'));
  await knex.raw('CREATE UNIQUE INDEX cbe_papers_team_code ON cbe_papers (team_id, code_key)');
}

export async function down(knex) {
  await knex.raw('DROP INDEX cbe_papers_team_code');
  await knex.schema.alterTable('cbe_papers', (t) => t.text('name_key'));
  await knex.raw("UPDATE cbe_papers SET name = code || ' - ' || name, name_key = lower(code || ' - ' || name)");
  await knex.raw("UPDATE cbe_booking_lines SET paper_name = paper_code || ' - ' || paper_name");
  await knex.raw('ALTER TABLE cbe_papers ALTER COLUMN name_key SET NOT NULL');
  await knex.raw('ALTER TABLE cbe_papers ADD CONSTRAINT cbe_papers_team_id_name_key_unique UNIQUE (team_id, name_key)');
  await knex.schema.alterTable('cbe_booking_lines', (t) => t.dropColumn('paper_code'));
  await knex.schema.alterTable('cbe_papers', (t) => {
    t.dropColumn('code');
    t.dropColumn('code_key');
  });
}
