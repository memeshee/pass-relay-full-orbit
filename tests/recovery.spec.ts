import { expect, test } from '@playwright/test';

test('controlled RPC outage at boot shows a safe refusal and creates no pass', async ({ page }) => {
  await page.route('https://soroban-testnet.stellar.org/**', (route) => route.abort());
  await page.goto('/#upgrade', { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'We couldn’t open a new case.' })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.status-notice')).toContainText('Stellar Testnet could not be reached');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set up this exchange' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Read the saved comparison' })).toBeVisible();
});

test('missing comparison evidence fails closed and never renders a positive table', async ({ page }) => {
  await page.route('**/evidence/wave1/index.json', (route) => route.fulfill({ status: 404, contentType: 'application/json', body: '{}' }));
  await page.route('**/evidence/release/index.json', (route) => route.fulfill({ status: 404, contentType: 'application/json', body: '{}' }));
  await page.goto('/#compare', { waitUntil: 'networkidle', timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Comparison unavailable.' })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.compare-table')).toHaveCount(0);
  await expect(page.locator('.error-text')).toContainText('No saved comparison evidence');
});

test('malformed proof reference is refused without a network lookup', async ({ page }) => {
  await page.goto('/#proof/not-a-hash', { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Reference not available.' })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.error-text')).toContainText('malformed');
});
