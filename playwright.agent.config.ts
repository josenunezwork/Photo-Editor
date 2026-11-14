import { defineConfig } from '@playwright/test';

import { AGENT_SPEC_PATTERN, LEGACY_AGENT_SPECS, browserWorkers } from './scripts/gate.mjs';

import { resolveE2EPorts } from './playwright.ports.mjs';

// Playwright reloads this config after assigning the worker's stable slot.
// The coordinator keeps the parent outputDir so it cleans every worker once.
const slot = process.env.TEST_PARALLEL_INDEX;
const parallelIndex = Number(slot ?? '0');
if (!Number.isInteger(parallelIndex) || parallelIndex < 0 || parallelIndex > 3) {
  throw new Error('Agent browser worker index must be between zero and three.');
}
// The Agent band of the shared E2E_PORT_BASE (default 4179 → 4193–4196, the
// literals this replaced). playwright.agent.servers.mjs derives the ports it
// binds from the same module, so the two cannot disagree.
const port = resolveE2EPorts().agent[parallelIndex];
// Headed browsers share the native clipboard. CI keeps its two-core serial lane.
const singleWorkerMode = Boolean(process.env.CI)
  || Boolean(process.env.PWDEBUG)
  || process.argv.includes('--headed');

export default defineConfig({
  expect: { timeout: 15_000 },
  fullyParallel: false,
  globalSetup: './playwright.agent.servers.mjs',
  outputDir: slot === undefined ? '.artifacts/test-results/agent-run' : `.artifacts/test-results/agent-run/worker-${slot}`,
  projects: [
    {
      name: 'chromium-agent-run',
      testMatch: AGENT_SPEC_PATTERN,
      testIgnore: LEGACY_AGENT_SPECS.map(name => `**/${name}`),
      use: { viewport: { height: 1000, width: 1440 } },
    },
    {
      name: 'chromium-agent-run-legacy',
      testMatch: LEGACY_AGENT_SPECS.map(name => `**/${name}`),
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
    channel: 'chromium',
    launchOptions: { args: ['--enable-webgl', '--ignore-gpu-blocklist'] },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  // The setup helper reads the resolved count (including --workers) and starts
  // that many independent Vite/MCP processes, private caches and strict ports.
  workers: singleWorkerMode ? 1 : browserWorkers(4),
});
