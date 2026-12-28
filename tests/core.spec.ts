import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const stage = process.env.PASS_RELAY_STAGE ?? 'core';
const uiOut = process.env.PASS_RELAY_UI_OUT ?? `.runs/ui/${stage}.json`;
const observed: Record<string, unknown> = {
  stage,
  browser: 'Chromium (Playwright)',
  viewport: { width: 1280, height: 900 },
  automatedQa: true,
  startedAt: new Date().toISOString(),
  cases: {} as Record<string, unknown>,
  misses: [] as string[],
};

function writeObserved(): void {
  mkdirSync(dirname(uiOut), { recursive: true });
  writeFileSync(uiOut, `${JSON.stringify(observed, null, 2)}\n`);
}

async function waitForUpgrade(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Move up to VIP' })).toBeVisible({ timeout: 60_000 });
}

async function startCase(page: Page): Promise<void> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await page.getByRole('button', { name: 'Set up this exchange' }).click();
    const ready = page.getByRole('button', { name: 'Review approvals' });
    const failed = page.getByRole('heading', { name: 'The exchange did not complete.' });
    await Promise.race([ready.waitFor({ timeout: 180_000 }), failed.waitFor({ timeout: 180_000 })]);
    if (await ready.isVisible()) return;
    const message = await page.locator('.outcome-panel').innerText().catch(() => 'setup failed');
    (observed.misses as string[]).push(`setup attempt ${attempt} failed: ${message.slice(0, 140)}`);
    writeObserved();
    await page.getByRole('button', { name: 'Start a fresh case' }).click();
    await waitForUpgrade(page);
    await page.waitForTimeout(2_500);
  }
  throw new Error('Setup did not reach the review step after three attempts.');
}

async function approveAndSettle(page: Page): Promise<{ hash: string; event: string }> {
  await startCase(page);
  const readyText = await page.locator('.task-column').innerText();
  const event = readyText.match(/Edition (\d+)/)?.[1] ?? 'unknown';
  await page.getByRole('button', { name: 'Review approvals' }).click();
  await page.getByRole('button', { name: 'Approve as GA buyer' }).waitFor({ timeout: 120_000 });
  for (const name of ['Approve as GA buyer', 'Approve as VIP seller', 'Approve my extra and exchange']) {
    await page.getByRole('button', { name }).click();
    await page.waitForTimeout(700);
  }
  await page.getByRole('button', { name: /Exchange now/ }).waitFor({ timeout: 30_000 });
  await page.getByRole('button', { name: /Exchange now/ }).click();
  const settled = page.getByRole('heading', { name: 'VIP is yours.' });
  const unknown = page.getByRole('heading', { name: 'We can’t confirm the exchange yet.' });
  await Promise.race([settled.waitFor({ timeout: 120_000 }), unknown.waitFor({ timeout: 120_000 })]);
  if (!(await settled.isVisible())) {
    const hashText = await page.locator('.hash-line code').first().innerText().catch(() => 'unknown hash');
    for (let attempt = 1; attempt <= 8 && !(await settled.isVisible()); attempt += 1) {
      (observed.misses as string[]).push(`settlement ${hashText} was unconfirmed; read-only status check ${attempt}`);
      writeObserved();
      const check = page.getByRole('button', { name: 'Check status' });
      if (await check.isVisible() && await check.isEnabled()) await check.click({ timeout: 5_000 }).catch(() => undefined);
      await page.waitForTimeout(3_000);
      if (await settled.isVisible()) break;
    }
  }
  if (!(await settled.isVisible())) throw new Error('Settlement did not confirm after read-only status checks.');
  const href = await page.getByRole('link', { name: 'View transaction' }).getAttribute('href');
  const hash = href?.match(/\/tx\/([0-9a-f]{64})/)?.[1];
  if (!hash) throw new Error('Settled page did not expose a transaction hash.');
  return { hash, event };
}

