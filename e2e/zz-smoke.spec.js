// Smoke test (runs last, after the other specs created data): every page in every kind of user's menu opens without a
// JavaScript error, a console error, a failing request, or placeholder text such as "undefined" or "NaN".
import { expect, test } from '@playwright/test';
import { signIn } from './fixtures.js';

const USERS = [
  'e2e.master',
  'e2e.staff',
  'e2e.admin',
  'e2e.accountant',
  'e2e.short.admin',
  'e2e.short.staff',
  'e2e.acca.admin',
  'e2e.acca.staff',
  'e2e.cbe.admin',
  'e2e.cbe.staff',
  'e2e.canteen.admin',
  'e2e.canteen.staff',
  'e2e.scrap.admin',
  'e2e.scrap.staff',
  'e2e.multi',
];
const PLACEHOLDERS = ['undefined', 'NaN', '[object Object]', 'Invalid Date'];

test('every page of every role opens cleanly', async ({ browser }) => {
  test.setTimeout(600000);
  const problems = [];
  for (const username of USERS) {
    const context = await browser.newContext({ viewport: { width: 1366, height: 800 } });
    const page = await context.newPage();
    let where = username;
    page.on('pageerror', (e) => problems.push(`${where}: JavaScript error: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error' && !/Failed to load resource/.test(m.text()))
        problems.push(`${where}: console error: ${m.text()}`);
    });
    page.on('response', (r) => {
      const url = new URL(r.url());
      if (url.pathname.startsWith('/api/') && r.status() >= 400 && r.status() !== 401) {
        problems.push(`${where}: ${r.status()} ${r.request().method()} ${url.pathname}`);
      }
    });
    await signIn(page, username);
    await page.waitForLoadState('networkidle');
    const links = await page.$$eval('nav a[href^="/"]', (as) => [...new Set(as.map((a) => a.getAttribute('href')))]);
    for (const href of ['/home', ...links]) {
      where = `${username} ${href}`;
      await page.goto(href);
      await page.waitForLoadState('networkidle');
      const text = await page.evaluate(() => document.body.innerText);
      for (const bad of PLACEHOLDERS) {
        if (text.includes(bad)) problems.push(`${where}: the page shows "${bad}"`);
      }
      if (!(await page.locator('h1').first().innerText()).trim()) problems.push(`${where}: no page heading`);
    }
    await context.close();
  }
  expect(problems, problems.join('\n')).toEqual([]);
});
