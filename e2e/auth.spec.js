import { expect, test } from '@playwright/test';
import { E2E_PASSWORD, signIn } from './fixtures.js';

test('each role signs in and sees only its own menu', async ({ page }) => {
  await signIn(page, 'e2e.staff');
  await expect(page.getByRole('heading', { name: 'New order' })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: 'Orders' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Staff' })).toHaveCount(0);
  await page.getByRole('button', { name: /Bilal Ahmed/ }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText('You are signed out.')).toBeVisible();

  await signIn(page, 'e2e.admin');
  await expect(nav.getByRole('link', { name: 'Staff' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Settings' })).toBeVisible();

  await page.context().clearCookies();
  await signIn(page, 'e2e.accountant');
  await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible();
  await expect(page.getByText('All campuses').first()).toBeVisible();
  await expect(nav.getByRole('link', { name: 'New order' })).toHaveCount(0);
});

test('wrong password shows one plain message', async ({ page }) => {
  await signIn(page, 'e2e.staff', 'not-my-password');
  await expect(page.getByRole('alert')).toHaveText('Wrong username or password.');
});

test('a new user must choose their own password first', async ({ page }) => {
  await signIn(page, 'e2e.newbie');
  await expect(page.getByRole('heading', { name: 'Choose your own password' })).toBeVisible();
  await page.getByLabel('Temporary password').fill(E2E_PASSWORD);
  await page.getByLabel('New password', { exact: true }).fill('quiet-harbour-lights-9');
  await page.getByLabel('Type the new password again').fill('quiet-harbour-lights-9');
  await page.getByRole('button', { name: 'Save new password' }).click();
  await expect(page.getByRole('heading', { name: 'New order' })).toBeVisible();
});

test('a staff user is sent away from admin pages', async ({ page }) => {
  await signIn(page, 'e2e.staff');
  await page.goto('/staff');
  await expect(page).toHaveURL(/\/new-order$/);
});