test('core journey: live linked settlement, changed fee cap and withdrawal', async ({ page, request }) => {
  await page.goto('/#upgrade', { waitUntil: 'networkidle', timeout: 60_000 });
  await waitForUpgrade(page);
  const revision = await (await request.get('/revision.json')).json() as { commit?: string };
  observed.origin = new URL(page.url()).origin;
  observed.deployedRevision = revision.commit;
  const cases = observed.cases as Record<string, unknown>;

  // 1. Default profile: 40/100 with only 60 extra.
  const started = Date.now();
  const linked = await approveAndSettle(page);
  const horizon = await request.get(`https://horizon-testnet.stellar.org/transactions/${linked.hash}`);
  expect(horizon.ok()).toBeTruthy();
  const horizonBody = await horizon.json() as { successful?: boolean };
  expect(horizonBody.successful).toBe(true);
  cases.linked = { ...linked, successful: horizonBody.successful, durationMs: Date.now() - started };
  writeObserved();

  // 2. 5% seller royalties: 60 cap is refused by the quote; 62 settles.
  await page.getByRole('button', { name: 'Start a fresh case' }).click();
  await waitForUpgrade(page);
  await page.getByRole('button', { name: 'Change the offers' }).click();
  await page.locator('#profile').selectOption('1');
  await page.locator('#extra-max').fill('60');
  await expect(page.locator('.quote-message')).toContainText('need 62');
  await expect(page.getByRole('button', { name: 'Set up this exchange' })).toBeDisabled();
  cases.feeCap60 = { outcome: 'client-stop', message: await page.locator('.quote-message').innerText() };
  writeObserved();
  await page.locator('#extra-max').fill('62');
  await expect(page.getByRole('button', { name: 'Set up this exchange' })).toBeEnabled();
  const feeStarted = Date.now();
  const fee = await approveAndSettle(page);
  const feeHorizon = await request.get(`https://horizon-testnet.stellar.org/transactions/${fee.hash}`);
  expect(feeHorizon.ok()).toBeTruthy();
  const feeBody = await feeHorizon.json() as { successful?: boolean };
  expect(feeBody.successful).toBe(true);
  cases.feeCap62 = { ...fee, successful: feeBody.successful, durationMs: Date.now() - feeStarted };
  writeObserved();

  // 3. Seller withdrawal after passes are issued: GA stays with the upgrader.
  await page.getByRole('button', { name: 'Start a fresh case' }).click();
  await waitForUpgrade(page);
  await page.getByRole('button', { name: 'Change the offers' }).click();
  await page.locator('#profile').selectOption('0');
  await page.getByRole('button', { name: 'Close offer settings' }).click();
  const withdrawStarted = Date.now();
  await startCase(page);
  await page.getByRole('button', { name: 'Have the VIP seller withdraw' }).waitFor({ timeout: 180_000 });
  await page.getByRole('button', { name: 'Have the VIP seller withdraw' }).click();
  const withdrawn = page.getByRole('heading', { name: /VIP was withdrawn/ });
  const withdrawUnknown = page.getByRole('heading', { name: 'We can’t confirm the exchange yet.' });
  await Promise.race([withdrawn.waitFor({ timeout: 120_000 }), withdrawUnknown.waitFor({ timeout: 120_000 })]);
  for (let attempt = 1; attempt <= 8 && !(await withdrawn.isVisible()); attempt += 1) {
    const hashText = await page.locator('.hash-line code').first().innerText().catch(() => 'unknown hash');
    (observed.misses as string[]).push(`withdrawal ${hashText} was unconfirmed; read-only status check ${attempt}`);
    writeObserved();
    const check = page.getByRole('button', { name: 'Check status' });
    if (await check.isVisible() && await check.isEnabled()) await check.click({ timeout: 5_000 }).catch(() => undefined);
    await page.waitForTimeout(3_000);
  }
  if (!(await withdrawn.isVisible())) throw new Error('Withdrawal did not confirm after read-only status checks.');
  const withdrawHref = await page.getByRole('link', { name: 'View withdrawal transaction' }).getAttribute('href');
  const withdrawHash = withdrawHref?.match(/\/tx\/([0-9a-f]{64})/)?.[1];
  if (!withdrawHash) throw new Error('Withdrawal did not expose a transaction hash.');
  const withdrawHorizon = await request.get(`https://horizon-testnet.stellar.org/transactions/${withdrawHash}`);
  expect(withdrawHorizon.ok()).toBeTruthy();
  cases.withdrawal = { hash: withdrawHash, outcome: await page.getByRole('heading', { level: 1 }).innerText(), durationMs: Date.now() - withdrawStarted };
  writeObserved();
  observed.finishedAt = new Date().toISOString();
  writeObserved();
});
