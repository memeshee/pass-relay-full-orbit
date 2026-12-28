import { expect, test } from '@playwright/test';

test('quote makes the 5% 60/62 difference and independent budget explicit', async ({ page }) => {
  await page.goto('/#upgrade', { waitUntil: 'networkidle', timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Move up to VIP' })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Change the offers' }).click();
  await page.locator('#profile').selectOption('1');
  await page.locator('#extra-max').fill('60');
  await expect(page.locator('.quote-message')).toContainText('need 62');
  await expect(page.getByRole('button', { name: 'Set up this exchange' })).toBeDisabled();
  await expect(page.locator('#upgrader-budget')).toHaveValue('62');
  await page.locator('#extra-max').fill('62');
  await expect(page.getByRole('button', { name: 'Set up this exchange' })).toBeEnabled();
  await expect(page.locator('.fee-detail')).toContainText('95');
  await expect(page.locator('.fee-detail')).toContainText('7');
  await page.locator('#buyer-present').selectOption('no');
  await expect(page.locator('.quote-message')).toContainText('No buyer for GA');
  await expect(page.getByRole('button', { name: 'Set up this exchange' })).toBeDisabled();
  await page.locator('#buyer-present').selectOption('yes');
  await page.locator('#profile').selectOption('2');
  await expect(page.locator('.price-lines .total')).toContainText('975');
  await expect(page.getByRole('button', { name: 'Set up this exchange' })).toBeEnabled();
  await page.locator('#extra-max').fill('abc');
  await expect(page.getByRole('alert')).toContainText('plain amount');
});
