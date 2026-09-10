import { defineConfig } from '@playwright/test';

// RF1 runtime qualification. This suite builds and serves the agentic artifact
// before it runs, so a passing dev-server test cannot satisfy this gate.
const port = 4296;

export default defineConfig({
  expect: { timeout: 15_000 },
  fullyParallel: false,
  outputDir: '.artifacts/test-results/agent-colocation',
  projects: [
    {
      name: 'chromium-agent-colocation',
      testMatch: /agent-run\.colocation\.agentic\.browser\.spec\.ts$/,
      use: { viewport: { height: 1000, width: 1440 } },
    },
  ],
  reporter: 'list',
  retries: 0,
  testDir: './tests/e2e',
  timeout: 180_000,
  use: {
    actionTimeout: 15_000,
    baseURL: `http://127.0.0.1:${port.toString()}`,
    browserName: 'chromium',
    launchOptions: { args: ['--enable-webgl', '--ignore-gpu-blocklist'] },
    navigationTimeout: 15_000,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  workers: 1,
});
