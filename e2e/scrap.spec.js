import { expect, test } from '@playwright/test';
import { signIn, stubPrint } from './fixtures.js';

// A tiny picture and a tiny PDF to attach.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');
const attachPdf = (page) =>
  page
    .locator('input[type=file]')
    .first()
    .setInputFiles({ name: 'mail.pdf', mimeType: 'application/pdf', buffer: PDF });

test('staff take a scrap sale with items and the mail PDF, the receipt lists the items, deleted sales stay visible', async ({
  browser,
}) => {
  const page = await (await browser.newContext()).newPage();
  await stubPrint(page);
  await signIn(page, 'e2e.scrap.staff');
  await expect(page).toHaveURL(/\/scrap\/new$/);

  // Buyer and two items, by keyboard.
  await page.getByLabel('Buyer name').fill('Ghulam Rasool');
  await page.keyboard.press('Enter');
  await page.getByLabel('Item name').fill('Old chairs');
  await page.keyboard.press('Enter');
  await page.getByLabel('Price (Rs)').fill('12000');
  await page.keyboard.press('Alt+a');
  await page.getByLabel('Item name').nth(1).fill('Broken fans');
  await page.getByLabel('Price (Rs)').nth(1).fill('3500');
  await expect(page.getByTestId('booking-total')).toHaveText('Rs 15,500.00');

  // The PDF is required, and only a PDF is accepted.
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText('Please fix the boxes marked in red.')).toBeVisible();
  await expect(page.getByText('Attach the PDF of the mail attachment.')).toBeVisible();
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({ name: 'mail.png', mimeType: 'image/png', buffer: PNG });
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText('The mail attachment must be a PDF.')).toBeVisible();
  await attachPdf(page);
  await expect(page.getByText('mail.pdf')).toBeVisible();
  await expect(page.getByText('The mail attachment must be a PDF.')).toHaveCount(0); // gone once corrected
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText(/Saved: SS-\d{6}/)).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__prints)).toBe(1);

  // The receipt: the buyer, each item with its price, the total; no Virtual University, no refund line.
  await page.emulateMedia({ media: 'print' });
  const receipt = page.locator('#print-root .receipt');
  await expect(receipt.locator('.r-copy')).toHaveCount(2);
  await expect(receipt).toContainText('Scrap Sale Receipt');
  await expect(receipt).toContainText('Ghulam Rasool');
  const rows = receipt.locator('.r-copy').first().locator('.r-papers-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).locator('span').nth(1)).toHaveText('Old chairs');
  await expect(rows.nth(0).locator('span').nth(2)).toHaveText('Rs 12,000.00');
  await expect(rows.nth(1).locator('span').nth(1)).toHaveText('Broken fans');
  await expect(rows.nth(1).locator('span').nth(2)).toHaveText('Rs 3,500.00');
  await expect(receipt).toContainText('Rs 15,500.00');
  await expect(receipt).not.toContainText('Virtual University');
  await expect(receipt).not.toContainText('refunded');
  await page.emulateMedia({ media: 'screen' });

  // The form is clear; item names used before are suggested.
  await expect(page.getByLabel('Buyer name')).toHaveValue('');
  await page.getByLabel('Item name').click();
  await expect(page.locator('#scrap-item-names option[value="Old chairs"]')).toHaveCount(1);
  await page.keyboard.press('Escape');

  // The sale is in the list; its mail PDF opens again.
  await page.getByRole('link', { name: 'Sales' }).click();
  await expect(page.getByRole('row', { name: /Ghulam Rasool/ })).toContainText('Old chairs, Broken fans');
  await expect(page.getByRole('row', { name: /Ghulam Rasool/ })).toContainText('Rs 15,500.00');
  await expect(page.getByRole('link', { name: 'Excel' })).toHaveAttribute(
    'href',
    /\/api\/scrap\/bookings\/export\.xlsx/,
  );
  await page.getByRole('row', { name: /Ghulam Rasool/ }).click();
  const link = page.getByRole('dialog').getByRole('link', { name: 'Open the PDF' });
  const res = await page.request.get(await link.getAttribute('href'));
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('application/pdf');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('button', { name: 'Deleted', exact: true })).toHaveCount(1); // staff see their own deleted sales

  // The admin deletes the sale with a reason; it moves to Deleted with who, when and why.
  const adminPage = await (await browser.newContext()).newPage();
  await signIn(adminPage, 'e2e.scrap.admin');
  await adminPage.getByRole('link', { name: 'Sales' }).click();
  await adminPage.getByRole('row', { name: /Ghulam Rasool/ }).click();
  await adminPage.getByRole('button', { name: 'Delete sale' }).click();
  await adminPage.getByLabel('Why is this sale being deleted?').fill('Wrong buyer');
  await adminPage.getByRole('button', { name: 'Yes, delete it' }).click();
  await expect(adminPage.getByRole('row', { name: /Ghulam Rasool/ })).toHaveCount(0);
  await adminPage.getByRole('button', { name: 'Deleted', exact: true }).click();
  await expect(adminPage.getByRole('row', { name: /Ghulam Rasool/ })).toContainText('Wrong buyer');
  await expect(adminPage.getByRole('row', { name: /Ghulam Rasool/ })).toContainText('by Waseem Akhtar');

  // The staff member who took the sale sees it under Deleted, with the reason (read-only).
  await page.getByRole('button', { name: 'Deleted', exact: true }).click();
  await expect(page.getByRole('row', { name: /Ghulam Rasool/ })).toContainText('Wrong buyer');
  await expect(page.getByRole('row', { name: /Ghulam Rasool/ })).toContainText('by Waseem Akhtar');

  // Book Sales people cannot open it.
  const other = await (await browser.newContext()).newPage();
  await signIn(other, 'e2e.admin');
  await other.goto('/scrap/bookings');
  await expect(other).not.toHaveURL(/scrap/);
});

test('six items with long names still fit one receipt sheet, and a seventh item is not offered', async ({
  browser,
}) => {
  const page = await (await browser.newContext()).newPage();
  await stubPrint(page);
  await signIn(page, 'e2e.scrap.staff');
  await page.getByLabel('Buyer name').fill('Big Buyer');
  for (let i = 1; i <= 6; i++) {
    if (i > 1) await page.keyboard.press('Alt+a');
    await page
      .getByLabel('Item name')
      .nth(i - 1)
      .fill(`Item number ${i} with a rather long descriptive name`.slice(0, 50));
    await page
      .getByLabel('Price (Rs)')
      .nth(i - 1)
      .fill('1000');
  }
  await expect(page.getByRole('button', { name: '+ Add another item' })).toBeDisabled(); // 6 is the most
  await page.keyboard.press('Alt+a');
  await expect(page.getByLabel('Item name')).toHaveCount(6);
  await expect(page.getByTestId('booking-total')).toHaveText('Rs 6,000.00');
  await attachPdf(page);
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText(/Saved: SS-\d{6}/)).toBeVisible();

  // Each copy stays within half of the C5 sheet (114.5 mm), so the two copies do not run into each other.
  await page.emulateMedia({ media: 'print' });
  const copies = page.locator('#print-root .receipt .r-copy');
  await expect(copies.locator('.r-papers-row')).toHaveCount(12);
  for (const i of [0, 1]) {
    const box = await copies.nth(i).boundingBox();
    expect(box.height).toBeLessThan(114.5 * 3.7795);
  }
  await page.emulateMedia({ media: 'screen' });
});
