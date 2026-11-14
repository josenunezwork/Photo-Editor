import { defineConfig } from '@playwright/test';
import { browserWorkers } from './scripts/gate.mjs';

import { resolveE2EPorts } from './playwright.ports.mjs';

// Playwright reloads this config after assigning its stable parallel slot.
// These disjoint ranges match the closed kinds in playwright.agent.servers.mjs.
const slot = process.env.TEST_PARALLEL_INDEX;
const parallelIndex = Number(slot ?? '0');
if (!Number.isInteger(parallelIndex) || parallelIndex < 0 || parallelIndex > 2) {
  throw new Error('Default browser worker index must be between zero and two.');
}
// Both bands come from the shared E2E_PORT_BASE (default 4179, so unset means
// plain 4179/4181/4182 and hosted 4187-4189 exactly as before). The server
// helper derives its own ports from the same module, so a slot's baseURL and
// the Vite process answering it cannot drift. See docs/agents/e2e-discipline.md
// for the one-file-from-a-lane recipe this exists for.
const { hosted: hostedPorts, plain: plainPorts } = resolveE2EPorts();
const port = plainPorts[parallelIndex];
const hostedPort = hostedPorts[parallelIndex];
// CI has two cores; headed browsers share the native clipboard.
const singleWorkerMode = Boolean(process.env.CI)
  || Boolean(process.env.PWDEBUG)
  || process.argv.includes('--headed');

export default defineConfig({
  expect: {
    timeout: 10_000,
  },
  forbidOnly: Boolean(process.env.CI),
  fullyParallel: false,
  globalSetup: './playwright.default.servers.mjs',
  // The coordinator cleans the parent once; workers write only their own leaves.
  outputDir: slot === undefined ? '.artifacts/test-results' : `.artifacts/test-results/worker-${slot}`,
  projects: [
    {
      name: 'chromium-desktop',
      testMatch: /(?:automation-execution-gate|blend\.parity\.browser|creative-studio-artifact|editor-canary|home-library|theme-appearance|ux-intuitiveness|lut3d\.parity\.browser)\.spec\.ts$/,
      use: { viewport: { width: 1440, height: 1000 } },
    },
    {
      name: 'chromium-narrow',
      testMatch: /responsive-canary\.spec\.ts$/,
      use: { viewport: { width: 720, height: 900 } },
    },
    {
      name: 'chromium-hosted',
      testMatch: /(?:hosted-access|hosted-erase-context|hosted-projects-sync)\.spec\.ts$/,
      use: {
        baseURL: `http://127.0.0.1:${hostedPort.toString()}`,
        viewport: { width: 1280, height: 900 },
      },
    },
    // Agent Run browser specs deliberately live under the dedicated
    // playwright.agent.config.ts (npm run test:e2e:agent-run): they need the
    // development-only local-AI endpoints and independent servers on its own
    // band (E2E_PORT_BASE + 14…17, so 4193–4196 by default) that the ordinary
    // and hosted projects must never gain.
  ],
  reporter: process.env.CI
    ? [['line'], ['html', { open: 'never', outputFolder: '.artifacts/playwright-report' }]]
    : 'list',
  retries: 0,
  testDir: './tests/e2e',
  timeout: 120_000,
  use: {
    baseURL: `http://127.0.0.1:${port.toString()}`,
    browserName: 'chromium',
    channel: 'chromium',
    launchOptions: {
      args: ['--enable-webgl', '--ignore-gpu-blocklist'],
    },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  // Each slot owns both kinds; project routing selects its matching environment.
  workers: singleWorkerMode ? 1 : browserWorkers(3),
});
