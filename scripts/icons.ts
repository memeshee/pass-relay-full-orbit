import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

async function main(): Promise<void> {
  const svg = readFileSync('public/favicon.svg', 'utf8');
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/home/kiter/.local/bin/chromium', args: ['--no-sandbox'] });
  try {
    for (const [size, path] of [[32, 'public/favicon.png'], [180, 'public/apple-touch-icon.png']] as const) {
      const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
      await page.setContent(`<!doctype html><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`, { waitUntil: 'load' });
      await page.screenshot({ path: resolve(path), omitBackground: false });
      await page.close();
      console.log(`Wrote ${path} (${size}×${size})`);
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
