import { expect, test } from '@playwright/test';
import { E2E_STUDENT, PNG, signIn, stubPrint } from './fixtures.js';

const pagesBox = (page) => page.getByLabel('Pages', { exact: true });

test.beforeEach(async ({ page }) => {
  await stubPrint(page);
  await signIn(page, 'e2e.staff');
  await expect(page.getByRole('heading', { name: 'New order' })).toBeVisible();
});

// The speed goal: an existing student with two books, keyboard only, in under 30 seconds.
// A person types slower than this test, so it also prints the time it took.
test('keyboard-only order for an existing student with two books (timed)', async ({ page }) => {
  const k = page.keyboard;
  const vuId = page.getByLabel('VU ID');
  await expect(vuId).toBeFocused();
  const started = Date.now();

  await k.type(E2E_STUDENT.vuId.toLowerCase(), { delay: 30 });
  await k.press('Enter');
  await expect(page.getByLabel('Student name')).toHaveValue(E2E_STUDENT.name);
  await expect(page.getByLabel('Course code').first()).toBeFocused(); // skipped straight to the book

  await k.type('cs20', { delay: 30 });
  await expect(page.getByRole('option', { name: /CS201 — Introduction to Programming/ })).toBeVisible();
  await k.press('Enter');
  await expect(pagesBox(page).first()).toBeFocused();
  await k.type('1-20, 15-30', { delay: 30 });
  await expect(page.getByText('30 pages (1-30) · Rs 60.00')).toBeVisible();

  await k.press('Alt+A');
  await expect(page.getByLabel('Course code').nth(1)).toBeFocused();
  await k.type('ENG101', { delay: 30 });
  await expect(page.getByRole('option', { name: /ENG101/ })).toBeVisible();
  await k.press('Enter');
  await expect(page.getByLabel('Book title').nth(1)).toBeFocused();
  await k.type('English Comprehension', { delay: 15 });
  await k.press('Enter');
  await expect(pagesBox(page).nth(1)).toBeFocused();
  await k.type('1-10', { delay: 30 });
  await expect(page.getByTestId('order-total')).toHaveText('Rs 80.00');

  await k.press('Control+Enter');
  await expect(page.getByText(/^Saved: ZITM-\d{6}$/)).toBeVisible();
  const seconds = (Date.now() - started) / 1000;
  console.log(`Keyboard-only order with 2 books took ${seconds.toFixed(1)} s (goal: under 30 s)`);
  expect(seconds).toBeLessThan(30);

  expect(await page.evaluate(() => window.__prints)).toBe(1);
  await expect(vuId).toBeFocused();
  await expect(vuId).toHaveValue('');
});

test('a new student, bank transfer with picture, and a duplicate reference is refused', async ({ page }) => {
  const ref = `TRX-${Date.now()}`;
  const fill = async (vu) => {
    await page.getByLabel('VU ID').fill(vu);
    await page.keyboard.press('Enter');
    await expect(page.getByText('New student — please type the name (phone if they have one).')).toBeVisible();
    await page.getByLabel('Student name').fill('Hamza Qureshi');
    await page.getByLabel('Phone').fill('0321-5556677');
    await page.getByLabel('Course code').fill('MTH101');
    await page.getByLabel('Book title').fill('Calculus and Analytical Geometry');
    await pagesBox(page).fill('1-40');
    await page.locator('label', { hasText: 'Bank transfer' }).click();
    await expect(page.getByRole('radio', { name: 'Bank transfer' })).toBeChecked();
    await page.getByLabel('Bank reference number').fill(ref);
  };
  await fill(`BC${Date.now().toString().slice(-9)}`);
  await page.getByRole('button', { name: 'Save and print' }).click();
  await expect(page.getByText('Please fix the boxes marked in red.')).toBeVisible();
  await expect(page.getByText('Attach a photo or screenshot of the bank transfer.')).toBeVisible();

  await page.locator('input[type=file]').setInputFiles({ name: 'transfer.png', mimeType: 'image/png', buffer: PNG });
  await page.getByRole('button', { name: 'Save and print' }).click();
  await expect(page.getByText(/^Saved: ZITM-\d{6}$/)).toBeVisible();

  await fill(`BC${(Date.now() + 1).toString().slice(-9)}`);
  await page.locator('input[type=file]').setInputFiles({ name: 'transfer.png', mimeType: 'image/png', buffer: PNG });
  await page.getByRole('button', { name: 'Save and print' }).click();
  await expect(
    page.getByText('This bank reference number has already been used. Please check the number.').first(),
  ).toBeVisible();
});

test('typing is kept after a page reload, and Esc clears with undo', async ({ page }) => {
  await page.getByLabel('VU ID').fill('BC111222333');
  await page.getByLabel('Student name').fill('Draft Person');
  await pagesBox(page).fill('5-9');
  await page.waitForTimeout(500);
  await page.reload();
  await expect(page.getByText('We brought back the order you were typing.')).toBeVisible();
  await expect(page.getByLabel('Student name')).toHaveValue('Draft Person');
  await expect(pagesBox(page)).toHaveValue('5-9');

  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Student name')).toHaveValue('');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByLabel('Student name')).toHaveValue('Draft Person');
});

test('fast typing: course code + Enter before suggestions appear still picks the book', async ({ page }) => {
  await page.getByLabel('Course code').focus();
  await page.keyboard.type('cs201'); // no pause at all, like a scanner
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Book title')).toHaveValue('Introduction to Programming');
  await expect(pagesBox(page)).toBeFocused();
});

test('page ranges show the merged count and clear errors', async ({ page }) => {
  await pagesBox(page).fill('1-10, 5-15');
  await expect(page.getByText('15 pages (1-15) · Rs 30.00')).toBeVisible();
  await pagesBox(page).fill('10-5');
  await expect(page.getByText('In "10-5" the first page must not be bigger than the last page.')).toBeVisible();
});

test('the order list finds the order and opens it', async ({ page }) => {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Orders' }).click();
  await page.getByLabel('Search orders').fill(E2E_STUDENT.name.split(' ')[0]);
  await page
    .getByRole('cell', { name: new RegExp(E2E_STUDENT.name) })
    .first()
    .click();
  await expect(page.getByRole('heading', { name: /^ZITM-\d{6}$/ })).toBeVisible();
  await expect(page.getByText(E2E_STUDENT.phone)).toBeVisible();
});
