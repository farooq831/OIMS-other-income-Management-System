// The campus admin adds a book from the Books page, with the form kept open for the next one.
import { expect, test } from '@playwright/test';
import { signIn } from './fixtures.js';

test('campus admin adds books from the Books page', async ({ page }) => {
  const code = `ZZ${Date.now().toString().slice(-6)}`;
  await signIn(page, 'e2e.admin');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Books' }).click();
  await page.getByRole('button', { name: 'Add book' }).first().click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Course code')).toBeFocused(); // can type at once
  await dialog.getByLabel('Course code').fill(code);
  await dialog.getByLabel('Book title').fill('Added From Books Page');
  // The pages in the book are needed: the save buttons stay off until they are filled in.
  await expect(dialog.getByRole('button', { name: 'Save and add another' })).toBeDisabled();
  await dialog.getByLabel('Pages in book').fill('120');
  await dialog.getByRole('button', { name: 'Save and add another' }).click();
  await expect(dialog.getByText(/Added/)).toBeVisible();
  await expect(dialog.getByLabel('Course code')).toHaveValue('');

  await dialog.getByLabel('Course code').fill(`${code}B`);
  await dialog.getByLabel('Pages in book').fill('500');
  await dialog.getByRole('button', { name: 'Add book', exact: true }).click();
  await expect(page.getByText(`Added “${code}B”.`)).toBeVisible();
  await expect(page.getByRole('row', { name: new RegExp(`${code} Added From Books Page`) })).toBeVisible();

  // The list shows the price of the complete book (500 pages x Rs 2 = Rs 1,000) and no Orders column.
  await expect(page.getByRole('columnheader', { name: 'Complete book price' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Orders' })).toHaveCount(0);
  await page.getByLabel('Search books').fill(`${code}B`);
  await expect(page.getByRole('row', { name: new RegExp(`${code}B .*500.*Rs 1,000\\.00`) })).toBeVisible();

  // Books taken at the counter without pages can be found with the "Pages missing" filter.
  await page.getByLabel('Search books').fill('');
  const filter = page.getByRole('button', { name: /^Pages missing \(\d+\)/ });
  if (await filter.count()) {
    await filter.click();
    await expect(page.getByRole('button', { name: 'Showing books with pages missing' })).toBeVisible();
    await expect(page.getByText('Pages missing', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('row', { name: new RegExp(`${code}B `) })).toHaveCount(0);
  }
});
