// The built app (npm run build), served by the Node server itself with the strict
// Content-Security-Policy, must work without any blocked script, style or picture.
import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { E2E_PASSWORD, E2E_STUDENT, signIn, stubPrint } from './fixtures.js';

const API = 'http://localhost:4210';

test('built app runs under the strict security policy', async ({ page }) => {
  test.skip(!fs.existsSync('client/dist/index.html'), 'run "npm run build" first');
  const problems = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(e.message));

  await stubPrint(page);
  const csp = (await page.request.get(`${API}/login`)).headers()['content-security-policy'];
  expect(csp).toContain("script-src 'self'");

  await signIn(page, 'e2e.staff', E2E_PASSWORD, API);
  await expect(page.getByRole('heading', { name: 'New order' })).toBeVisible();
  expect(page.url()).toContain(API);
  await page.getByLabel('VU ID').fill(E2E_STUDENT.vuId);
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Student name')).toHaveValue(E2E_STUDENT.name);
  await page.getByLabel('Course code').fill('CS201');
  await page.keyboard.press('Enter');
  await page.getByLabel('Pages', { exact: true }).fill('1-12');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText(/^Saved: ZITM-\d{6}$/)).toBeVisible();

  await page.emulateMedia({ media: 'print' });
  // The logo must load under the strict policy too.
  await expect(page.locator('#print-root img.r-logo').first()).toBeVisible();
  expect(
    await page
      .locator('#print-root img.r-logo')
      .first()
      .evaluate((i) => i.naturalWidth),
  ).toBeGreaterThan(0);
  expect(problems.filter((p) => /Content Security Policy|Refused/i.test(p))).toEqual([]);
});
