// Using the system on a phone and on a portrait tablet (touch, no keyboard shortcuts): sign in, open the menu, take a
// scrap sale, open it again in the pop-up, and read the money pages. Nothing may stick out past the screen.
import { expect, test } from '@playwright/test';
import { signIn, stubPrint } from './fixtures.js';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');
const DEVICES = [
  ['phone', { width: 390, height: 800 }],
  ['small phone', { width: 320, height: 640 }],
  ['tablet', { width: 820, height: 1180 }],
];

async function fits(page, what) {
  const wide = await page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const root = document.documentElement;
    const inDialog = [...document.querySelectorAll('dialog[open] *')].filter(
      (e) => e.getBoundingClientRect().right > w + 1,
    );
    return { page: root.scrollWidth > w + 1, dialog: inDialog.length };
  });
  expect(wide.page, `${what}: the page scrolls sideways`).toBe(false);
  expect(wide.dialog, `${what}: something in the pop-up sticks out`).toBe(0);
}

for (const [name, viewport] of DEVICES) {
  test(`a scrap sale from a ${name}: form, save, pop-up and money pages fit the screen`, async ({ browser }) => {
    const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await stubPrint(page);
    await signIn(page, 'e2e.scrap.admin');
    await expect(page).toHaveURL(/\/scrap\/new$/);
    await fits(page, 'new sale');

    await page.getByLabel('Buyer name').fill('Phone Buyer With A Fairly Long Name Mr Ghulam Rasool');
    await page.getByLabel('Item name').fill('Old chairs, wooden, about forty of them');
    await page.getByLabel('Price (Rs)').fill('12000');
    for (let i = 1; i < 4; i++) {
      await page.getByRole('button', { name: '+ Add another item' }).tap();
      await page.getByLabel('Item name').nth(i).fill(`Iron item number ${i}`);
      await page
        .getByLabel('Price (Rs)')
        .nth(i)
        .fill(String(1000 * i));
    }
    await fits(page, 'new sale with four items');
    await page
      .locator('input[type=file]')
      .first()
      .setInputFiles({ name: 'mail.pdf', mimeType: 'application/pdf', buffer: PDF });
    await page.getByRole('button', { name: 'Save and print' }).tap();
    await expect(page.getByText(/Saved: SS-\d{6}/)).toBeVisible();
    await fits(page, 'after saving');

    // Menu, then the list of sales and the pop-up.
    await page
      .getByRole('button', { name: 'Open menu' })
      .tap()
      .catch(() => {});
    if (viewport.width < 1024) {
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Sales' }).tap();
    } else {
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Sales' }).click();
    }
    await expect(page.getByRole('heading', { name: 'Scrap sales' })).toBeVisible();
    await fits(page, 'sales list');
    await page
      .getByText(/SS-\d{6}/)
      .first()
      .tap();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open the PDF' })).toBeVisible();
    await fits(page, 'sale pop-up');
    await page.keyboard.press('Escape');

    // The money pages.
    for (const link of ['Deposits', 'Reports']) {
      if (viewport.width < 1024) await page.getByRole('button', { name: 'Open menu' }).tap();
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: link }).tap();
      await expect(
        page.getByRole('heading', { name: link === 'Reports' ? 'Reports' : /Send sales to accounts|Deposits/ }).first(),
      ).toBeVisible();
      await page.waitForLoadState('networkidle').catch(() => {});
      await fits(page, link);
    }
    await context.close();
  });
}

// Forms that grow ("+ Add another ...") must still fit a small phone with four rows and a bank transfer chosen.
test('the new-sale forms of every module still fit a small phone with four rows added', async ({ browser }) => {
  test.setTimeout(300000);
  const problems = [];
  for (const user of [
    'e2e.admin',
    'e2e.short.admin',
    'e2e.acca.admin',
    'e2e.cbe.admin',
    'e2e.canteen.admin',
    'e2e.scrap.admin',
  ]) {
    const context = await browser.newContext({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await signIn(page, user);
    await page.waitForLoadState('networkidle').catch(() => {});
    const add = page.getByRole('button', { name: /^\+ Add another/ });
    for (let i = 0; i < 4 && (await add.count()) && (await add.first().isEnabled()); i++) {
      await add
        .first()
        .tap({ timeout: 5000 })
        .catch((e) => problems.push(`${user}: cannot tap "+ Add another": ${e.message.split('\n')[0]}`));
    }
    const bank = page.getByLabel(/bank transfer/i).first();
    if (await bank.count()) await bank.check({ timeout: 3000 }).catch(() => {});
    const w = await page.evaluate(() => {
      const root = document.documentElement;
      return { sideways: root.scrollWidth > root.clientWidth + 1, url: location.pathname };
    });
    if (w.sideways) problems.push(`${user} ${w.url}: scrolls sideways`);
    await context.close();
  }
  expect(problems, problems.join('\n')).toEqual([]);
});
