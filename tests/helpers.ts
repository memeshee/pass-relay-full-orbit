import type { Page } from '@playwright/test';

/** Test-only helper: retry a fresh page load if transient Testnet boot fails. */
export async function openUpgrade(page: Page, attempts = 5): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      await page.goto('/#upgrade', { waitUntil: 'networkidle', timeout: 60_000 });
    } catch {
      await page.waitForTimeout(2_500);
      continue;
    }
    const ready = page.getByRole('heading', { name: 'Move up to VIP' });
    const failed = page.getByRole('heading', { name: 'We couldn’t open a new case.' });
    await Promise.race([ready.waitFor({ timeout: 60_000 }), failed.waitFor({ timeout: 60_000 })]).catch(() => undefined);
    if (await ready.isVisible().catch(() => false)) return;
    await page.waitForTimeout(2_500);
  }
  throw new Error('Testnet was unavailable for all page-load attempts.');
}
