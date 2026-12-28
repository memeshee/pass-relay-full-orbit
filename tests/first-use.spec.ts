import { expect, test } from '@playwright/test';
import { openUpgrade } from './helpers';

test.setTimeout(180_000);

test('automated first-use path: price first, then refusal and fee detail', async ({ page }) => {
  await openUpgrade(page);
  // Above the fold, before opening the editor: the three answers a first-time user needs.
  await expect(page.locator('.price-lines .total')).toContainText('60');
  await expect(page.locator('.promise')).toContainText('only if VIP becomes yours');
  await expect(page.getByRole('button', { name: 'Set up this exchange' })).toBeVisible();
  await expect(page.getByText('You control all three demo accounts in this tab. Nothing has been sold.')).toBeVisible();

  // A changed cap does not change the budget or silently approve the exchange.
  await page.getByRole('button', { name: 'Change the offers' }).click();
  await page.locator('#profile').selectOption('1');
  await page.locator('#extra-max').fill('60');
  await expect(page.locator('.quote-message')).toContainText('need 62');
  await expect(page.locator('#upgrader-budget')).toHaveValue('62');
  await expect(page.getByRole('button', { name: 'Set up this exchange' })).toBeDisabled();
  await page.locator('#extra-max').fill('62');
  await expect(page.locator('.quote-message')).toContainText('You add 62 test XLM');
  await expect(page.locator('.fee-detail')).toContainText('95');
  await expect(page.locator('.fee-detail')).toContainText('7');

  // The page offers a safe way to leave the example and read the comparison.
  await expect(page.getByRole('link', { name: 'Compare' })).toHaveAttribute('href', '#compare');
  await expect(page.getByRole('link', { name: 'Use three browsers' })).toHaveAttribute('href', '#host');
});
