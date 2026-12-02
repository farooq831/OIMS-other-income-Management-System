import { expect, test } from '@playwright/test';
import { PNG, signIn } from './fixtures.js';

// Creates a short course and one cash booking through the API as the signed-in user.
async function apiBooking(page, { courseName }) {
  const csrf = (await (await page.request.get('/api/auth/me')).json()).csrfToken;
  const headers = { 'X-CSRF-Token': csrf };
  const courses = (await (await page.request.get('/api/short/courses?all=1')).json()).items;
  let course = courses.find((c) => c.name === courseName);
  if (!course) {
    course = (
      await (
        await page.request.post('/api/short/courses', { headers, data: { name: courseName, pricePaisa: 300000 } })
      ).json()
    ).course;
  }
  return page.request.post('/api/short/bookings', {
    headers,
    data: {
      idempotencyKey: crypto.randomUUID(),
      student: {
        name: 'Money Student',
        fatherName: 'Money Father',
        dob: '2001-02-03',
        mobile: '03005550001',
        address: 'Rawalpindi',
      },
      lines: [{ courseId: course.id }],
      payment: { method: 'cash' },
    },
  });
}

test('short-course money: the admin sends the day to accounts and the Short Courses accountant approves', async ({
  browser,
}) => {
  // Other tests may already have short-course sales today, so everything is worked out from this starting point.
  const staff = await browser.newPage();
  await signIn(staff, 'e2e.short.admin'); // the admin adds the course ...
  const dueBefore = (await (await staff.request.get('/api/deposits/days')).json()).duePaisa;
  expect((await apiBooking(staff, { courseName: 'Typing' })).status()).toBe(201);
  await staff.close();

  const admin = await browser.newPage();
  await signIn(admin, 'e2e.short.admin');
  const nav = admin.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Deposits' }).click();
  await expect(admin.getByRole('heading', { name: 'Send sales to accounts' })).toBeVisible();
  await expect(admin.getByRole('tablist', { name: 'Section' })).toHaveCount(0); // one module: no switch
  const due = (await (await admin.request.get('/api/deposits/days')).json()).duePaisa;
  expect(due).toBe(dueBefore + 300000);
  await admin.getByRole('button', { name: 'Tick all days to send' }).click();
  await admin.getByRole('button', { name: 'Add receipts and send' }).click();
  const dialog = admin.getByRole('dialog');
  await dialog
    .getByLabel('Amount (Rs)')
    .first()
    .fill((due / 100).toFixed(2));
  await dialog
    .getByLabel('Picture of receipt 1')
    .setInputFiles({ name: 'slip.png', mimeType: 'image/png', buffer: PNG });
  await dialog.getByRole('button', { name: /^Send Rs/ }).click();
  await expect(admin.getByText('Sent. The accounts office will check your receipts.')).toBeVisible();
  await admin.close();

  // The Book Sales accountant sees nothing of it; the Short Courses accountant approves.
  const books = await browser.newPage();
  await signIn(books, 'e2e.accountant');
  expect((await books.request.get('/api/deposits?module=short')).status()).toBe(403);
  await books.close();

  const accountant = await browser.newPage();
  await signIn(accountant, 'e2e.short.accountant');
  await expect(accountant).toHaveURL(/\/short\/bookings$/);
  await accountant.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Deposits' }).click();
  await expect(accountant.getByRole('heading', { name: 'Deposits', exact: true })).toBeVisible();
  await accountant.getByRole('button', { name: 'Approve' }).first().click();
  await expect(accountant.getByText(/^Approved Rs .* from ZITM\./)).toBeVisible();
  await accountant.close();
});

test('an admin with two modules switches the money pages between them', async ({ page }) => {
  await signIn(page, 'e2e.both.admin');
  await expect(page).toHaveURL(/\/home$/);
  await page.goto('/deposits');
  const tabs = page.getByRole('tablist', { name: 'Section' });
  await expect(tabs).toBeVisible();
  await expect(tabs.getByRole('tab', { name: 'Book Sales' })).toHaveAttribute('aria-selected', 'true');
  await tabs.getByRole('tab', { name: 'Short Courses' }).click();
  await expect(tabs.getByRole('tab', { name: 'Short Courses' })).toHaveAttribute('aria-selected', 'true');
  // The choice is remembered on the other money pages.
  await page.goto('/reports');
  await expect(
    page.getByRole('tablist', { name: 'Section' }).getByRole('tab', { name: 'Short Courses' }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('columnheader', { name: 'Bookings' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Pages' })).toHaveCount(0);
});
