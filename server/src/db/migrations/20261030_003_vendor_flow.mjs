// Phase 3: vendor pickups, delivery and handover to the student.
export async function up(knex) {
  await knex.schema.alterTable('campus_order_counters', (t) => {
    t.integer('last_pickup_number').notNullable().defaultTo(0);
  });

  await knex.schema.createTable('vendor_pickups', (t) => {
    t.increments('id');
    t.integer('campus_id').notNullable().references('campuses.id');
    t.integer('pickup_seq').notNullable();
    t.text('pickup_number').notNullable().unique();
    t.timestamp('picked_up_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.text('vendor_person').notNullable();
    t.text('notes');
    t.integer('created_by').notNullable().references('users.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['campus_id', 'pickup_seq']);
    t.index(['campus_id', 'picked_up_at']);
  });
  await knex.raw(`ALTER TABLE vendor_pickups
    ADD CONSTRAINT vendor_pickups_person_present CHECK (btrim(vendor_person) <> '')`);

  await knex.schema.alterTable('order_lines', (t) => {
    t.foreign('pickup_id').references('vendor_pickups.id');
    t.timestamp('delivered_at', { useTz: true });
    t.integer('delivered_by').references('users.id');
    t.timestamp('handed_at', { useTz: true });
    t.integer('handed_by').references('users.id');
    t.index(['pickup_id']);
    t.index(['delivered_at']);
  });
  // Each status must carry the facts that go with it.
  await knex.raw(`ALTER TABLE order_lines
    ADD CONSTRAINT order_lines_pickup_when_sent CHECK (line_status = 'booked' OR pickup_id IS NOT NULL),
    ADD CONSTRAINT order_lines_delivered_facts CHECK (
      line_status NOT IN ('delivered', 'handed_over') OR (delivered_at IS NOT NULL AND delivered_by IS NOT NULL)),
    ADD CONSTRAINT order_lines_handed_facts CHECK (
      line_status <> 'handed_over' OR (handed_at IS NOT NULL AND handed_by IS NOT NULL))`);
}

export async function down(knex) {
  await knex.raw(`ALTER TABLE order_lines
    DROP CONSTRAINT order_lines_pickup_when_sent,
    DROP CONSTRAINT order_lines_delivered_facts,
    DROP CONSTRAINT order_lines_handed_facts`);
  await knex.schema.alterTable('order_lines', (t) => {
    t.dropForeign('pickup_id');
    t.dropIndex(['pickup_id']);
    t.dropIndex(['delivered_at']);
    t.dropColumns('delivered_at', 'delivered_by', 'handed_at', 'handed_by');
  });
  await knex.schema.dropTable('vendor_pickups');
  await knex.schema.alterTable('campus_order_counters', (t) => t.dropColumn('last_pickup_number'));
}
