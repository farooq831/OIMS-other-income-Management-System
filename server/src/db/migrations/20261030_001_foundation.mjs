import { config } from '../../config.js';

export async function up(knex) {
  const appRole = config.db.app.user;

  await knex.schema.createTable('campuses', (t) => {
    t.increments('id');
    t.text('code').notNullable().unique();
    t.text('name').notNullable();
    t.text('receipt_size').notNullable().defaultTo('A4');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw(`ALTER TABLE campuses
    ADD CONSTRAINT campuses_code_format CHECK (code ~ '^[A-Z]{2,10}$'),
    ADD CONSTRAINT campuses_receipt_size CHECK (receipt_size IN ('A4', 'A5', '80mm'))`);

  await knex.schema.createTable('users', (t) => {
    t.increments('id');
    t.text('username').notNullable().unique();
    t.text('full_name').notNullable();
    t.text('role').notNullable();
    t.integer('campus_id').references('campuses.id');
    t.text('password_hash').notNullable();
    t.boolean('must_change_password').notNullable().defaultTo(true);
    t.boolean('active').notNullable().defaultTo(true);
    t.integer('created_by').references('users.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('password_changed_at', { useTz: true });
    t.index(['campus_id', 'role']);
  });
  await knex.raw(`ALTER TABLE users
    ADD CONSTRAINT users_username_lower CHECK (username = lower(username) AND length(username) BETWEEN 3 AND 32),
    ADD CONSTRAINT users_role CHECK (role IN ('campus_admin', 'staff', 'accountant')),
    ADD CONSTRAINT users_campus_by_role CHECK ((role = 'accountant') = (campus_id IS NULL))`);

  await knex.schema.createTable('sessions', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.integer('user_id').notNullable().references('users.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('last_seen_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('expires_at', { useTz: true }).notNullable();
    t.timestamp('revoked_at', { useTz: true });
    t.text('revoked_reason');
    t.text('csrf_token').notNullable();
    t.text('ip');
    t.text('user_agent');
  });
  await knex.raw('CREATE INDEX sessions_active_by_user ON sessions (user_id) WHERE revoked_at IS NULL');

  // Exactly one row. Money in paisa.
  await knex.schema.createTable('settings', (t) => {
    t.smallint('id').primary().defaultTo(1);
    t.bigInteger('student_rate_paisa').notNullable();
    t.bigInteger('vendor_rate_paisa').notNullable();
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('updated_by').references('users.id');
  });
  await knex.raw(`ALTER TABLE settings
    ADD CONSTRAINT settings_single_row CHECK (id = 1),
    ADD CONSTRAINT settings_rates_positive CHECK (student_rate_paisa > 0 AND vendor_rate_paisa > 0)`);
  await knex('settings').insert({ id: 1, student_rate_paisa: 200, vendor_rate_paisa: 180 });

  await knex.schema.createTable('audit_log', (t) => {
    t.bigIncrements('id');
    t.timestamp('at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('actor_user_id').references('users.id');
    t.text('actor_username');
    t.integer('campus_id').references('campuses.id');
    t.text('action').notNullable();
    t.text('entity_type');
    t.text('entity_id');
    t.jsonb('before');
    t.jsonb('after');
    t.jsonb('details');
    t.text('ip');
    t.index(['at']);
    t.index(['entity_type', 'entity_id']);
    t.index(['actor_user_id', 'at']);
    t.index(['campus_id', 'at']);
    t.index(['action', 'at']);
  });

  // Append-only: nobody (not even the owner role) can change or remove audit rows.
  await knex.raw(`
    CREATE FUNCTION audit_log_is_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'audit_log is append-only' USING ERRCODE = 'insufficient_privilege';
    END $$`);
  await knex.raw(`CREATE TRIGGER audit_log_no_update_delete BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION audit_log_is_append_only()`);
  await knex.raw(`CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
    FOR EACH STATEMENT EXECUTE FUNCTION audit_log_is_append_only()`);
  await knex.raw('REVOKE ALL ON audit_log FROM ??', [appRole]);
  await knex.raw('GRANT SELECT, INSERT ON audit_log TO ??', [appRole]);
  // The app never deletes settings or campuses.
  await knex.raw('REVOKE DELETE ON settings, campuses FROM ??', [appRole]);
}

export async function down(knex) {
  await knex.schema.dropTable('audit_log');
  await knex.raw('DROP FUNCTION audit_log_is_append_only()');
  await knex.schema.dropTable('settings');
  await knex.schema.dropTable('sessions');
  await knex.schema.dropTable('users');
  await knex.schema.dropTable('campuses');
}
