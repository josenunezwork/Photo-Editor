import { defineConfig } from '@playwright/test';

// ADR 0046. Deliberately separate from the shipped-artifact suite on 4294: that
// one proves what a static-host user receives from `npm run build`, and its
// refusals are the standalone contract. This suite proves the OTHER artifact —
// the agentic build, whose CSP names two provider origins and whose bundle
// contains the BYO-key transports. Two artifacts, two suites; neither spec is
// edited to accommodate the other.
//
// The build uses a distinct out dir so a mode switch can never race the
// standalone `dist/` that the shipped suite and the privacy inspector read.
const port = 4295;
const outDir = 'dist-agentic';

export default defineConfig({
  expect: { timeout: 15_000 },
  fullyParallel: false,
  outputDir: '.artifacts/test-results/agentic',
  projects: [
    {
      name: 'chromium-agentic',
      // Anchored at the END of the path, not merely contained in it: a topic
      // prefix (`<topic>.agent-run.agentic.browser.spec.ts`) still collects,
      // while a basename that only carries the fragment in the middle does
      // not silently join this build-backed suite
      // (docs/agents/e2e-discipline.md § 1b).
      testMatch: /agent-run\.agentic\.browser\.spec\.ts$/,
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
    command: `VITE_AGENTIC_BUILD=true GIMPSHOP_BUILD_OUT_DIR=${outDir} npm run build`
      + ` && VITE_AGENTIC_BUILD=true GIMPSHOP_BUILD_OUT_DIR=${outDir} npx vite-node scripts/check-segmentation-lazy-boundary.ts ${outDir}`
      + ` && npx vite-node scripts/check-chunk-evaluation.ts ${outDir}`
      + ` && npm run preview -- --outDir ${outDir} --host 127.0.0.1 --port ${port.toString()} --strictPort`,
    reuseExistingServer: false,
    timeout: 180_000,
    url: `http://127.0.0.1:${port.toString()}`,
  },
  workers: 1,
});
