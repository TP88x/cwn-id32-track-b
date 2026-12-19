import { defineConfig, devices } from '@playwright/test';

/**
 * InvoiceFlow phase D · black-box E2E (mock mode) · TEST-PLAN 2.4 / 2.5
 * Run from app/:  npx playwright test -c test/e2e/playwright.config.ts [spec]
 * (app/playwright.config.ts is not used; pass -c, or use `npm run e2e`.)
 * - workers 1 / serial: reset and the Dispatcher are system-wide resources.
 * - video on at 960x540 → test/e2e/test-results/videos/TC-<id>.webm (saved by helpers.ts),
 *   then test/e2e/tools/to-gif.sh converts to evidence/gif/TC-<id>.gif.
 */
export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  outputDir: process.env.PW_OUTPUT_DIR ?? './test-results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [
    ['list'],
    ['json', { outputFile: (process.env.PW_OUTPUT_DIR ?? './test-results') + '/results.json' }],
  ],
  use: {
    baseURL: process.env.BASE_URL ?? 'http://127.0.0.1:3432',
    viewport: { width: 960, height: 540 },
    video: { mode: 'on', size: { width: 960, height: 540 } },
    screenshot: 'only-on-failure',
    trace: 'off',
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
    actionTimeout: 10_000,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 960, height: 540 },
        launchOptions: { args: ['--no-sandbox'] },
      },
    },
  ],
});
