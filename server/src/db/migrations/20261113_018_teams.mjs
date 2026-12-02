// Owner decision 13 Nov 2026: the system is role-based and the campus is only a label. Each campus admin
// has their own team: the staff they created, and everything those people book (orders, payments,
// pickups, deposits). Two admins of one campus no longer see each other's staff, orders or dues.
//
// team_id = the user id of the campus admin who owns the team. An admin's own team_id is their own id.
// Existing staff go to the admin who created them; if that is not an admin, to the first admin of their campus.
export async function up(knex) {
  await knex.schema.alterTable('users', (t) => {
    t.integer('team_id').references('users.id');
  });
  await knex.raw("UPDATE users SET team_id = id WHERE role = 'campus_admin'");
  await knex.raw(`UPDATE users s SET team_id = COALESCE(
      (SELECT a.id FROM users a WHERE a.id = s.created_by AND a.role = 'campus_admin'),
      (SELECT min(a.id) FROM users a WHERE a.campus_id = s.campus_id AND a.role = 'campus_admin'))
    WHERE s.role = 'staff'`);
  await knex.raw(`ALTER TABLE users ADD CONSTRAINT users_team_by_role
    CHECK ((role IN ('campus_admin', 'staff')) = (team_id IS NOT NULL))`);
  await knex.raw('CREATE INDEX users_team ON users (team_id, role)');
  // A new campus admin is the head of their own team without anyone having to say so.
  await knex.raw(`CREATE FUNCTION users_admin_team() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.role = 'campus_admin' AND NEW.team_id IS NULL THEN NEW.team_id := NEW.id; END IF;
      RETURN NEW;
    END $$`);
  await knex.raw(`CREATE TRIGGER users_admin_team BEFORE INSERT ON users
    FOR EACH ROW EXECUTE FUNCTION users_admin_team()`);

  // Rows made by a person belong to that person's team.
  for (const [table, who] of [
    ['orders', 'created_by'],
    ['vendor_pickups', 'created_by'],
    ['reissues', 'created_by'],
    ['deposits', 'submitted_by'],
  ]) {
    await knex.schema.alterTable(table, (t) => t.integer('team_id').references('users.id'));
    await knex.raw(`UPDATE ${table} x SET team_id = u.team_id FROM users u WHERE u.id = x.${who}`);
    await knex.raw(`ALTER TABLE ${table} ALTER COLUMN team_id SET NOT NULL`);
    await knex.raw(`CREATE INDEX ${table}_team ON ${table} (team_id)`);
  }
  await knex.schema.alterTable('payments', (t) => t.integer('team_id').references('users.id'));
  await knex.raw('UPDATE payments p SET team_id = o.team_id FROM orders o WHERE o.id = p.order_id');
  await knex.raw('ALTER TABLE payments ALTER COLUMN team_id SET NOT NULL');
  await knex.raw('CREATE INDEX payments_team_received ON payments (team_id, received_at)');

  await knex.schema.alterTable('deposit_days', (t) => t.integer('team_id').references('users.id'));
  await knex.raw('UPDATE deposit_days d SET team_id = x.team_id FROM deposits x WHERE x.id = d.deposit_id');
  await knex.raw('ALTER TABLE deposit_days ALTER COLUMN team_id SET NOT NULL');
  await knex.raw('CREATE INDEX deposit_days_team_day ON deposit_days (team_id, day)');
}

export async function down(knex) {
  for (const table of ['deposit_days', 'payments', 'deposits', 'reissues', 'vendor_pickups', 'orders']) {
    await knex.schema.alterTable(table, (t) => t.dropColumn('team_id'));
  }
  await knex.raw('DROP TRIGGER users_admin_team ON users');
  await knex.raw('DROP FUNCTION users_admin_team()');
  await knex.raw('ALTER TABLE users DROP CONSTRAINT users_team_by_role');
  await knex.schema.alterTable('users', (t) => t.dropColumn('team_id'));
}
