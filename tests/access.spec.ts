import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const evidence = JSON.parse(readFileSync('public/evidence/wave1/cases/04-1.json', 'utf8')) as { steps: Array<{ hash?: string }> };
const savedHash = evidence.steps.find((step) => step.hash)?.hash;
if (!savedHash) throw new Error('Missing saved proof hash for accessibility check.');

async function audit(page: import('@playwright/test').Page, path: string): Promise<void> {
  await page.goto(path, { waitUntil: 'networkidle', timeout: 60_000 });
  await page.waitForTimeout(300);
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  const serious = results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  if (serious.length > 0) console.log(path, serious.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.slice(0, 3).map((n) => n.target) })));
  expect(serious).toEqual([]);
}

test('axe accessibility audit on main counter, comparison and saved proof', async ({ page }) => {
  await audit(page, '/#upgrade');
  await audit(page, '/#compare');
  await audit(page, `/#proof/${savedHash}`);
});

test('quote controls have explicit labels and keyboard focus remains visible', async ({ page }) => {
  await page.goto('/#upgrade', { waitUntil: 'networkidle', timeout: 60_000 });
  await page.getByRole('button', { name: 'Change the offers' }).click();
  await expect(page.locator('#profile')).toHaveAccessibleName('Offer profile');
  await expect(page.locator('#extra-max')).toHaveAccessibleName(/Maximum I’ll add/);
  await page.locator('#extra-max').focus();
  await expect(page.locator('#extra-max')).toBeFocused();
  const outline = await page.locator('#extra-max').evaluate((element) => getComputedStyle(element).outlineStyle);
  expect(outline).not.toBe('none');
});
