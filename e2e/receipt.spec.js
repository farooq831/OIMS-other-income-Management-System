// Checks the three receipt layouts and saves a PDF of each one in test-results/receipts
// so they can be looked at.
import fs from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { signIn, stubPrint } from './fixtures.js';

test('the receipt is one C5 sheet with a student copy and an office copy', async ({ page }) => {
  await stubPrint(page);
  await signIn(page, 'e2e.admin');
  await fs.mkdir('test-results/receipts', { recursive: true });
  const csrf = (await (await page.request.get('/api/auth/me')).json()).csrfToken;
  const created = await page.request.post('/api/orders', {
    headers: { 'X-CSRF-Token': csrf },
    data: {
      idempotencyKey: crypto.randomUUID(),
      student: { vuId: 'BC000000000', name: 'Test Print', phone: '03000000000' },
      lines: [
        { courseCode: 'CS101', title: 'Introduction to Computing', pageRanges: '1-10, 21-30', bookTotalPages: 100 },
      ],
      payment: { method: 'cash' },
    },
  });
  expect(created.status()).toBe(201);
  const { order } = await created.json();
  // The settings page has no printing card any more.
  await page.goto('/settings');
  await expect(page.getByText('Receipt printing')).toHaveCount(0);
  await page.goto(`/orders/${order.id}`);
  await page.getByRole('button', { name: 'Print receipt' }).click();
  await page.emulateMedia({ media: 'print' });
  const receipt = page.locator('#print-root .receipt');
  await expect(receipt).toBeVisible();
  await expect(receipt.locator('.r-copy')).toHaveCount(2);
  await expect(receipt).toContainText('STUDENT COPY'.toLowerCase(), { ignoreCase: true });
  await expect(receipt).toContainText('Office copy');
  await expect(receipt).toContainText('Book’s Receipt');
  await expect(receipt).not.toContainText('SKANS');
  await expect(receipt).not.toContainText('Order receipt');
  // The student sees only the receipt number, no campus code, no rate and no round off.
  await expect(receipt).not.toContainText('ZITM');
  await expect(receipt).not.toContainText('Round off');
  await expect(receipt).not.toContainText('Pages:');
  await expect(receipt).not.toContainText('Total pages');
  await expect(receipt).not.toContainText('Rs 2.00');
  await expect(receipt).toContainText('Virtual University Peshawar Road Campus (PRWP07)');
  await expect(receipt.locator('.r-number').first()).toHaveText(order.orderNumber.split('-').pop());
  await expect(receipt.first()).toContainText('Fee once paid shall not be refunded for any reason.');
  // The price of the complete book is shown in brackets (100 pages x Rs 2), on both copies.
  await expect(receipt.locator('.r-line').first()).toContainText('(Full book: Rs 200.00)');
  await expect(receipt.getByText('(Full book: Rs 200.00)')).toHaveCount(2);
  await expect(receipt.locator('img.r-qr')).toHaveCount(0);
  await expect(receipt.locator('img.r-logo').first()).toBeVisible();

  // C5 sheet width is 162 mm (96 px per inch, 25.4 mm per inch).
  const widthMm = ((await receipt.boundingBox()).width * 25.4) / 96;
  expect(Math.abs(widthMm - 162)).toBeLessThan(2);
  // Nothing from the screen leaks onto the printout.
  await expect(page.locator('#root')).toBeHidden();
  await expect(receipt).toHaveCSS('color', 'rgb(0, 0, 0)');
  await page.pdf({ path: 'test-results/receipts/receipt-c5.pdf', preferCSSPageSize: true });
  await receipt.screenshot({ path: 'test-results/receipts/receipt-c5.png' });
  await page.emulateMedia({ media: 'screen' });
});

test('the receipt PDF download works', async ({ page }) => {
  await signIn(page, 'e2e.staff');
  const list = await page.request.get('/api/orders?pageSize=5');
  const { items } = await list.json();
  test.skip(items.length === 0, 'needs an order from the order tests');
  await fs.mkdir('test-results/receipts', { recursive: true });
  const res = await page.request.get(`/api/orders/${items[0].id}/receipt.pdf`);
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toBe('application/pdf');
  await fs.writeFile('test-results/receipts/download-c5.pdf', await res.body());
});

test('a ZITM user cannot open a UIHS order', async ({ browser }) => {
  const uihs = await browser.newPage();
  await signIn(uihs, 'e2e.uihs');
  await expect(uihs.getByRole('heading', { name: 'New order' })).toBeVisible();
  const csrf = (await (await uihs.request.get('/api/auth/me')).json()).csrfToken;
  const created = await uihs.request.post('/api/orders', {
    headers: { 'X-CSRF-Token': csrf },
    data: {
      idempotencyKey: crypto.randomUUID(),
      student: { vuId: 'BC555000111', name: 'Uihs Student', phone: '03005550001' },
      lines: [{ courseCode: 'CS101', title: 'Introduction to Computing', pageRanges: '1-5' }],
      payment: { method: 'cash' },
    },
  });
  expect(created.status()).toBe(201);
  const { order } = await created.json();
  await uihs.close();

  const zitm = await browser.newPage();
  await signIn(zitm, 'e2e.staff');
  await expect(zitm.getByRole('heading', { name: 'New order' })).toBeVisible();
  await zitm.goto(`/orders/${order.id}`);
  await expect(zitm.getByText('We could not find that order.')).toBeVisible();
  await expect(zitm.getByText('Uihs Student')).toHaveCount(0);
  await zitm.close();
});
