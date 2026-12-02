// Owner decision: pages can be added after payment; the extra is taken in cash. Fewer pages are refused.
import { expect, test } from '@playwright/test';
import { apiOrder, signIn, stubPrint } from './fixtures.js';

test('staff adds pages to a paid order and takes the extra cash', async ({ page }) => {
  await stubPrint(page);
  await signIn(page, 'e2e.staff');
  const order = await apiOrder(page, { pages: '1-10' }); // Rs 20.00
  await page.goto(`/orders/${order.id}`);
  await page.getByRole('button', { name: 'Change order' }).click();

  const pages = page.getByLabel('Pages (paid: 10)');
  await pages.fill('1-5');
  await expect(page.getByText(/This is 5 pages\. It is paid for 10/)).toBeVisible();

  await pages.fill('1-15');
  await expect(page.getByText('15 pages: 5 extra = Rs 10.00 to pay')).toBeVisible();
  await page.getByLabel('Why is it being changed?').fill('Student wants 5 more pages');
  await page.getByRole('button', { name: 'Save and take Rs 10.00' }).click();
  await expect(page.getByText(/tick the box before saving/)).toBeVisible();

  await page.getByLabel('I have received Rs 10.00 in cash from the student').check();
  await page.getByRole('button', { name: 'Save and take Rs 10.00' }).click();
  await expect(page.getByText(/extra cash was recorded. New total: Rs 30.00/)).toBeVisible();
  await expect(page.getByText(/Extra pages:/)).toBeVisible();
  expect(await page.evaluate(() => window.__prints)).toBe(1);
});
