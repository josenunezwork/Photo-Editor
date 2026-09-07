import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: '.', testMatch: 'schema5-rollback.browser.spec.ts', timeout: 90_000,
  workers: 1, fullyParallel: false, retries: 0,
  outputDir: '/private/tmp/cp19-rollback-evidence/runner',
  reporter: [['list'], ['json', { outputFile: '/private/tmp/cp19-rollback-evidence/results.json' }]],
  use: { baseURL: 'http://127.0.0.1:4238', browserName: 'chromium', serviceWorkers: 'block',
    viewport: { width: 1280, height: 900 }, trace: 'retain-on-failure' },
  webServer: { command: 'node serve-fixtures.mjs', url: 'http://127.0.0.1:4238/__artifact', reuseExistingServer: false },
});
