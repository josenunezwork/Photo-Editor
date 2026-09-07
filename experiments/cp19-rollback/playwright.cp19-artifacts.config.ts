import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: '.', testMatch: 'ask-artifacts.browser.spec.ts', workers: 1, fullyParallel: false,
  retries: 0, timeout: 90_000, expect: { timeout: 15_000 },
  outputDir: '/private/tmp/cp19-final-artifact-evidence/runner',
  reporter: [['list'], ['json', { outputFile: '/private/tmp/cp19-final-artifact-evidence/results.json' }]],
  use: { browserName: 'chromium', viewport: { width: 1440, height: 1000 }, trace: 'retain-on-failure' },
  webServer: [
    { command: 'node serve-final-artifacts.mjs standalone', url: 'http://127.0.0.1:4239/__matrix', reuseExistingServer: false },
    { command: 'node serve-final-artifacts.mjs hosted', url: 'http://127.0.0.1:4240/__matrix', reuseExistingServer: false },
    { command: 'node serve-final-artifacts.mjs agentic', url: 'http://127.0.0.1:4241/__matrix', reuseExistingServer: false },
    { command: 'node serve-final-artifacts.mjs agentDisabled', url: 'http://127.0.0.1:4242/__matrix', reuseExistingServer: false },
  ],
});
