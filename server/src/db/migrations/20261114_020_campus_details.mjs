// Owner request 14 Nov 2026: the master types a campus's address and phone numbers once, and the
// Short Course receipts read them from the campus. The two existing campuses get today's details.
export async function up(knex) {
  await knex.schema.alterTable('campuses', (t) => {
    t.text('address');
    t.specificType('phones', 'text[]').notNullable().defaultTo('{}');
  });
  await knex('campuses')
    .where({ code: 'ZITM' })
    .update({
      address: '304-A, Bangash Plaza, near Marryam Memorial Hospital, Peshawar Road, Rawalpindi',
      phones: ['0336-9572033', '051-5490876'],
    });
  await knex('campuses')
    .where({ code: 'UIHS' })
    .update({
      address: 'Opposite SS Model Town, Main Chakri Road, Rawalpindi',
      phones: ['0333-5224538', '051-5575083'],
    });
}

export async function down(knex) {
  await knex.schema.alterTable('campuses', (t) => {
    t.dropColumn('phones');
    t.dropColumn('address');
  });
}
