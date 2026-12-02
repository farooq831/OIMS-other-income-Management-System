import { expect, test } from '@playwright/test';
import { signIn, stubPrint } from './fixtures.js';

// A tiny picture and a tiny PDF to attach as bills.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');

test('admin adds a canteen, staff takes rent and electricity with attached bills, the receipt says which is which, deleted items stay visible', async ({
  browser,
}) => {
  // The admin adds the canteen: the owner and the campus.
  const adminPage = await (await browser.newContext()).newPage();
  await signIn(adminPage, 'e2e.canteen.admin');
  await expect(adminPage).toHaveURL(/\/canteen\/new$/);
  await adminPage.getByRole('link', { name: 'Canteens', exact: true }).click();
  await adminPage.getByRole('button', { name: 'Add canteen' }).first().click();
  const dialog = adminPage.getByRole('dialog');
  await dialog.getByLabel('Owner name').fill('Kamal Hussain');
  await dialog.getByLabel(/Agreed monthly rent/).fill('30000');
  // The campus is not a choice: it is the admin's own, shown as text.
  await expect(dialog.getByTestId('canteen-campus')).toContainText('ZITM');
  await expect(dialog.getByRole('combobox')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Add canteen' }).click();
  await expect(adminPage.getByText('Added Kamal Hussain')).toBeVisible();
  const row = adminPage.getByRole('row', { name: /Kamal Hussain/ });
  await expect(row.getByRole('cell').nth(0)).toHaveText('Kamal Hussain');
  await expect(row.getByRole('cell').nth(1)).toContainText('ZITM');
  await expect(row).toContainText('Rs 30,000.00'); // the agreed rent

  // Staff: pick the canteen, add a rent bill and an electricity bill, each with its file.
  const page = await (await browser.newContext()).newPage();
  await stubPrint(page);
  await signIn(page, 'e2e.canteen.staff');
  await expect(page).toHaveURL(/\/canteen\/new$/);
  await page.getByLabel('Canteen owner').fill('kam');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Campus: ZITM')).toBeVisible();
  await expect(page.getByText('Agreed monthly rent: Rs 30,000.00')).toBeVisible(); // a hint for the rent bill
  await page.getByLabel('Amount (Rs)').fill('25000');
  await page.locator('input[type=file]').nth(0).setInputFiles({ name: 'rent.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.getByText('rent.png')).toBeVisible();
  await page.keyboard.press('Alt+a');
  // The next bill is the other kind (electricity) for the same month.
  await expect(page.getByLabel('Electricity bill').last()).toBeChecked();
  await page.getByLabel('Amount (Rs)').nth(1).fill('8500');
  await expect(page.getByTestId('booking-total')).toHaveText('Rs 33,500.00');

  // The second bill has no attachment yet: a clear message appears before anything is saved.
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText('Please fix the boxes marked in red.')).toBeVisible();
  await expect(page.getByText('Attach the picture or PDF of this bill.')).toBeVisible();
  await page
    .locator('input[type=file]')
    .nth(1)
    .setInputFiles({ name: 'electricity.pdf', mimeType: 'application/pdf', buffer: PDF });
  await expect(page.getByText('Attach the picture or PDF of this bill.')).toHaveCount(0); // gone once corrected
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText(/Saved: CN-\d{6}/)).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__prints)).toBe(1);

  // The receipt: canteen owner and campus, and which bill is rent and which is electricity.
  await page.emulateMedia({ media: 'print' });
  const receipt = page.locator('#print-root .receipt');
  await expect(receipt.locator('.r-copy')).toHaveCount(2);
  await expect(receipt).toContainText('Canteen Bills Receipt');
  await expect(receipt).toContainText('Kamal Hussain');
  const rows = receipt.locator('.r-copy').first().locator('.r-papers-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).locator('span').nth(0)).toHaveText('Rent bill');
  await expect(rows.nth(0).locator('span').nth(2)).toHaveText('Rs 25,000.00');
  await expect(rows.nth(1).locator('span').nth(0)).toHaveText('Electricity bill');
  await expect(rows.nth(1).locator('span').nth(2)).toHaveText('Rs 8,500.00');
  await expect(receipt).toContainText('Rs 33,500.00');
  await expect(receipt).not.toContainText('Virtual University');
  await expect(receipt).not.toContainText('refunded'); // no refund line on a canteen receipt
  await page.emulateMedia({ media: 'screen' });

  // The form is clear for the next payment.
  await expect(page.getByLabel('Canteen owner')).toHaveValue('');

  // The receipt is in the list; both attached bills can be opened again (a picture and a PDF).
  await page.getByRole('link', { name: 'Receipts' }).click();
  await expect(page.getByRole('row', { name: /Kamal Hussain/ })).toContainText('Rent bill, Electricity bill');
  await page.getByRole('row', { name: /Kamal Hussain/ }).click();
  const links = page.getByRole('dialog').getByRole('link', { name: /Open (PDF|picture)/ });
  await expect(links).toHaveCount(2);
  for (const [i, type] of ['image/png', 'application/pdf'].entries()) {
    const res = await page.request.get(await links.nth(i).getAttribute('href'));
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain(type);
  }
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('button', { name: 'Deleted', exact: true })).toHaveCount(1); // staff see their own deleted sales

  // Paying the same bill again shows a warning (it is not blocked).
  await page.getByRole('link', { name: 'New payment' }).click();
  await page.getByLabel('Canteen owner').fill('kam');
  await page.keyboard.press('Enter');
  await expect(page.getByText(/Rent bill for .* was already paid: CN-\d{6}/)).toBeVisible();
  await page.keyboard.press('Escape');

  // The admin sees who has paid this month, and that the next month is still unpaid.
  await adminPage.getByRole('link', { name: 'Who has paid' }).click();
  await expect(adminPage.getByTestId('monthly-summary')).toContainText('rent paid by 0 of 1');
  await expect(adminPage.getByTestId('monthly-summary')).toContainText('electricity paid by 1 of 1');
  const paidRow = adminPage.getByRole('row', { name: /Kamal Hussain/ });
  await expect(adminPage.getByTestId('monthly-summary')).toContainText('1 part paid'); // Rs 25,000 of Rs 30,000 agreed
  await expect(paidRow).toContainText('Part paid');
  await expect(paidRow).toContainText('of Rs 30,000.00 agreed');
  await expect(paidRow).toContainText('Rs 25,000.00');
  await expect(paidRow).toContainText('Rs 8,500.00');
  await adminPage.getByRole('button', { name: /Later month/ }).click();
  await expect(adminPage.getByTestId('monthly-summary')).toContainText('rent paid by 0 of 1');
  await expect(adminPage.getByRole('row', { name: /Kamal Hussain/ })).toContainText('Not paid');

  // The admin deletes the receipt with a reason; it moves to Deleted with who, when and why.
  await adminPage.getByRole('link', { name: 'Receipts' }).click();
  await adminPage.getByRole('row', { name: /Kamal Hussain/ }).click();
  await adminPage.getByRole('button', { name: 'Delete receipt' }).click();
  await adminPage.getByLabel('Why is this receipt being deleted?').fill('Wrong canteen');
  await adminPage.getByRole('button', { name: 'Yes, delete it' }).click();
  await expect(adminPage.getByRole('row', { name: /Kamal Hussain/ })).toHaveCount(0);
  await adminPage.getByRole('button', { name: 'Deleted', exact: true }).click();
  await expect(adminPage.getByRole('row', { name: /Kamal Hussain/ })).toContainText('Wrong canteen');
  await expect(adminPage.getByRole('row', { name: /Kamal Hussain/ })).toContainText('by Tariq Mehmood');

  // A deleted canteen is not lost either.
  await adminPage.getByRole('link', { name: 'Canteens', exact: true }).click();
  await adminPage
    .getByRole('row', { name: /Kamal Hussain/ })
    .getByRole('button', { name: 'Delete' })
    .click();
  await adminPage.getByRole('dialog').getByRole('button', { name: 'Delete canteen' }).click();
  await expect(adminPage.getByRole('row', { name: /Kamal Hussain/ })).toHaveCount(0);
  await adminPage.getByRole('button', { name: /^Deleted/ }).click();
  await expect(adminPage.getByRole('row', { name: /Kamal Hussain/ })).toContainText('by Tariq Mehmood');

  // Book Sales people cannot open it.
  const other = await (await browser.newContext()).newPage();
  await signIn(other, 'e2e.admin');
  await other.goto('/canteen/canteens');
  await expect(other).not.toHaveURL(/canteen/);
});
