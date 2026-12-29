import { expect, test } from '@playwright/test';
import { openUpgrade } from './helpers';

test.setTimeout(240_000);

const SAVED_PROOF_HASH = 'a5c2af6740ca604b7e5bfd771a88b9d2044f73fa523ba14e515ac11eeb6d1682';

test('public release links, first outcome, revised input and proof are readable from a cold browser', async ({ page, request }) => {
  // Read-only public artifacts are reachable without authentication.
  for (const path of ['/network.json', '/revision.json', '/evidence/release/index.json', '/evidence/release/ui.json', '/evidence/wave1/index.json']) {
    const response = await request.get(path);
    expect(response.ok(), path).toBeTruthy();
  }
  const revision = await (await request.get('/revision.json')).json() as { commit?: string; dirty?: boolean };
  expect(revision.commit).toMatch(/^[0-9a-f]{40}$/);
  expect(revision.dirty).toBe(false);

  // Cold counter: the first answer is the price and the conditional promise.
  await openUpgrade(page);
  await expect(page.locator('.price-lines .total')).toContainText('60');
  await expect(page.locator('.promise')).toContainText('only if VIP becomes yours');
  await expect(page.getByRole('button', { name: 'Set up this exchange' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Compare' })).toHaveAttribute('href', '#compare');
  await expect(page.getByRole('link', { name: 'Use three browsers' })).toHaveAttribute('href', '#host');

  // Revised input: the 60 cap is refused and the budget does not change; 62 shows the exact split.
  // Do not click setup: this public check is read-only and creates no accounts or passes.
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

  // Saved proof and public navigation render from a fresh tab.
  const proof = await page.context().newPage();
  await proof.goto(`/#proof/${SAVED_PROOF_HASH}`, { waitUntil: 'networkidle', timeout: 60_000 });
  await expect(proof.locator('.proof-page')).toContainText('Dated automated protocol evidence');
  await expect(proof.getByRole('heading', { name: 'Reference not available.' })).toHaveCount(0);
  await proof.close();

  const host = await page.context().newPage();
  await host.goto('/#host', { waitUntil: 'networkidle', timeout: 60_000 });
  await expect(host.getByRole('heading', { name: 'Collect two guest approvals.' })).toBeVisible({ timeout: 60_000 });
  await host.close();

  const compare = await page.context().newPage();
  await compare.goto('/#compare', { waitUntil: 'networkidle', timeout: 60_000 });
  await expect(compare.getByRole('heading', { name: 'What if the seller leaves?' })).toBeVisible({ timeout: 60_000 });
  await expect(compare.locator('table')).toBeVisible();
  await compare.close();
});
