// Owner decision 13 Nov 2026: the campus is only a label. Two admins of the SAME campus each have their own
// team (their staff, orders, pickups, deposits) and cannot see or touch each other's.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, PNG, login, makeContext, newOrder } from './helpers.js';

const { app, db } = makeContext();
const TEMP = 'Temporary-pass-2026';
const tag = () => Math.random().toString(36).slice(2, 8);
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());

let master, accountant, adminA, staffA, adminB, staffB, staffBId;

async function newAdmin(label) {
  const campus = await db('campuses').where({ code: 'ZITM' }).first('id'); // the SAME campus for both
  const made = await master.post('/api/accounts', {
    role: 'campus_admin',
    campusId: campus.id,
    username: `team.${label}.${tag()}`,
    fullName: `Team ${label}`,
    password: TEMP,
    modules: ['books'],
  });
  expect(made.status).toBe(201);
  await db('users').where({ id: made.body.user.id }).update({ must_change_password: false });
  return { client: await login(app, made.body.user.username, TEMP), id: made.body.user.id };
}

async function newStaff(admin, label) {
  const made = await admin.client.post('/api/users', {
    username: `team.s.${label}.${tag()}`,
    fullName: `Staff ${label}`,
    password: TEMP,
  });
  expect(made.status).toBe(201);
  await db('users').where({ id: made.body.user.id }).update({ must_change_password: false });
  return { client: await login(app, made.body.user.username, TEMP), id: made.body.user.id };
}

const send = (who, body) => {
  let req = who.raw('post', '/api/deposits').field('data', JSON.stringify(body));
  for (let i = 0; i < body.receipts.length; i += 1)
    req = req.attach('receipts', PNG, { filename: `r${i}.png`, contentType: 'image/png' });
  return req;
};

beforeAll(async () => {
  master = await login(app, 'master', PASSWORD);
  accountant = await login(app, 'accountant', PASSWORD);
  const a = await newAdmin('A');
  const b = await newAdmin('B');
  adminA = a;
  adminB = b;
  staffA = await newStaff(a, 'A');
  const sb = await newStaff(b, 'B');
  staffB = sb;
  staffBId = sb.id;
});
afterAll(() => db.destroy());

describe('teams: two admins of one campus', () => {
  it('a new admin heads their own team and their staff join it', async () => {
    const rows = await db('users').whereIn('id', [adminA.id, adminB.id, staffA.id, staffB.id]).orderBy('id');
    const team = Object.fromEntries(rows.map((r) => [r.id, r.team_id]));
    expect(team[adminA.id]).toBe(adminA.id);
    expect(team[adminB.id]).toBe(adminB.id);
    expect(team[staffA.id]).toBe(adminA.id);
    expect(team[staffB.id]).toBe(adminB.id);
  });

  it("an admin sees and manages only their own team's staff", async () => {
    const listA = (await adminA.client.get('/api/users')).body.items.map((u) => u.id);
    expect(listA).toContain(staffA.id);
    expect(listA).not.toContain(staffB.id);
    for (const path of ['reset-password', 'deactivate', 'force-logout']) {
      const res = await adminA.client.post(`/api/users/${staffBId}/${path}`, { newPassword: 'Another-pass-2026-x' });
      expect(res.status, path).toBe(404);
    }
    expect((await adminA.client.put(`/api/users/${staffBId}/modules`, { modules: [] })).status).toBe(404);
  });

  it('orders of one team are invisible to the other admin (same campus)', async () => {
    const order = (await staffB.client.post('/api/orders', newOrder())).body.order;
    expect((await adminB.client.get(`/api/orders/${order.id}`)).status).toBe(200);
    expect((await adminA.client.get(`/api/orders/${order.id}`)).status).toBe(404);
    expect((await staffA.client.get(`/api/orders/${order.id}`)).status).toBe(404);
    expect((await adminA.client.delete(`/api/orders/${order.id}`, { reason: 'Not mine to delete' })).status).toBe(404);
    const listA = (await adminA.client.get(`/api/orders?q=${order.orderNumber}`)).body.items;
    expect(listA).toEqual([]);
    const listB = (await adminB.client.get(`/api/orders?q=${order.orderNumber}`)).body.items;
    expect(listB.map((o) => o.orderNumber)).toEqual([order.orderNumber]);
    expect((await accountant.get(`/api/orders/${order.id}`)).status).toBe(200);
    // Order numbers still run per campus, so they never repeat even across teams.
    const mine = (await staffA.client.post('/api/orders', newOrder())).body.order;
    expect(mine.orderNumber).not.toBe(order.orderNumber);
  });

  it("each admin clears their own dues; the other admin's days stay untouched", async () => {
    await staffA.client.post('/api/orders', newOrder());
    await staffB.client.post('/api/orders', newOrder());
    const day = async (who) => (await who.client.get('/api/deposits/days')).body.days.find((d) => d.day === today);
    const beforeB = await day(adminB);
    const dueA = (await day(adminA)).duePaisa;
    expect(dueA).toBeGreaterThan(0);

    const sent = await send(adminA.client, { days: [today], receipts: [{ kind: 'bank_deposit', amountPaisa: dueA }] });
    expect(sent.status).toBe(201);

    expect((await day(adminA)).duePaisa).toBe(0);
    expect((await day(adminA)).pendingPaisa).toBe(dueA);
    const afterB = await day(adminB);
    expect(afterB.duePaisa).toBe(beforeB.duePaisa);
    expect(afterB.pendingPaisa).toBe(0);
    expect(afterB.duePaisa).toBeGreaterThan(0);

    // B cannot see A's deposit or receipt picture; A's day orders hold only A's team.
    expect((await adminB.client.get('/api/deposits?status=all')).body.items.map((d) => d.id)).not.toContain(
      sent.body.deposit.id,
    );
    const pic = sent.body.deposit.receipts[0].id;
    expect((await adminB.client.get(`/api/deposits/receipts/${pic}/picture`)).status).toBe(404);
    expect((await adminA.client.get(`/api/deposits/receipts/${pic}/picture`)).status).toBe(200);
    const takenBy = (await adminA.client.get(`/api/deposits/days/${today}/orders`)).body.items.map((o) => o.takenBy);
    expect(takenBy.every((n) => n === 'Staff A')).toBe(true);

    // B sends their own day without being blocked by A's deposit.
    const sentB = await send(adminB.client, {
      days: [today],
      receipts: [{ kind: 'bank_deposit', amountPaisa: afterB.duePaisa }],
    });
    expect(sentB.status).toBe(201);
  });

  it('the accountant sees both teams of the campus', async () => {
    const zitm = await db('campuses').where({ code: 'ZITM' }).first('id');
    const list = (await accountant.get('/api/deposits?status=all&pageSize=100')).body.items;
    const submitters = list.map((d) => d.submittedByName);
    expect(submitters).toEqual(expect.arrayContaining(['Team A', 'Team B']));
    const days = (await accountant.get(`/api/deposits/days?campusId=${zitm.id}`)).body;
    expect(days.days.find((d) => d.day === today).salesPaisa).toBeGreaterThan(0);
  });

  it("a staff member's vendor pickups and waiting books stay inside the team", async () => {
    const orderB = (await staffB.client.post('/api/orders', newOrder())).body.order;
    const waitingA = (await staffA.client.get('/api/pickups/waiting')).body.items.map((l) => l.orderNumber);
    expect(waitingA).not.toContain(orderB.orderNumber);
    const waitingB = (await adminB.client.get('/api/pickups/waiting')).body.items.map((l) => l.orderNumber);
    expect(waitingB).toContain(orderB.orderNumber);
  });
});
