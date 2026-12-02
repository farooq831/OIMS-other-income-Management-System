import { expect, test } from '@playwright/test';
import { signIn } from './fixtures.js';

test('campus admin adds a staff member who can then sign in', async ({ page, browser }) => {
  await signIn(page, 'e2e.admin');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Staff' }).click();
  await expect(page.getByRole('heading', { name: 'Staff' })).toBeVisible();
  await expect(page.getByText('e2e.uihs')).toHaveCount(0); // other campus never listed

  await page.getByRole('button', { name: 'Add staff member' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Full name').fill('Omar Farooq');
  await dialog.getByLabel('Username').fill('omar.farooq');
  const temp = await dialog.getByLabel('Temporary password').inputValue();
  expect(temp.length).toBeGreaterThanOrEqual(10);
  await dialog.getByRole('button', { name: 'Add staff member' }).click();
  await expect(page.getByText(`with the temporary password: ${temp}`)).toBeVisible();
  await expect(page.getByRole('cell', { name: /Omar Farooq/ })).toBeVisible();

  const other = await browser.newPage();
  await signIn(other, 'omar.farooq', temp);
  await expect(other.getByRole('heading', { name: 'Choose your own password' })).toBeVisible();
  await other.close();
});
