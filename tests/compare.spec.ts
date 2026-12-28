import { expect, test } from '@playwright/test';

test('comparison renders the saved controls and counterexample from evidence', async ({ page }) => {
  await page.goto('/#compare', { waitUntil: 'networkidle', timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'What if the seller leaves?' })).toBeVisible({ timeout: 60_000 });
  const table = page.locator('.compare-table');
  for (const id of ['02', '03', '04', '05', '06', '07', '10', '24', '25']) {
    await expect(table.locator(`tr[data-case="${id}"]`)).toBeVisible();
  }
  await expect(table.locator('tr[data-case="05"]')).toContainText('upgrader has neither pass');
  await expect(table.locator('tr[data-case="07"]')).toContainText('FAILED');
  await expect(table.locator('tr[data-case="25"]')).toContainText('swap directly');
  await expect(table.locator('tr[data-case="10"]')).toContainText('VIP returns only to the seller');
  await expect(table.locator('tr[data-case="02"]')).toContainText('no pass');
  await page.locator('#family-filter').selectOption('counterexample');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table.locator('tr[data-case="25"]')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Try a new fictional case' })).toBeVisible();
  const proofLinks = await table.locator('a[href^="#proof/"]').count();
  expect(proofLinks).toBeGreaterThan(0);
});
