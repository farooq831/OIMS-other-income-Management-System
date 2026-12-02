// Orders list: staff see only their own orders; Excel and PDF buttons follow the chosen dates.
import { expect, test } from '@playwright/test';
import { signIn } from './fixtures.js';

const openOrders = async (page) => {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Orders' }).click();
  await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible();
};

test('staff have no "Taken by" choice and can download their own orders for today', async ({ page }) => {
  await signIn(page, 'e2e.staff');
  await openOrders(page);
  await expect(page.getByText('My orders ·')).toBeVisible();
  await expect(page.getByLabel('Taken by')).toHaveCount(0);

  await page.getByRole('button', { name: 'Today' }).click();
  const excel = page.getByRole('link', { name: 'Excel' });
  const pdf = page.getByRole('link', { name: 'PDF' });
  await expect(excel).toHaveAttribute('href', /export\.xlsx\?.*from=\d{4}-\d{2}-\d{2}.*to=\d{4}-\d{2}-\d{2}/);
  const xlsx = await page.request.get(await excel.getAttribute('href'));
  expect(xlsx.status()).toBe(200);
  expect(xlsx.headers()['content-type']).toContain('spreadsheetml');
  const file = await page.request.get(await pdf.getAttribute('href'));
  expect(file.status()).toBe(200);
  expect(file.headers()['content-type']).toBe('application/pdf');
});

test('the campus admin can pick any staff member and has the same download buttons', async ({ page }) => {
  await signIn(page, 'e2e.admin');
  await openOrders(page);
  await expect(page.getByLabel('Taken by')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Excel' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'PDF' })).toBeVisible();
});
