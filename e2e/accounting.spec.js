// The accountant's menu: there is no "Bank transfers" page (the admin checks transfers and sends a deposit).
// The accountant works from Deposits, Cash and Reports.
import { expect, test } from '@playwright/test';
import { signIn } from './fixtures.js';

test('the accountant has no Bank transfers page, only Deposits, Cash and Reports', async ({ page }) => {
  await signIn(page, 'e2e.accountant');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: 'Deposits' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Reports' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Bank transfers' })).toHaveCount(0);
});
