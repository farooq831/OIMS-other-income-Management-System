import { expect, test } from '@playwright/test';
import { signIn, stubPrint } from './fixtures.js';

test('admin adds a course, staff books a student, the receipt shows only name, mobile and course', async ({
  browser,
}) => {
  // The admin adds a course with an approved discount.
  const adminPage = await (await browser.newContext()).newPage();
  await signIn(adminPage, 'e2e.short.admin');
  await expect(adminPage).toHaveURL(/\/short\/new$/);
  await adminPage.getByRole('link', { name: 'Courses' }).click();
  await adminPage.getByRole('button', { name: 'Add course' }).click();
  const dialog = adminPage.getByRole('dialog');
  await dialog.getByLabel('Course name').fill('Graphic Design');
  await dialog.getByLabel('Price (Rs)').fill('5000');
  await dialog.getByLabel(/Approved discount/).fill('500');
  await dialog.getByRole('button', { name: 'Add course' }).click();
  await expect(adminPage.getByText('Added “Graphic Design”')).toBeVisible();
  await expect(adminPage.getByRole('row', { name: /Graphic Design/ })).toContainText('Rs 5,000.00');
  await adminPage.getByRole('button', { name: 'Add course' }).first().click();
  const second = adminPage.getByRole('dialog');
  await second.getByLabel('Course name').fill('Typing Basics');
  await second.getByLabel('Price (Rs)').fill('3000');
  await second.getByRole('button', { name: 'Add course' }).click();
  await expect(adminPage.getByRole('row', { name: /Typing Basics/ })).toContainText('None');

  // The staff member books a student, using the keyboard, with the discount.
  const page = await (await browser.newContext()).newPage();
  await stubPrint(page);
  await signIn(page, 'e2e.short.staff');
  await expect(page).toHaveURL(/\/short\/new$/);
  await page.getByLabel('Student name').fill('Sara Noor');
  await page.keyboard.press('Enter');
  await page.getByLabel('Father name').fill('Noor Ahmed');
  await page.keyboard.press('Enter');
  await page.getByLabel('Date of birth').fill('2002-03-04');
  await page.getByLabel('Mobile number').fill('03211234567');
  await page.getByLabel('Address').fill('House 1, Street 3, Rawalpindi');
  // Type to search, Enter picks the best match.
  await page.getByLabel('Short course').fill('graph');
  await page.keyboard.press('Enter');
  await page.getByLabel(/Give the approved discount/).check();
  await expect(page.getByText('Rs 4,500.00').first()).toBeVisible();
  // Alt+A adds another course on the same receipt.
  await page.keyboard.press('Alt+a');
  await page.getByLabel('Short course').nth(1).fill('typing');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('booking-total')).toHaveText('Rs 7,500.00');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText(/Saved: SC-\d{6}/)).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__prints)).toBe(1);

  // The receipt: student name, mobile and course; nothing else about the student.
  await page.emulateMedia({ media: 'print' });
  const receipt = page.locator('#print-root .receipt');
  await expect(receipt.locator('.r-copy')).toHaveCount(2);
  await expect(receipt).toContainText('Short Course Receipt');
  await expect(receipt).toContainText('Sara Noor');
  await expect(receipt).toContainText('03211234567');
  await expect(receipt).toContainText('Graphic Design');
  await expect(receipt).toContainText('Typing Basics');
  await expect(receipt).toContainText('Rs 7,500.00');
  await expect(receipt).not.toContainText('Noor Ahmed');
  // The SKANS logo and the campus's own name, phones and address (from the master screen); nothing of Virtual University.
  await expect(receipt).not.toContainText('Virtual University');
  await expect(receipt.locator('.r-logo').first()).toHaveAttribute('alt', 'SKANS logo');
  await expect(receipt).toContainText('SKANS ZITM Campus');
  await expect(receipt).toContainText('Tel: 0300-1111111, 051-2222222');
  await expect(receipt).toContainText('Plot 5, Peshawar Road, Rawalpindi');
  await expect(receipt).not.toContainText('Rawalpindi, Street');
  await expect(receipt).not.toContainText('2002');
  await page.emulateMedia({ media: 'screen' });

  // The form is clear for the next student, and the booking is in the list.
  await expect(page.getByLabel('Student name')).toHaveValue('');
  await page.getByRole('link', { name: 'Bookings' }).click();
  await expect(page.getByRole('row', { name: /Sara Noor/ })).toContainText('Rs 7,500.00');

  // Dates, downloads: staff have no "Taken by" box; Excel and PDF follow the chosen dates.
  await expect(page.getByLabel('Taken by')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Excel' })).toHaveAttribute(
    'href',
    /\/api\/short\/bookings\/export\.xlsx/,
  );
  await expect(page.getByRole('link', { name: 'PDF' })).toHaveAttribute('href', /\/api\/short\/bookings\/export\.pdf/);
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(page.getByRole('row', { name: /Sara Noor/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Excel' })).toHaveAttribute('href', /from=\d{4}-\d{2}-\d{2}&to=/);
  await page.getByLabel('From').fill('2020-01-01');
  await page.getByLabel('To').fill('2020-01-02');
  await expect(page.getByText('No booking matches your search or filters.')).toBeVisible();

  // The admin filters by person, and removes a course nobody has booked (a booked one is refused).
  await adminPage.getByRole('link', { name: 'Bookings' }).click();
  await expect(adminPage.getByLabel('Taken by')).toBeVisible();
  await adminPage.getByLabel('Taken by').selectOption({ label: 'Only my bookings' });
  await expect(adminPage.getByText('No booking matches your search or filters.')).toBeVisible();
  await adminPage.getByLabel('Taken by').selectOption({ label: 'Everyone' });
  await expect(adminPage.getByRole('row', { name: /Sara Noor/ })).toBeVisible();
  // The admin deletes the booking with a reason; it moves to the Deleted view with who, when and why.
  await adminPage.getByRole('row', { name: /Sara Noor/ }).click();
  await adminPage.getByRole('button', { name: 'Delete booking' }).click();
  await adminPage.getByLabel('Why is this booking being deleted?').fill('Booked by mistake');
  await adminPage.getByRole('button', { name: 'Yes, delete it' }).click();
  await expect(adminPage.getByRole('row', { name: /Sara Noor/ })).toHaveCount(0);
  await adminPage.getByRole('button', { name: 'Deleted', exact: true }).click();
  await expect(adminPage.getByRole('row', { name: /Sara Noor/ })).toContainText('Booked by mistake');
  await expect(adminPage.getByRole('row', { name: /Sara Noor/ })).toContainText('by Rabia Anwar');
  await adminPage.getByRole('link', { name: 'Courses' }).click();
  await adminPage.getByRole('button', { name: 'Add course' }).first().click();
  await adminPage.getByRole('dialog').getByLabel('Course name').fill('Never Booked');
  await adminPage.getByRole('dialog').getByLabel('Price (Rs)').fill('1000');
  await adminPage.getByRole('dialog').getByRole('button', { name: 'Add course' }).click();
  await adminPage
    .getByRole('row', { name: /Never Booked/ })
    .getByRole('button', { name: 'Delete' })
    .click();
  await adminPage.getByRole('dialog').getByRole('button', { name: 'Delete course' }).click();
  await expect(adminPage.getByText('Deleted “Never Booked”')).toBeVisible();
  await expect(adminPage.getByRole('row', { name: /Never Booked/ })).toHaveCount(0);
  await adminPage
    .getByRole('row', { name: /Graphic Design/ })
    .getByRole('button', { name: 'Delete' })
    .click();
  await adminPage.getByRole('dialog').getByRole('button', { name: 'Delete course' }).click();
  await expect(adminPage.getByText('Deleted “Graphic Design”')).toBeVisible();
  await expect(adminPage.getByRole('row', { name: /Graphic Design/ })).toHaveCount(0);
  // Nothing vanishes: the Deleted view shows it with who deleted it.
  await adminPage.getByRole('button', { name: /^Deleted/ }).click();
  await expect(adminPage.getByRole('row', { name: /Graphic Design/ })).toContainText('by Rabia Anwar');
  await expect(adminPage.getByRole('row', { name: /Never Booked/ })).toBeVisible();

  // Another admin's team (Book Sales admin has no Short Courses at all).
  const other = await (await browser.newContext()).newPage();
  await signIn(other, 'e2e.admin');
  await other.goto('/short/courses');
  await expect(other).not.toHaveURL(/short/);
});
