import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  testMatch: ['**/*.spec.ts'],
  timeout: 360_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  webServer: process.env.PASS_RELAY_URL ? undefined : { command: 'pnpm exec vite preview --host 127.0.0.1 --port 4173 --strictPort', url: 'http://127.0.0.1:4173', reuseExistingServer: true, timeout: 60_000 },
  reporter: 'line',
  use: {
    baseURL: process.env.PASS_RELAY_URL ?? 'http://127.0.0.1:4173',
    headless: true,
    viewport: { width: 1280, height: 900 },
    trace: 'off',
    video: 'off',
    screenshot: 'off',
    launchOptions: {
      executablePath: process.env.CHROMIUM_PATH ?? '/home/kiter/.local/bin/chromium',
      args: ['--no-sandbox'],
    },
  },
});
