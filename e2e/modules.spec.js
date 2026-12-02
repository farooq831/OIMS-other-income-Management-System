import { expect, test } from '@playwright/test';
import { signIn } from './fixtures.js';

test('a person with one module goes straight to work, with no home page or switcher', async ({ page }) => {
  await signIn(page, 'e2e.staff');
  await expect(page).toHaveURL(/\/new-order$/);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: 'Home', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Working in/ })).toHaveCount(0);
  await expect(page.getByText('Book Sales', { exact: true }).first()).toBeVisible();
});

test('a person with several modules sees tiles, switches with Ctrl+K and keeps their typing', async ({ page }) => {
  await signIn(page, 'e2e.multi');
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole('heading', { name: 'Hello, Maryam' })).toBeVisible();
  for (const name of ['Book Sales', 'ACCA Notes', 'CBE Unfreeze Paper']) {
    await expect(page.getByRole('button', { name: new RegExp(`^${name}`) })).toBeVisible();
  }

  // Press 1 to open the first module.
  await page.keyboard.press('1');
  await expect(page).toHaveURL(/\/new-order$/);
  await expect(page.getByRole('button', { name: /Working in Book Sales/ })).toBeVisible();

  // Typing is kept when the switcher is opened and closed with Esc.
  await page.getByLabel('VU ID').fill('BC230400777');
  await page.keyboard.press('Control+k');
  const switcher = page.getByRole('dialog', { name: 'Switch section' });
  await expect(switcher).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(switcher).toHaveCount(0);
  await expect(page.getByLabel('VU ID')).toHaveValue('BC230400777');

  // Jump to the third module with its number; the sidebar says where we are.
  await page.keyboard.press('Control+k');
  await expect(switcher).toBeVisible();
  await page.keyboard.press('3');
  await expect(page.getByRole('button', { name: /Working in CBE Unfreeze Paper/ })).toBeVisible();

  // Home is always one key away (0), and the module bar is only a hint of colour.
  await page.keyboard.press('Control+k');
  await page.keyboard.press('0');
  await expect(page).toHaveURL(/\/home$/);
});

test('master gives and takes back modules, is warned about a module without accountant, and adds a campus', async ({
  page,
}) => {
  await signIn(page, 'e2e.master');
  await page.getByRole('button', { name: 'Add account' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Type of account').selectOption('accountant');
  await dialog.getByLabel('Full name').fill('Module Tester');
  await dialog.getByLabel('Username').fill('module.tester');
  // Built modules start ticked; untick ACCA to start with Book Sales and CBE.
  await expect(dialog.getByRole('checkbox', { name: 'Book Sales' })).toBeChecked();
  await dialog.getByRole('checkbox', { name: 'ACCA Notes' }).uncheck();
  await dialog.getByRole('button', { name: 'Add account' }).click();
  await expect(page.getByText('with the temporary password:')).toBeVisible();

  const row = page.getByRole('row', { name: /module.tester/ });
  await expect(row.getByText('Books', { exact: true })).toBeVisible();
  await expect(row.getByText('CBE', { exact: true })).toBeVisible();
  await expect(row.getByText('ACCA', { exact: true })).toHaveCount(0);

  // ACCA Notes is switched on in this test setup, and nobody handles it yet.
  await expect(page.getByText(/No active accountant handles ACCA Notes/)).toBeVisible();

  // Give ACCA, then take Book Sales back: the screen warns first.
  await row.getByRole('button', { name: 'Sections' }).click();
  const modules = page.getByRole('dialog');
  await modules.getByRole('checkbox', { name: 'ACCA Notes' }).check();
  await modules.getByRole('checkbox', { name: 'Book Sales' }).uncheck();
  await expect(modules.getByText(/will lose access to Book Sales straight away/)).toBeVisible();
  await modules.getByRole('button', { name: 'Save sections' }).click();
  await expect(page.getByText('Sections saved for Module Tester.')).toBeVisible();
  await expect(page.getByRole('row', { name: /module.tester/ }).getByText('ACCA', { exact: true })).toBeVisible();
  await expect(page.getByText(/No active accountant handles ACCA Notes/)).toHaveCount(0);

  // Campuses.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Campuses' }).click();
  await expect(page.getByRole('heading', { name: 'Campuses' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'ZITM', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Add campus' }).click();
  const add = page.getByRole('dialog');
  await add.getByLabel('Campus code').fill('tstc');
  await add.getByLabel('Campus name').fill('SKANS Test Campus');
  // The address and a phone number are needed, so the receipts can print them.
  await add.getByRole('button', { name: 'Add campus' }).click();
  await expect(add.getByText('Please enter the address.').first()).toBeVisible();
  await add.getByLabel('Address').fill('Plot 1, Test Road, Rawalpindi');
  await add.getByLabel('Phone 1').fill('0300-5555555');
  await add.getByRole('button', { name: 'Add campus' }).click();
  await expect(page.getByText('Campus TSTC added.')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'SKANS Test Campus' })).toBeVisible();

  // A repeated code is refused in plain words.
  await page.getByRole('button', { name: 'Add campus' }).first().click();
  const again = page.getByRole('dialog');
  await again.getByLabel('Campus code').fill('TSTC');
  await again.getByLabel('Campus name').fill('Another');
  await again.getByLabel('Address').fill('Another Road, Rawalpindi');
  await again.getByLabel('Phone 1').fill('0300-6666666');
  await again.getByRole('button', { name: 'Add campus' }).click();
  await expect(again.getByText('That campus code is already used.').first()).toBeVisible();
});
