// "Complete book" tick and the whole-Rs-10 round off on the New Order screen.
import { expect, test } from '@playwright/test';
import { signIn, stubPrint } from './fixtures.js';

test('complete book fills all pages, and the total is rounded up to a whole Rs 10', async ({ page }) => {
  await stubPrint(page);
  await signIn(page, 'e2e.staff');
  await page.getByLabel('VU ID').fill('BC700000001');
  await page.getByLabel('Student name').fill('Round Off Student');
  await page.getByLabel('Course code').fill('RND101');
  await page.getByLabel('Book title').fill('Round off book');

  // Without the book size the tick is not available.
  const tick = page.getByRole('checkbox', { name: /Complete book/ });
  await expect(tick).toBeDisabled();
  await page.getByRole('button', { name: 'Add book size' }).click();
  await page.getByLabel('Pages in book').fill('13');
  await expect(tick).toBeEnabled();
  await tick.check();
  await expect(page.getByLabel('Pages', { exact: true })).toHaveValue('1-13');
  await expect(page.getByLabel('Pages', { exact: true })).toHaveJSProperty('readOnly', true);

  // 13 pages = Rs 26.00, paid as Rs 30.00.
  await expect(page.getByTestId('order-total')).toHaveText('Rs 30.00');
  await expect(page.getByText('Round off (whole Rs 10)')).toBeVisible();

  await page.keyboard.press('Control+Enter');
  await expect(page.getByText(/^Saved: ZITM-\d{6}$/)).toBeVisible();
  await expect(page.getByText(/Rs 30\.00/).first()).toBeVisible();
});
