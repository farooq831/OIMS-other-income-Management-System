// A campus admin can delete an order that has not gone to the vendor. Staff never see the button.
import { expect, test } from '@playwright/test';
import { signIn } from './fixtures.js';

const makeOrder = async (page, name) => {
  const csrf = (await (await page.request.get('/api/auth/me')).json()).csrfToken;
  const res = await page.request.post('/api/orders', {
    headers: { 'X-CSRF-Token': csrf },
    data: {
      idempotencyKey: crypto.randomUUID(),
      student: { vuId: `DEL${Date.now().toString().slice(-6)}`, name, phone: '03001230000' },
      lines: [{ courseCode: 'CS101', title: 'Introduction to Computing', pageRanges: '1-10' }],
      payment: { method: 'cash' },
    },
  });
  expect(res.status()).toBe(201);
  return (await res.json()).order;
};

test('staff do not see "Delete order"', async ({ page }) => {
  await signIn(page, 'e2e.staff');
  const order = await makeOrder(page, 'Staff Cannot Delete');
  await page.goto(`/orders/${order.id}`);
  await expect(page.getByRole('button', { name: 'Print receipt' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete order' })).toHaveCount(0);
});

test('the admin sees "Change order" and "Delete order" on an order a staff member took', async ({ browser }) => {
  const staffPage = await browser.newPage();
  await signIn(staffPage, 'e2e.staff');
  const order = await makeOrder(staffPage, 'Taken By Staff');
  await staffPage.close();

  const adminPage = await browser.newPage();
  await signIn(adminPage, 'e2e.admin');
  await adminPage.goto(`/orders/${order.id}`);
  await expect(adminPage.getByText('Taken By Staff').first()).toBeVisible();
  await expect(adminPage.getByRole('button', { name: 'Change order' })).toBeVisible();
  await expect(adminPage.getByRole('button', { name: 'Delete order' })).toBeVisible();
  await adminPage.close();
});

test('the campus admin deletes an order with a reason, and it disappears', async ({ page }) => {
  await signIn(page, 'e2e.admin');
  const order = await makeOrder(page, 'Delete Me');
  await page.goto(`/orders/${order.id}`);
  await page.getByRole('button', { name: 'Delete order' }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(`Delete order ${order.orderNumber}?`)).toBeVisible();
  // A reason is needed before the red button works.
  const confirm = dialog.getByRole('button', { name: 'Yes, delete this order' });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('Why is it being deleted?').fill('Student cancelled, cash returned');
  await confirm.click();

  await expect(page.getByText(`Order ${order.orderNumber} was deleted.`)).toBeVisible();
  await page.getByLabel('Search orders').fill(order.orderNumber);
  await expect(page.getByText('No orders match your search or filters.')).toBeVisible();
  const gone = await page.request.get(`/api/orders/${order.id}`);
  expect(gone.status()).toBe(404);

  // The admin can still see it under "Deleted", marked Cancelled, with the reason.
  await page.getByRole('button', { name: 'Deleted', exact: true }).click();
  await expect(page.getByRole('cell', { name: order.orderNumber })).toBeVisible();
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
  await expect(page.getByText('Student cancelled, cash returned')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Excel' })).toHaveCount(0);

  // Clicking the row shows the order details and the reason.
  await page.getByRole('cell', { name: order.orderNumber }).click();
  const details = page.getByRole('dialog');
  await expect(details.getByText('Why it was deleted')).toBeVisible();
  await expect(details.getByText('Student cancelled, cash returned')).toBeVisible();
  await expect(details.getByText('Introduction to Computing')).toBeVisible();
});
