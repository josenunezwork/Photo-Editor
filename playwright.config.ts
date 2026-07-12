import { defineConfig } from '@playwright/test';

const port = 4179;

export default defineConfig({
  expect: {
    timeout: 10_000,
  },
  forbidOnly: Boolean(process.env.CI),
  fullyParallel: false,
  outputDir: 'test-results',
  projects: [
    {
      name: 'chromium-desktop',
      testMatch: /editor-canary\.spec\.ts/,
      use: { viewport: { width: 1440, height: 1000 } },
    },
    {
      name: 'chromium-narrow',
      testMatch: /responsive-canary\.spec\.ts/,
      use: { viewport: { width: 720, height: 900 } },
    },
  ],
  reporter: process.env.CI
    ? [['line'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : 'list',
  retries: process.env.CI ? 1 : 0,
  testDir: './tests/e2e',
  timeout: 120_000,
  use: {
    baseURL: `http://127.0.0.1:${port.toString()}`,
    browserName: 'chromium',
    launchOptions: {
      args: ['--enable-webgl', '--ignore-gpu-blocklist'],
    },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `npm run dev -- --host 127.0.0.1 --port ${port.toString()} --strictPort`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    url: `http://127.0.0.1:${port.toString()}`,
  },
  workers: 1,
});
