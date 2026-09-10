import { defineConfig } from '@playwright/test';

// Deliberately separate from the companion-enabled dev-server project on
// 4193. This suite proves the artifact a static-host user actually receives.
const port = 4294;

export default defineConfig({
  expect: { timeout: 15_000 },
  fullyParallel: false,
  outputDir: '.artifacts/test-results/shipped-agent-run',
  projects: [
    {
      name: 'chromium-shipped-agent-run',
      // Anchored at the END of the path, not merely contained in it: a topic
      // prefix (`<topic>.agent-run.shipped.browser.spec.ts`) still collects,
      // while a basename that only carries the fragment in the middle does
      // not silently join this build-backed suite
      // (docs/agents/e2e-discipline.md § 1b).
      testMatch: /agent-run\.shipped\.browser\.spec\.ts$/,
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
