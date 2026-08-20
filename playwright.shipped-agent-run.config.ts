import { defineConfig } from '@playwright/test';

// Deliberately separate from the companion-enabled dev-server project on
// 4193. This suite proves the artifact a static-host user actually receives.
const port = 4294;

export default defineConfig({
  expect: { timeout: 15_000 },
  fullyParallel: false,
  outputDir: 'test-results/shipped-agent-run',
  projects: [
    {
      name: 'chromium-shipped-agent-run',
      testMatch: /agent-run\.shipped\.browser\.spec\.ts/,
      use: { viewport: { height: 1000, width: 1440 } },
    },
  ],
  reporter: 'list',
  retries: 0,
  testDir: './tests/e2e',
  timeout: 120_000,
  use: {
    baseURL: `http://127.0.0.1:${port.toString()}`,
    browserName: 'chromium',
    launchOptions: { args: ['--enable-webgl', '--ignore-gpu-blocklist'] },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `npm run build && npm run preview -- --host 127.0.0.1 --port ${port.toString()} --strictPort`,
    reuseExistingServer: false,
    timeout: 120_000,
    url: `http://127.0.0.1:${port.toString()}`,
  },
  workers: 1,
});
