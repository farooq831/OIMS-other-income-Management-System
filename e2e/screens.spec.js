// Saves screenshots of the main screens in test-results/screens (desktop and tablet) for review.
import { expect, test } from '@playwright/test';
import { E2E_STUDENT, signIn, stubPrint } from './fixtures.js';

for (const [device, viewport] of [
  ['desktop', { width: 1366, height: 900 }],
  ['tablet', { width: 820, height: 1180 }],
]) {
  test(`screenshots (${device})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    // Below 1024px wide the menu is behind the menu button (a portrait tablet or a phone); wider it is always open.
    const go = async (link) => {
      if (viewport.width < 1024) await page.getByRole('button', { name: 'Open menu' }).click();
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: link }).click();
    };
    await stubPrint(page);
    await page.goto('/login');
    await page.screenshot({ path: `test-results/screens/${device}-1-login.png` });

    await signIn(page, 'e2e.admin');
    await expect(page.getByRole('heading', { name: 'New order' })).toBeVisible();
    await page.keyboard.type(E2E_STUDENT.vuId);
    await page.keyboard.press('Enter');
    await expect(page.getByLabel('Student name')).toHaveValue(E2E_STUDENT.name);
    await page.keyboard.type('CS201');
    await page.keyboard.press('Enter');
    await page.keyboard.type('1-40, 61-80');
    await page.getByRole('button', { name: '+ Add another book' }).click();
    await page.keyboard.type('ENG');
    await page.waitForTimeout(400);
    await page.screenshot({ path: `test-results/screens/${device}-2-new-order.png`, fullPage: true });

    await go('Orders');
    await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `test-results/screens/${device}-3-orders.png`, fullPage: true });

    await go('Staff');
    await expect(page.getByRole('heading', { name: 'Staff' })).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `test-results/screens/${device}-4-staff.png`, fullPage: true });

    for (const [n, link, heading] of [[7, 'Reports', 'Reports']]) {
      await go(link);
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({
        path: `test-results/screens/${device}-${n}-${link.toLowerCase().replace(/ /g, '-')}.png`,
        fullPage: true,
      });
    }

    await page.context().clearCookies();
    await signIn(page, 'e2e.accountant');
    for (const [n, link] of [
      [9, 'Deposits'],
      [11, 'Reports'],
    ]) {
      await go(link);
      await expect(page.getByRole('heading', { name: link, exact: true })).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({
        path: `test-results/screens/${device}-${n}-accountant-${link.toLowerCase().replace(/ /g, '-')}.png`,
        fullPage: true,
      });
    }
  });
}
