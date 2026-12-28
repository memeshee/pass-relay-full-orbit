import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const sizes = [
  { name: 'phone-320', width: 320, height: 640 },
  { name: 'phone-390', width: 390, height: 844 },
  { name: 'tablet-768', width: 768, height: 1024 },
  { name: 'desktop-1440', width: 1440, height: 900 },
];

test.describe('visual and responsive checks', () => {
  for (const size of sizes) {
    test(`main counter fits ${size.name} without horizontal overflow`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await page.goto('/#upgrade', { waitUntil: 'networkidle', timeout: 60_000 });
        const ready = page.getByRole('heading', { name: 'Move up to VIP' });
        const failed = page.getByRole('heading', { name: 'We couldn’t open a new case.' });
        await Promise.race([ready.waitFor({ timeout: 60_000 }), failed.waitFor({ timeout: 60_000 })]);
        if (await ready.isVisible()) break;
        if (attempt === 2) throw new Error('Testnet was unavailable for all visual attempts.');
        await page.waitForTimeout(2_000);
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
      await expect(page.getByRole('button', { name: 'Set up this exchange' })).toBeVisible();
      await expect(page.locator('.pass')).toContainText('GA-01');
      mkdirSync('.runs/visual', { recursive: true });
      await page.screenshot({ path: `.runs/visual/${size.name}.png`, fullPage: true });
    });
  }

  test('comparison and saved proof reflow at phone width', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/#compare', { waitUntil: 'networkidle', timeout: 60_000 });
    await expect(page.getByRole('heading', { name: 'What if the seller leaves?' })).toBeVisible({ timeout: 60_000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    await page.goto('/#proof/a5c2af6740', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Reference not available.' })).toBeVisible();
  });
});
