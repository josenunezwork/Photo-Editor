import { defineConfig } from "@playwright/test";

const port = 4197;

/** A deliberately isolated, opt-in configuration for billed browser evaluation. */
export default defineConfig({
  // The same-device companion permits a 45 second upstream Gemini deadline.
  // Expectations that wait for a provider proposal must not expire while the
  // transport is still inside that admitted window.
  expect: { timeout: 50_000 },
  fullyParallel: false,
  outputDir: "test-results/agent-run-live",
  preserveOutput: "never",
  reporter: "list",
  retries: 0,
  testDir: "./tests/e2e",
  testMatch: /agent-run\.live-gemini\.spec\.ts/,
  timeout: 180_000,
  use: {
    baseURL: `http://127.0.0.1:${port.toString()}`,
    browserName: "chromium",
    launchOptions: { args: ["--enable-webgl", "--ignore-gpu-blocklist"] },
    screenshot: "off",
    serviceWorkers: "block",
    trace: "off",
    video: "off",
    viewport: { height: 900, width: 1440 },
  },
  webServer: {
    command: `npm run automation:agent-companion -- --port ${port.toString()} --strictPort`,
    reuseExistingServer: false,
    timeout: 120_000,
    url: `http://127.0.0.1:${port.toString()}`,
  },
  workers: 1,
  maxFailures: 1,
});
