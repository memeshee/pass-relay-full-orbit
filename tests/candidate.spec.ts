import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

test.setTimeout(420_000);

async function readyUpgrade(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.goto('/#upgrade', { waitUntil: 'networkidle', timeout: 60_000 });
    const ready = page.getByRole('heading', { name: 'Move up to VIP' });
    const failed = page.getByRole('heading', { name: 'We couldn’t open a new case.' });
    await Promise.race([ready.waitFor({ timeout: 60_000 }), failed.waitFor({ timeout: 60_000 })]);
    if (await ready.isVisible()) return;
    await page.waitForTimeout(2_000);
  }
  throw new Error('Testnet was unavailable for all candidate attempts.');
}

async function startCase(page: Page): Promise<void> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await page.getByRole('button', { name: 'Set up this exchange' }).click();
    const ready = page.getByRole('button', { name: 'Review approvals' });
    const failed = page.getByRole('heading', { name: 'Nothing was sent.' });
    await Promise.race([ready.waitFor({ timeout: 180_000 }), failed.waitFor({ timeout: 180_000 })]);
    if (await ready.isVisible()) return;
    await page.getByRole('button', { name: 'Start a fresh case' }).click();
    await readyUpgrade(page);
    await page.waitForTimeout(2_000);
  }
  throw new Error('Setup did not reach the review step after three attempts.');
}

test('candidate smoke: fresh linked grant, fee-cap change, seller decline, proof link and guest routes', async ({ page, request }) => {
  await readyUpgrade(page);
  await expect(page.getByRole('link', { name: 'Use three browsers' })).toHaveAttribute('href', '#host');
  await expect(page.getByRole('link', { name: 'Compare' })).toHaveAttribute('href', '#compare');

  // Fresh linked grant on the current deployment.
  await startCase(page);
  await page.getByRole('button', { name: 'Review approvals' }).click();
  await page.getByRole('button', { name: 'Approve as GA buyer' }).waitFor({ timeout: 120_000 });
  for (const name of ['Approve as GA buyer', 'Approve as VIP seller', 'Approve my extra and exchange']) {
    await page.getByRole('button', { name }).click();
    await page.waitForTimeout(700);
  }
  await page.getByRole('button', { name: /Exchange now/ }).click();
  const settled = page.getByRole('heading', { name: 'VIP is yours.' });
  const unknown = page.getByRole('heading', { name: 'We can’t confirm the exchange yet.' });
  await Promise.race([settled.waitFor({ timeout: 120_000 }), unknown.waitFor({ timeout: 120_000 })]);
  for (let i = 0; i < 8 && !(await settled.isVisible()); i += 1) {
    const check = page.getByRole('button', { name: 'Check status' });
    if (await check.isVisible() && await check.isEnabled()) await check.click({ timeout: 5_000 }).catch(() => undefined);
    await page.waitForTimeout(3_000);
    if (await settled.isVisible()) break;
  }
  await expect(settled).toBeVisible({ timeout: 30_000 });
  const txHref = await page.getByRole('link', { name: 'View transaction' }).getAttribute('href');
  const txHash = txHref?.match(/\/tx\/([0-9a-f]{64})/)?.[1];
  expect(txHash).toBeTruthy();
  const horizon = await request.get(`https://horizon-testnet.stellar.org/transactions/${txHash}`);
  expect(horizon.ok()).toBeTruthy();
  expect((await horizon.json()).successful).toBe(true);

  // Changed cap: 60 is refused at 5%, 62 is enabled; then seller declines without signing.
  await page.getByRole('button', { name: 'Start a fresh case' }).click();
  await readyUpgrade(page);
  await page.getByRole('button', { name: 'Change the offers' }).click();
  await page.locator('#profile').selectOption('1');
  await page.locator('#extra-max').fill('60');
  await expect(page.locator('.quote-message')).toContainText('need 62');
  await expect(page.getByRole('button', { name: 'Set up this exchange' })).toBeDisabled();
  await page.locator('#extra-max').fill('62');
  await expect(page.getByRole('button', { name: 'Set up this exchange' })).toBeEnabled();
  await page.getByRole('button', { name: 'Close offer settings' }).click();
    await startCase(page);
  await page.getByRole('button', { name: 'Review approvals' }).click();
  await page.getByRole('button', { name: 'Approve as GA buyer' }).waitFor({ timeout: 120_000 });
  const sellerRow = page.locator('.approval-row').filter({ hasText: 'VIP seller' });
  await sellerRow.getByRole('button', { name: 'Decline' }).click();
  await expect(page.getByRole('heading', { name: 'This attempt was declined.' })).toBeVisible({ timeout: 30_000 });

  // Direct saved proof link works from a clean tab.
  const saved = JSON.parse(readFileSync('public/evidence/wave1/cases/04-1.json', 'utf8')) as { steps: Array<{ hash?: string }> };
  const savedHash = saved.steps.find((s) => s.hash)?.hash;
  if (!savedHash) throw new Error('Missing saved hash.');
  const proof = await page.context().newPage();
  await proof.goto(`/#proof/${savedHash}`, { waitUntil: 'networkidle', timeout: 60_000 });
  await expect(proof.getByRole('heading', { name: 'Linked settlement on the same terms' })).toBeVisible({ timeout: 60_000 });
  await proof.close();
});

test('candidate recovery: controlled read outage fails closed', async ({ page }) => {
  await page.route('https://soroban-testnet.stellar.org/**', (route) => route.abort());
  await page.goto('/#upgrade', { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'We couldn’t open a new case.' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Set up this exchange' })).toHaveCount(0);
});
