import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

test.setTimeout(720_000);

async function downloadToPath(page: import('@playwright/test').Page, locator: import('@playwright/test').Locator, path: string): Promise<void> {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), locator.click()]);
  await download.saveAs(path);
}

test('three isolated browser contexts approve and settle, then a separate seller withdraws', async ({ browser, request }) => {
  const hostContext = await browser.newContext({ viewport: { width: 1280, height: 950 } });
  const host = await hostContext.newPage();
  await host.goto('/#host', { waitUntil: 'networkidle', timeout: 60_000 });
  await expect(host.getByRole('heading', { name: 'Collect two guest approvals.' })).toBeVisible({ timeout: 60_000 });

  async function createGuest(role: 'buyer' | 'seller') {
    const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
    const page = await context.newPage();
    await page.goto(`/#join/${role}`, { waitUntil: 'networkidle', timeout: 60_000 });
    await page.getByRole('button', { name: `Create temporary ${role} account` }).click();
    const address = (await page.locator('.identity-box code').innerText()).trim();
    return { context, page, address };
  }

  async function startSeparateCase(buyerAddress: string, sellerAddress: string): Promise<void> {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await host.locator('#buyer-address').fill(buyerAddress);
      await host.locator('#seller-address').fill(sellerAddress);
      await host.getByRole('button', { name: 'Create separate case' }).click();
      const preparedButton = host.getByRole('button', { name: 'Approve as upgrader and prepare requests' });
      const error = host.locator('.error-text');
      await Promise.race([preparedButton.waitFor({ timeout: 180_000 }), error.waitFor({ timeout: 180_000 })]);
      if (await preparedButton.isVisible()) return;
      const message = await error.innerText().catch(() => 'create failed');
      if (attempt === 3) throw new Error(`Host could not create separate case: ${message}`);
      await host.waitForTimeout(2_500);
    }
  }

  // Success journey: host + two independent guest contexts.
  const buyer = await createGuest('buyer');
  const seller = await createGuest('seller');
  await startSeparateCase(buyer.address, seller.address);
  await host.locator('#host-consent').check();
  await host.getByRole('button', { name: 'Approve as upgrader and prepare requests' }).click();
  await host.getByRole('button', { name: 'Download buyer request' }).waitFor({ timeout: 120_000 });
  const buyerRequest = '/tmp/opencode/relay-request-buyer.json';
  const sellerRequest = '/tmp/opencode/relay-request-seller.json';
  const buyerApproval = '/tmp/opencode/relay-approval-buyer.json';
  const sellerApproval = '/tmp/opencode/relay-approval-seller.json';
  await downloadToPath(host, host.getByRole('button', { name: 'Download buyer request' }), buyerRequest);
  await downloadToPath(host, host.getByRole('button', { name: 'Download seller request' }), sellerRequest);

  await buyer.page.locator('#request-file').setInputFiles(buyerRequest);
  await expect(buyer.page.locator('.request-review')).toBeVisible({ timeout: 60_000 });
  await expect(buyer.page.locator('.request-review')).toContainText('GA-01');
  await downloadToPath(buyer.page, buyer.page.getByRole('button', { name: 'Approve as GA buyer' }), buyerApproval);
  await expect(buyer.page.locator('.signed-status')).toContainText('Signed approval exported');
  await expect(buyer.page.getByRole('button', { name: 'Decline without signing' })).toHaveCount(0);

  await seller.page.locator('#request-file').setInputFiles(sellerRequest);
  await expect(seller.page.locator('.request-review')).toBeVisible({ timeout: 60_000 });
  await expect(seller.page.locator('.request-review')).toContainText('VIP-01');
  await downloadToPath(seller.page, seller.page.getByRole('button', { name: 'Approve as VIP seller' }), sellerApproval);

  await host.locator('#buyer-approval').setInputFiles(buyerApproval);
  await host.locator('#seller-approval').setInputFiles(sellerApproval);
  await host.getByRole('button', { name: 'Complete exchange' }).click();
  await host.locator('.hash-line a').waitFor({ timeout: 180_000 });
  const href = await host.locator('.hash-line a').getAttribute('href');
  const hash = href?.match(/\/tx\/([0-9a-f]{64})/)?.[1];
  expect(hash).toBeTruthy();
  const horizon = await request.get(`https://horizon-testnet.stellar.org/transactions/${hash}`);
  expect(horizon.ok()).toBeTruthy();
  expect((await horizon.json()).successful).toBe(true);
  await expect(host.locator('.status-line')).toContainText('Confirmed on Testnet');
  const caseHref = await host.locator('a[href^="#case/"]').first().getAttribute('href');
  expect(caseHref).toBeTruthy();
  const proofContext = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const proofPage = await proofContext.newPage();
  await proofPage.goto(`/${caseHref}`, { waitUntil: 'networkidle', timeout: 60_000 });
  await expect(proofPage.getByRole('heading', { name: 'Live Testnet case' })).toBeVisible({ timeout: 60_000 });
  await expect(proofPage.locator('.proof-page')).toContainText('Linked settlement receipt: present');
  await expect(proofPage.locator('.owner-grid')).toContainText('VIP-01 owner');
  await proofContext.close();

  // Withdrawal journey on a fresh separate case: seller withdraws from its original tab.
  await host.getByRole('button', { name: 'Start another separate case' }).click();
  await host.getByRole('heading', { name: 'Collect two guest approvals.' }).waitFor();
  const buyer2 = await createGuest('buyer');
  const seller2 = await createGuest('seller');
  await startSeparateCase(buyer2.address, seller2.address);
  await host.locator('#host-consent').check();
  await host.getByRole('button', { name: 'Approve as upgrader and prepare requests' }).click();
  await host.getByRole('button', { name: 'Download seller request' }).waitFor({ timeout: 120_000 });
  const sellerRequest2 = '/tmp/opencode/relay-request-seller-2.json';
  await downloadToPath(host, host.getByRole('button', { name: 'Download seller request' }), sellerRequest2);
  await seller2.page.locator('#request-file').setInputFiles(sellerRequest2);
  await expect(seller2.page.locator('.request-review')).toBeVisible({ timeout: 60_000 });
  await seller2.page.getByRole('button', { name: 'Withdraw VIP offer' }).click();
  await seller2.page.locator('.hash-line a').waitFor({ timeout: 180_000 });
  const withdrawHref = await seller2.page.locator('.hash-line a').getAttribute('href');
  const withdrawHash = withdrawHref?.match(/\/tx\/([0-9a-f]{64})/)?.[1];
  expect(withdrawHash).toBeTruthy();
  const withdrawHorizon = await request.get(`https://horizon-testnet.stellar.org/transactions/${withdrawHash}`);
  expect(withdrawHorizon.ok()).toBeTruthy();
  expect((await withdrawHorizon.json()).successful).toBe(true);
  await expect(seller2.page.locator('.status-line')).toContainText('VIP offer withdrawn');

  await Promise.all([hostContext.close(), buyer.context.close(), seller.context.close(), buyer2.context.close(), seller2.context.close()]);
});
