import { defineConfig } from '@playwright/test';

const port = 4180;

export default defineConfig({
  expect: {
    timeout: 10_000,
  },
  fullyParallel: false,
  outputDir: '.artifacts/test-results/docs-screenshots',
  reporter: 'list',
  retries: 0,
  testDir: './tests/e2e',
  testMatch: /docs-screenshots\.spec\.ts/,
  // This is one transactional, twelve-state journey with pixel-delta,
  // reversibility, no-network, and byte-stability proofs. Keep a measured
  // suite budget here instead of weakening any individual evidence gate.
  timeout: 120_000,
  use: {
    baseURL: `http://127.0.0.1:${port.toString()}`,
    browserName: 'chromium',
    colorScheme: 'dark',
    deviceScaleFactor: 0.8,
    launchOptions: {
      args: ['--enable-webgl', '--ignore-gpu-blocklist'],
    },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    viewport: { height: 900, width: 1600 },
  },
  webServer: {
    command: `npm run dev -- --host 127.0.0.1 --port ${port.toString()} --strictPort`,
    reuseExistingServer: false,
    timeout: 120_000,
    url: `http://127.0.0.1:${port.toString()}`,
  },
  workers: 1,
});
