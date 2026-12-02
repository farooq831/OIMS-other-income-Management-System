// Phase 6 in the browser: each role sees the right report and can download it.
import { expect, test } from '@playwright/test';
import { apiOrder, signIn } from './fixtures.js';

test('staff see their own day; the accountant sees the money overview; exports download', async ({ page }) => {
  await signIn(page, 'e2e.staff');
  await expect(page.getByRole('heading', { name: 'New order' })).toBeVisible();
  await apiOrder(page, { pages: '1-15' });
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Reports' }).click();
  await expect(page.getByText('Your own sales and payments')).toBeVisible();
  // The summary cards, the chart and the quick periods.
  await expect(page.getByText('Cash taken')).toBeVisible();
  await expect(page.getByRole('img', { name: /Income per day|Cash \d+%/ }).first()).toBeVisible();
  await page.getByRole('button', { name: 'This month' }).click();
  await expect(page.getByRole('button', { name: 'This month' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Today' }).click();
  await expect(page.getByText('Still to clear with accounts')).toHaveCount(0); // staff do not hand money over
  await expect(page.getByRole('cell', { name: 'Bilal Ahmed', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Sana Tariq' })).toHaveCount(0);
  const xlsx = await page.request.get(await page.getByRole('link', { name: 'Excel' }).getAttribute('href'));
  expect(xlsx.headers()['content-type']).toMatch(/spreadsheetml/);

  await page.context().clearCookies();
  await signIn(page, 'e2e.accountant');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Reports' }).click();
  await expect(page.getByText('Money overview (all campuses, right now)')).toBeVisible();
  await expect(page.getByText('Campus sales not yet cleared')).toBeVisible();
  await expect(page.getByRole('combobox')).toBeVisible(); // campus filter
  const pdf = await page.request.get('/api/reports/overview.pdf');
  expect(pdf.headers()['content-type']).toBe('application/pdf');
});
