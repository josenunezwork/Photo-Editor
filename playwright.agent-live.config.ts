import { defineConfig } from "@playwright/test";
import { consumeLiveBrowserEvaluationAdmissionTitle } from "./scripts/agent-run-live-admission";

const port = 4197;
const admissionFd = process.env.GIMPSHOP_AGENT_LIVE_ADMISSION_FD;

// Never trust an ambient claim that the strict wrapper already ran. Consume
// and close the wrapper's unlinked inherited fd once in the Playwright parent,
// remove the fd marker before any server/worker spawn, and serialize only the
// admitted title through Playwright's config metadata. Loader re-imports may
// see no fd; Playwright restores this original serialized metadata afterward.
delete process.env.GIMPSHOP_AGENT_LIVE_ADMISSION_FD;
delete process.env.GIMPSHOP_AGENT_LIVE_ADMITTED_TITLE;
const admittedTitle =
  admissionFd === "3"
    ? consumeLiveBrowserEvaluationAdmissionTitle(3)
    : null;

/** A deliberately isolated, opt-in configuration for billed browser evaluation. */
export default defineConfig({
  // The same-device companion permits a 45 second upstream Gemini deadline.
  // Expectations that wait for a provider proposal must not expire while the
  // transport is still inside that admitted window.
  expect: { timeout: 50_000 },
  fullyParallel: false,
  metadata: admittedTitle
    ? { liveBrowserAdmission: { title: admittedTitle, version: 1 } }
    : {},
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
