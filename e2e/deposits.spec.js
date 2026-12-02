// The campus admin sends the sales of chosen days with receipts; the accountant approves them.
import { expect, test } from '@playwright/test';
import { PNG, apiOrder, signIn } from './fixtures.js';

test('a deposit sent back shows a red message to the admin until the days are sent again', async ({ browser }) => {
  const admin = await browser.newPage();
  await signIn(admin, 'e2e.admin');
  await apiOrder(admin, { pages: '1-20' });
  const due = (await (await admin.request.get('/api/deposits/days')).json()).duePaisa;
  const csrf = (await (await admin.request.get('/api/auth/me')).json()).csrfToken;
  const sendOnce = async () => {
    const days = (await (await admin.request.get('/api/deposits/days')).json()).days.filter((d) => d.duePaisa > 0);
    const total = days.reduce((t, d) => t + d.duePaisa, 0);
    const res = await admin.request.post('/api/deposits', {
      headers: { 'X-CSRF-Token': csrf },
      multipart: {
        data: JSON.stringify({
          days: days.map((d) => d.day),
          receipts: [{ kind: 'bank_deposit', amountPaisa: total }],
        }),
        receipts: { name: 'slip.png', mimeType: 'image/png', buffer: PNG },
      },
    });
    expect(res.status()).toBe(201);
    return (await res.json()).deposit;
  };
  expect(due).toBeGreaterThan(0);
  const deposit = await sendOnce();

  const accountant = await browser.newPage();
  await signIn(accountant, 'e2e.accountant');
  const accCsrf = (await (await accountant.request.get('/api/auth/me')).json()).csrfToken;
  const back = await accountant.request.post(`/api/deposits/${deposit.id}/review`, {
    headers: { 'X-CSRF-Token': accCsrf },
    data: { decision: 'rejected', note: 'Slip is not clear' },
  });
  expect(back.status()).toBe(200);
  await accountant.close();

  await admin.goto('/deposits');
  await expect(admin.getByText(/^Sent back by accounts: Rs/)).toBeVisible();
  await expect(admin.getByText('Reason: Slip is not clear')).toBeVisible();

  await sendOnce(); // sent again: the message goes away
  await admin.reload();
  await expect(admin.getByText(/^Sent back by accounts/)).toHaveCount(0);
  await admin.close();
});

test('admin sends days with receipts, accountant approves, and staff cannot see the page', async ({ browser }) => {
  const staffPage = await browser.newPage();
  await signIn(staffPage, 'e2e.staff');
  await expect(staffPage.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Deposits' })).toHaveCount(
    0,
  );
  await staffPage.goto('/deposits');
  await expect(staffPage.getByRole('heading', { name: 'New order' })).toBeVisible(); // sent back to the start page
  await apiOrder(staffPage, { pages: '1-30' });
  await staffPage.close();

  const admin = await browser.newPage();
  await signIn(admin, 'e2e.admin');
  await admin.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Deposits' }).click();
  await expect(admin.getByRole('heading', { name: 'Send sales to accounts' })).toBeVisible();
  const due = (await (await admin.request.get('/api/deposits/days')).json()).duePaisa;
  expect(due).toBeGreaterThan(0);
  const rupees = (due / 100).toFixed(2);

  await admin.getByRole('button', { name: 'Tick all days to send' }).click();
  await admin.getByRole('button', { name: 'Add receipts and send' }).click();
  const dialog = admin.getByRole('dialog');
  const send = dialog.getByRole('button', { name: /^Send Rs/ });
  await expect(send).toBeDisabled();

  // Two receipts: the second one fixes the amount so that they match the total.
  const half = Math.floor(due / 2);
  await dialog
    .getByLabel('Amount (Rs)')
    .first()
    .fill((half / 100).toFixed(2));
  await dialog
    .getByLabel('Picture of receipt 1')
    .setInputFiles({ name: 'slip.png', mimeType: 'image/png', buffer: PNG });
  await expect(send).toBeDisabled(); // does not match yet
  await dialog.getByRole('button', { name: '+ Add another receipt' }).click();
  await dialog
    .getByLabel('Amount (Rs)')
    .nth(1)
    .fill(((due - half) / 100).toFixed(2));
  await dialog
    .getByLabel('Picture of receipt 2')
    .setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: PNG });
  await expect(dialog.getByText('Matches')).toBeVisible();
  await send.click();
  await expect(admin.getByText('Sent. The accounts office will check your receipts.')).toBeVisible();
  await expect(admin.getByText('Waiting for accounts').first()).toBeVisible();
  expect((await (await admin.request.get('/api/deposits/days')).json()).duePaisa).toBe(0);
  expect(rupees).toMatch(/^\d+\.\d{2}$/);
  await admin.close();

  const accountant = await browser.newPage();
  await signIn(accountant, 'e2e.accountant');
  await accountant.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Deposits' }).click();
  await expect(accountant.getByRole('heading', { name: 'Deposits', exact: true })).toBeVisible();
  // The accountant can open a day to check what each person took against the money sent.
  await accountant
    .getByRole('button', { name: /^\d{2} \w{3} \d{4}$/ })
    .first()
    .click();
  const check = accountant.getByRole('dialog');
  await expect(check.getByText('Bilal Ahmed').or(check.getByText(/e2e/i)).first()).toBeVisible();
  await expect(check.getByText(/sent in this deposit/)).toBeVisible();
  await check.getByRole('button', { name: 'Close' }).first().click();
  await accountant.getByRole('button', { name: 'Approve' }).first().click();
  await expect(accountant.getByText(/^Approved Rs .* from ZITM\./)).toBeVisible();
  await accountant.close();
});
