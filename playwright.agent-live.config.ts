import { defineConfig } from '@playwright/test';
import {
  consumeLiveBrowserEvaluationAdmissionTitle,
  LIVE_BROWSER_EVALUATION_ADMISSION_VERSION,
  LIVE_BROWSER_EVALUATION_METADATA_PROBE_TITLE,
} from './scripts/agent-run-live-admission';

const port = 4197;
const isPlaywrightSubprocess = typeof process.send === 'function';
const admittedTitle = isPlaywrightSubprocess
  ? null
  : consumeLiveBrowserEvaluationAdmissionTitle(3);
const isMetadataProbe =
  admittedTitle === LIVE_BROWSER_EVALUATION_METADATA_PROBE_TITLE;
const noLiveBrowserEvaluation = /(?!)/u;

if (admittedTitle === null && !isPlaywrightSubprocess) {
  process.stderr.write(
    'Live browser evaluation was not admitted; use scripts/agent-run-live-browser-eval.ts.\n',
  );
}

function exactTitlePattern(title: string): RegExp {
  return new RegExp(`${title.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}$`, 'u');
}

/** A deliberately isolated, opt-in configuration for billed browser evaluation. */
export default defineConfig({
  expect: { timeout: 20_000 },
  fullyParallel: false,
  grep:
    admittedTitle === null
      ? noLiveBrowserEvaluation
      : exactTitlePattern(admittedTitle),
  metadata:
    admittedTitle === null
      ? {}
      : {
          liveBrowserEvaluationAdmission: {
            title: admittedTitle,
            version: LIVE_BROWSER_EVALUATION_ADMISSION_VERSION,
          },
        },
  outputDir: '.artifacts/test-results/agent-run-live',
  preserveOutput: 'never',
  reporter: 'list',
  retries: 0,
  testDir: './tests/e2e',
  testMatch:
    admittedTitle === null
      ? noLiveBrowserEvaluation
      : /agent-run\.live-gemini\.spec\.ts/,
  timeout: 180_000,
  use: {
    baseURL: `http://127.0.0.1:${port.toString()}`,
    browserName: 'chromium',
    launchOptions: { args: ['--enable-webgl', '--ignore-gpu-blocklist'] },
    screenshot: 'off',
    serviceWorkers: 'block',
    trace: 'off',
    video: 'off',
    viewport: { height: 900, width: 1440 },
  },
  webServer:
    admittedTitle === null || isMetadataProbe
      ? undefined
      : {
          command: `npm run automation:agent-companion -- --port ${port.toString()} --strictPort`,
          reuseExistingServer: false,
          timeout: 120_000,
          url: `http://127.0.0.1:${port.toString()}`,
        },
  workers: 1,
  maxFailures: 1,
});
