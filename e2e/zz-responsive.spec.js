// Responsive check (runs after the other specs): every page of every kind of user, at phone, tablet and laptop widths,
// must not scroll sideways, and buttons/links in the page must be big enough to tap.
import { expect, test } from '@playwright/test';
import { signIn } from './fixtures.js';

const USERS = [
  'e2e.master',
  'e2e.staff',
  'e2e.admin',
  'e2e.accountant',
  'e2e.short.admin',
  'e2e.acca.admin',
  'e2e.cbe.admin',
  'e2e.canteen.admin',
  'e2e.scrap.admin',
  'e2e.multi',
];
// Small phone, phone, large phone, phone on its side, tablets (portrait and landscape), laptop, desktop, wide screen.
const SIZES = [
  [320, 640],
  [360, 740],
  [414, 896],
  [667, 375],
  [768, 1024],
  [1024, 768],
  [1280, 720],
  [1920, 1080],
];
const MIN_TAP = 28;

test('no page scrolls sideways or has tiny buttons on a phone, a tablet or a small laptop', async ({ browser }) => {
  test.setTimeout(1800000);
  const problems = [];
  for (const username of USERS) {
    const context = await browser.newContext({ viewport: { width: 1366, height: 800 } });
    const page = await context.newPage();
    await signIn(page, username);
    await page.waitForLoadState('networkidle');
    const links = await page.$$eval('nav a[href^="/"]', (as) => [...new Set(as.map((a) => a.getAttribute('href')))]);
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      for (const href of ['/home', ...links]) {
        await page.goto(href);
        await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
        const found = await page.evaluate((min) => {
          const out = [];
          const root = document.documentElement;
          if (root.scrollWidth > root.clientWidth + 1) {
            const wide = [...document.body.querySelectorAll('*')]
              .filter((el) => el.getBoundingClientRect().right > root.clientWidth + 1)
              .filter((el) => !el.closest('.overflow-x-auto, [class*="overflow-x"]'))
              .slice(0, 3)
              .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 50)}`);
            out.push(`scrolls sideways (${root.scrollWidth} > ${root.clientWidth}) by ${wide.join(' | ')}`);
          }
          for (const el of document.querySelectorAll('main a, main button, header a, header button')) {
            const r = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            if (!r.width || !r.height || style.visibility === 'hidden') continue;
            if (style.display === 'inline' && el.tagName === 'A') continue; // a link inside a sentence
            if (r.height < min)
              out.push(`small control (${Math.round(r.height)}px): ${el.innerText.trim().slice(0, 30)}`);
          }
          return out;
        }, MIN_TAP);
        for (const f of new Set(found)) problems.push(`${username} ${href} @${width}: ${f}`);
      }
    }
    await context.close();
  }
  expect(problems, problems.join('\n')).toEqual([]);
});
