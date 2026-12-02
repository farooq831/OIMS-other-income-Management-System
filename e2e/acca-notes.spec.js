import { expect, test } from '@playwright/test';
import { signIn, stubPrint } from './fixtures.js';

test('admin adds notes, staff sells them with name, father name and mobile, the receipt shows name, mobile, notes and total', async ({
  browser,
}) => {
  // The admin adds two notes with fixed prices.
  const adminPage = await (await browser.newContext()).newPage();
  await signIn(adminPage, 'e2e.acca.admin');
  await expect(adminPage).toHaveURL(/\/acca\/new$/);
  await adminPage.getByRole('link', { name: 'Notes', exact: true }).click();
  for (const [name, price] of [
    ['FR Financial Reporting Notes', '2500'],
    ['AA Audit and Assurance Notes', '1800'],
  ]) {
    await adminPage.getByRole('button', { name: 'Add notes' }).first().click();
    const dialog = adminPage.getByRole('dialog');
    await dialog.getByLabel('Notes name').fill(name);
    await dialog.getByLabel('Price (Rs)').fill(price);
    await dialog.getByRole('button', { name: 'Add notes' }).click();
    await expect(adminPage.getByText(`Added “${name}”`)).toBeVisible();
  }
  await expect(adminPage.getByRole('row', { name: /FR Financial/ })).toContainText('Rs 2,500.00');

  // Staff: keyboard sale of two notes. There is no registration number and no date.
  const page = await (await browser.newContext()).newPage();
  await stubPrint(page);
  await signIn(page, 'e2e.acca.staff');
  await expect(page).toHaveURL(/\/acca\/new$/);
  await expect(page.getByLabel('ACCA registration number')).toHaveCount(0);
  await expect(page.getByLabel('Date of next paper')).toHaveCount(0);
  await page.getByLabel('Student name').fill('Hira Malik');
  await page.keyboard.press('Enter');
  await page.getByLabel('Father name').fill('Malik Ahmed');
  await page.keyboard.press('Enter');
  await page.getByLabel('Mobile number').fill('03211234567');
  await page.keyboard.press('Enter');
  await page.getByLabel('Notes name').fill('fr');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('booking-total')).toHaveText('Rs 2,500.00');
  await page.keyboard.press('Alt+a');
  await page.getByLabel('Notes name').nth(1).fill('audit');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('booking-total')).toHaveText('Rs 4,300.00');

  // The mobile number is optional, but a number that is typed must be valid: a clear message appears before saving.
  await page.getByLabel('Mobile number').fill('abc');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText('Please fix the boxes marked in red.')).toBeVisible();
  await page.getByLabel('Mobile number').fill('03211234567');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText(/Saved: AN-\d{6}/)).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__prints)).toBe(1);

  // The receipt: student name, mobile, notes and total; no father name, no Virtual University.
  await page.emulateMedia({ media: 'print' });
  const receipt = page.locator('#print-root .receipt');
  await expect(receipt.locator('.r-copy')).toHaveCount(2);
  await expect(receipt).toContainText('ACCA Notes Receipt');
  await expect(receipt).toContainText('Hira Malik');
  await expect(receipt).toContainText('03211234567');
  await expect(receipt).toContainText('FR Financial Reporting Notes');
  await expect(receipt).toContainText('AA Audit and Assurance Notes');
  await expect(receipt).toContainText('Rs 4,300.00');
  await expect(receipt).not.toContainText('Malik Ahmed');
  await expect(receipt).not.toContainText('Virtual University');
  await expect(receipt.locator('.r-logo').first()).toHaveAttribute('alt', 'SKANS logo');
  await page.emulateMedia({ media: 'screen' });

  // The form is clear for the next student; the same mobile number fills in the name and father name.
  await expect(page.getByLabel('Student name')).toHaveValue('');
  await page.getByLabel('Mobile number').fill('03211234567');
  await page.getByLabel('Student name').click();
  await expect(page.getByLabel('Father name')).toHaveValue('Malik Ahmed');
  await expect(page.getByText('We know this student.')).toBeVisible();

  // The sale is in the list, with downloads and filters.
  await page.getByRole('link', { name: 'Sales' }).click();
  await expect(page.getByRole('row', { name: /Hira Malik/ })).toContainText('Rs 4,300.00');
  await expect(page.getByRole('link', { name: 'Excel' })).toHaveAttribute(
    'href',
    /\/api\/acca\/bookings\/export\.xlsx/,
  );
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(page.getByRole('row', { name: /Hira Malik/ })).toBeVisible();

  // The admin deletes the sale with a reason; it moves to the Deleted view with who, when and why.
  await adminPage.getByRole('link', { name: 'Sales' }).click();
  await adminPage.getByRole('row', { name: /Hira Malik/ }).click();
  await adminPage.getByRole('button', { name: 'Delete sale' }).click();
  await adminPage.getByLabel('Why is this sale being deleted?').fill('Wrong student');
  await adminPage.getByRole('button', { name: 'Yes, delete it' }).click();
  await expect(adminPage.getByRole('row', { name: /Hira Malik/ })).toHaveCount(0);
  await adminPage.getByRole('button', { name: 'Deleted', exact: true }).click();
  await expect(adminPage.getByRole('row', { name: /Hira Malik/ })).toContainText('Wrong student');
  await expect(adminPage.getByRole('row', { name: /Hira Malik/ })).toContainText('by Mehwish Ali');

  // Deleted notes are not lost either: they move to the Deleted view of the Notes page.
  await adminPage.getByRole('link', { name: 'Notes', exact: true }).click();
  await adminPage
    .getByRole('row', { name: /FR Financial/ })
    .getByRole('button', { name: 'Delete' })
    .click();
  await adminPage.getByRole('dialog').getByRole('button', { name: 'Delete notes' }).click();
  await expect(adminPage.getByRole('row', { name: /FR Financial/ })).toHaveCount(0);
  await adminPage.getByRole('button', { name: /^Deleted/ }).click();
  await expect(adminPage.getByRole('row', { name: /FR Financial/ })).toContainText('by Mehwish Ali');
  // Book Sales people cannot open it.
  const other = await (await browser.newContext()).newPage();
  await signIn(other, 'e2e.admin');
  await other.goto('/acca/papers');
  await expect(other).not.toHaveURL(/acca/);
});
