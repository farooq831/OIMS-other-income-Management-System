import { expect, test } from '@playwright/test';
import { signIn, stubPrint } from './fixtures.js';

test('admin adds papers (code and name), staff registers a student, the receipt shows code, paper and date, deleted items stay visible', async ({
  browser,
}) => {
  // The admin adds two papers with a code, a name and a fixed fee.
  const adminPage = await (await browser.newContext()).newPage();
  await signIn(adminPage, 'e2e.cbe.admin');
  await expect(adminPage).toHaveURL(/\/cbe\/new$/);
  await adminPage.getByRole('link', { name: 'Papers', exact: true }).click();
  for (const [code, name, price] of [
    ['XFR', 'Financial Reporting', '4000'],
    ['XAA', 'Audit and Assurance', '3500'],
  ]) {
    await adminPage.getByRole('button', { name: 'Add paper' }).first().click();
    const dialog = adminPage.getByRole('dialog');
    await dialog.getByLabel('Paper code').fill(code);
    await dialog.getByLabel('Paper name').fill(name);
    await dialog.getByLabel('Fee (Rs)').fill(price);
    await dialog.getByRole('button', { name: 'Add paper' }).click();
    await expect(adminPage.getByText(`Added ${code} - ${name}`)).toBeVisible();
  }
  // The list has a column for the code and a column for the paper name.
  await expect(adminPage.getByRole('columnheader', { name: 'Code' })).toBeVisible();
  await expect(adminPage.getByRole('columnheader', { name: 'Paper name' })).toBeVisible();
  const row = adminPage.getByRole('row', { name: /XFR/ });
  await expect(row.getByRole('cell').nth(0)).toHaveText('XFR');
  await expect(row.getByRole('cell').nth(1)).toHaveText('Financial Reporting');
  await expect(row).toContainText('Rs 4,000.00');

  // Staff: keyboard registration of two papers, each with its own date.
  const page = await (await browser.newContext()).newPage();
  await stubPrint(page);
  await signIn(page, 'e2e.cbe.staff');
  await expect(page).toHaveURL(/\/cbe\/new$/);
  await page.getByLabel('ACCA registration number').fill('1234567');
  await page.keyboard.press('Enter');
  await page.getByLabel('Student name').fill('Hira Malik');
  await page.keyboard.press('Enter');
  await page.getByLabel('Paper', { exact: true }).fill('xfr');
  await page.keyboard.press('Enter');
  const future = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  await page.getByLabel('Date of next paper').fill(future(20));
  await expect(page.getByTestId('booking-total')).toHaveText('Rs 4,000.00');
  await page.keyboard.press('Alt+a');
  await page.getByLabel('Paper', { exact: true }).nth(1).fill('audit');
  await page.keyboard.press('Enter');
  await page.getByLabel('Date of next paper').nth(1).fill(future(45));
  await expect(page.getByTestId('booking-total')).toHaveText('Rs 7,500.00');

  // The date is optional: the second paper has none, and the registration still saves.
  await page.getByLabel('Date of next paper').nth(1).fill('');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText(/Saved: CB-\d{6}/)).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__prints)).toBe(1);

  // The receipt: a small table of code, paper and date; no Virtual University.
  await page.emulateMedia({ media: 'print' });
  const receipt = page.locator('#print-root .receipt');
  await expect(receipt.locator('.r-copy')).toHaveCount(2);
  await expect(receipt).toContainText('CBE Unfreeze Paper Receipt');
  await expect(receipt).toContainText('1234567');
  await expect(receipt).toContainText('Hira Malik');
  const first = receipt.locator('.r-copy').first().locator('.r-papers-row').first();
  await expect(first.locator('span').nth(0)).toHaveText('XFR');
  await expect(first.locator('span').nth(1)).toHaveText('Financial Reporting');
  await expect(first.locator('span').nth(2)).toContainText('2026');
  const second = receipt.locator('.r-copy').first().locator('.r-papers-row').nth(1);
  await expect(second.locator('span').nth(2)).toHaveText(''); // no date for this paper
  await expect(receipt.locator('.r-copy').first().locator('.r-papers-row')).toHaveCount(2);
  await expect(receipt).toContainText('Rs 7,500.00');
  await expect(receipt).not.toContainText('Virtual University');
  await expect(receipt.locator('.r-logo').first()).toHaveAttribute('alt', 'SKANS logo');
  await page.emulateMedia({ media: 'screen' });

  // The form is clear; the same reg no fills in the name.
  await expect(page.getByLabel('ACCA registration number')).toHaveValue('');
  await page.getByLabel('ACCA registration number').fill('1234567');
  await page.getByLabel('Student name').click();
  await expect(page.getByLabel('Student name')).toHaveValue('Hira Malik');
  await expect(page.getByText('We know this student.')).toBeVisible();
  // The same paper for the same reg no again shows a warning (it is not blocked).
  await page.getByLabel('Paper', { exact: true }).fill('xfr');
  await page.keyboard.press('Enter');
  await expect(page.getByText(/This reg no already has this paper: CB-\d{6}/)).toBeVisible();
  await page.keyboard.press('Escape');

  // The registration is in the list, with downloads and filters.
  await page.getByRole('link', { name: 'Registrations' }).click();
  await expect(page.getByRole('row', { name: /Hira Malik/ })).toContainText('Rs 7,500.00');
  await expect(page.getByRole('row', { name: /Hira Malik/ })).toContainText('XFR - Financial Reporting');
  await expect(page.getByRole('link', { name: 'Excel' })).toHaveAttribute('href', /\/api\/cbe\/bookings\/export\.xlsx/);
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(page.getByRole('row', { name: /Hira Malik/ })).toBeVisible();

  // There is no "By paper and date" page any more.
  await expect(page.getByRole('link', { name: 'By paper and date' })).toHaveCount(0);

  // The admin deletes the registration with a reason; it moves to the Deleted view (who, when, why).
  await adminPage.getByRole('link', { name: 'Registrations' }).click();
  await adminPage.getByRole('row', { name: /Hira Malik/ }).click();
  await adminPage.getByRole('button', { name: 'Delete registration' }).click();
  await adminPage.getByLabel('Why is this registration being deleted?').fill('Wrong student');
  await adminPage.getByRole('button', { name: 'Yes, delete it' }).click();
  await expect(adminPage.getByRole('row', { name: /Hira Malik/ })).toHaveCount(0);
  await adminPage.getByRole('button', { name: 'Deleted', exact: true }).click();
  await expect(adminPage.getByRole('row', { name: /Hira Malik/ })).toContainText('Wrong student');
  await expect(adminPage.getByRole('row', { name: /Hira Malik/ })).toContainText('by Nadia Hassan');
  await expect(adminPage.getByRole('row', { name: /Hira Malik/ })).toContainText('XFR - Financial Reporting');

  // A deleted paper is not lost: it moves to the Deleted view of the Papers page.
  await adminPage.getByRole('link', { name: 'Papers', exact: true }).click();
  await adminPage.getByRole('row', { name: /XFR/ }).getByRole('button', { name: 'Delete' }).click();
  await adminPage.getByRole('dialog').getByRole('button', { name: 'Delete paper' }).click();
  await expect(adminPage.getByText('Deleted XFR - Financial Reporting')).toBeVisible();
  await expect(adminPage.getByRole('row', { name: /XFR/ })).toHaveCount(0);
  await adminPage.getByRole('button', { name: /^Deleted/ }).click();
  await expect(adminPage.getByRole('row', { name: /XFR/ })).toContainText('by Nadia Hassan');

  // Book Sales people cannot open it.
  const other = await (await browser.newContext()).newPage();
  await signIn(other, 'e2e.admin');
  await other.goto('/cbe/papers');
  await expect(other).not.toHaveURL(/cbe/);
});
