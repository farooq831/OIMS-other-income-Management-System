import { expect, test } from '@playwright/test';
import { signIn } from './fixtures.js';

test('master adds an admin for a campus and the accountant, changes a password; sees nothing else', async ({
  page,
  browser,
}) => {
  await signIn(page, 'e2e.master');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(page.getByRole('heading', { name: 'Accounts' })).toBeVisible();
  // The master has no order or money screens, and no staff list.
  for (const name of ['New order', 'Orders', 'Deposits', 'Reports', 'Staff', 'Books']) {
    await expect(nav.getByRole('link', { name, exact: true })).toHaveCount(0);
  }
  await expect(page.getByText('e2e.staff', { exact: true })).toHaveCount(0);
  await expect(page.getByText('e2e.admin', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Add account' }).click();
  const dialog = page.getByRole('dialog');
  const campus = dialog.getByLabel('Campus');
  await campus.selectOption({ label: await campus.locator('option', { hasText: 'UIHS' }).innerText() });
  await dialog.getByLabel('Full name').fill('Zara Iqbal');
  await dialog.getByLabel('Username').fill('zara.iqbal');
  const temp = await dialog.getByLabel('Temporary password').inputValue();
  await dialog.getByRole('button', { name: 'Add account' }).click();
  await expect(page.getByText('with the temporary password:')).toBeVisible();
  await expect(page.getByText(temp, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy password' })).toBeVisible();
  await expect(page.getByRole('cell', { name: /Zara Iqbal/ })).toBeVisible();

  // The eye button shows and hides the password.
  const other = await browser.newPage();
  await signIn(other, 'zara.iqbal', temp);
  await expect(other.getByRole('heading', { name: 'Choose your own password' })).toBeVisible();
  const field = other.getByLabel('Temporary password');
  await expect(field).toHaveAttribute('type', 'password');
  await other.getByRole('button', { name: 'Show password' }).first().click();
  await expect(field).toHaveAttribute('type', 'text');
  await other.close();

  // Sign-in history of the new admin: signed in once, no wrong tries.
  await page.reload();
  await page
    .getByRole('row', { name: /zara.iqbal/ })
    .getByRole('button', { name: 'History' })
    .click();
  const history = page.getByRole('dialog');
  await expect(history.getByText('Wrong tries since then')).toBeVisible();
  await expect(history.getByText('Signed in', { exact: true }).first()).toBeVisible();
  await history.getByRole('button', { name: 'Close' }).first().click();

  // Change a password (of the admin just added, so the shared accountant keeps working for other tests).
  const row = page.getByRole('row', { name: /zara.iqbal/ });
  await row.getByRole('button', { name: 'Change password' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByText(/New temporary password for Zara Iqbal/)).toBeVisible();

  // Turning off the only active accountant shows a warning first.
  await page
    .getByRole('row', { name: /e2e.accountant/ })
    .getByRole('button', { name: 'Turn off' })
    .click();
  await expect(page.getByRole('dialog').getByText(/only active accountant/)).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
});
