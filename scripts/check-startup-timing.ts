import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { chromium } from '@playwright/test';
import { headlessLaunchOptions } from './headlessBrowser/launchOptions.mjs';

/** Number of cold browser loads per timing run (ADR 0162). */
export const STARTUP_TIMING_RUNS = 5;

/** Default private loopback port for `vite preview` during timing checks. */
export const STARTUP_TIMING_DEFAULT_PORT = 5394;

/**
 * Mid-range laptop Profile (b) from ADR 0162 (`4x CPU`, `20 Mbps` down /
 * `5 Mbps` up / `40 ms` RTT, `1440x900` viewport).
 */
export const STARTUP_TIMING_PROFILE = {
  viewport: { width: 1440, height: 900 },
  cpuRate: 4,
  network: {
    offline: false,
    latency: 40,
    downloadThroughput: (20 * 1_000_000) / 8,
    uploadThroughput: (5 * 1_000_000) / 8,
  },
} as const;

/**
 * Local Apple Silicon perceptual threshold (measured basis, ADR 0162).
 * Measured 7-run median on standalone build: 765.3 ms usable Hub, 672.0 ms FCP.
 */
export const LOCAL_HUB_INTERACTIVE_THRESHOLD_MS = 950;
export const LOCAL_FCP_THRESHOLD_MS = 850;

/**
 * ESTIMATE (ADR 0162): CI threshold for shared 2-vCPU `ubuntu-latest` runners
 * with SwiftShader software WebGL (~1.4x estimated CPU/paint multiplier plus
 * runner jitter margin over the measured 765.3 ms local 4x CPU median).
 * Tighten from logged nightly medians once CI baselines accumulate.
 */
export const CI_HUB_INTERACTIVE_THRESHOLD_MS = 1400;

/**
 * ESTIMATE (ADR 0162): CI FCP threshold matching `CI_HUB_INTERACTIVE_THRESHOLD_MS`
 * on 2-vCPU `ubuntu-latest` runners (local measured 4x CPU median: 672.0 ms).
 */
export const CI_FCP_THRESHOLD_MS = 1150;

export interface StartupTimingThresholds {
  readonly label: 'ci-estimate' | 'local-measured';
  readonly hubInteractiveMaxMs: number;
  readonly fcpMaxMs: number;
}

export interface StartupTimingSample {
  readonly runIndex: number;
  readonly fcpMs: number;
  readonly hubInteractiveMs: number;
}

export interface TimingStats {
  readonly median: number;
  readonly min: number;
  readonly max: number;
  readonly iqr: number;
  readonly samples: readonly number[];
}

export interface StartupTimingEvaluation {
  readonly passed: boolean;
  readonly hubInteractive: TimingStats;
  readonly fcp: TimingStats;
  readonly errors: readonly string[];
}

export function thresholdsForEnvironment(
  env: Readonly<Record<string, string | undefined>>,
  override?: 'ci' | 'local',
): StartupTimingThresholds {
  const useCi = override === 'ci'
    || (override !== 'local' && (env.CI === 'true' || env.CI === '1'));
  if (useCi) {
    return {
      label: 'ci-estimate',
      hubInteractiveMaxMs: CI_HUB_INTERACTIVE_THRESHOLD_MS,
      fcpMaxMs: CI_FCP_THRESHOLD_MS,
    };
  }
  return {
    label: 'local-measured',
    hubInteractiveMaxMs: LOCAL_HUB_INTERACTIVE_THRESHOLD_MS,
    fcpMaxMs: LOCAL_FCP_THRESHOLD_MS,
  };
}

export function summarizeTimingSamples(values: readonly number[]): TimingStats {
  if (values.length === 0) {
    throw new Error('Cannot summarize an empty startup-timing sample list.');
  }
  const sorted = [...values].sort((a, b) => a - b);
  const count = sorted.length;
  const median = count % 2 === 1
    ? sorted[(count - 1) / 2]!
    : (sorted[count / 2 - 1]! + sorted[count / 2]!) / 2;
  const q1 = sorted[Math.floor((count - 1) * 0.25)]!;
  const q3 = sorted[Math.ceil((count - 1) * 0.75)]!;
  return {
    median: Number(median.toFixed(2)),
    min: Number(sorted[0]!.toFixed(2)),
    max: Number(sorted[count - 1]!.toFixed(2)),
    iqr: Number((q3 - q1).toFixed(2)),
    samples: sorted.map((v) => Number(v.toFixed(2))),
  };
}

export function evaluateStartupTiming(
  samples: readonly StartupTimingSample[],
  thresholds: StartupTimingThresholds,
): StartupTimingEvaluation {
  if (samples.length === 0) {
    throw new Error('At least one startup-timing sample is required.');
  }
  const hubInteractive = summarizeTimingSamples(samples.map((s) => s.hubInteractiveMs));
  const fcp = summarizeTimingSamples(samples.map((s) => s.fcpMs));
  const errors: string[] = [];

  if (hubInteractive.median > thresholds.hubInteractiveMaxMs) {
    errors.push(
      `Median cold usable Hub time is ${hubInteractive.median.toFixed(1)} ms, over the ${thresholds.hubInteractiveMaxMs.toString()} ms threshold (${thresholds.label}).`,
    );
  }
  if (fcp.median > thresholds.fcpMaxMs) {
    errors.push(
      `Median cold FCP is ${fcp.median.toFixed(1)} ms, over the ${thresholds.fcpMaxMs.toString()} ms threshold (${thresholds.label}).`,
    );
  }

  return {
    passed: errors.length === 0,
    hubInteractive,
    fcp,
    errors,
  };
}

export interface StartupTimingCliOptions {
  readonly distDir: string;
  readonly port: number;
  readonly runs: number;
  readonly modeOverride: 'ci' | 'local' | undefined;
}

export function parseStartupTimingArgs(argv: readonly string[]): StartupTimingCliOptions {
  let distDir = 'dist';
  let port = STARTUP_TIMING_DEFAULT_PORT;
  let runs = STARTUP_TIMING_RUNS;
  let modeOverride: 'ci' | 'local' | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--ci') {
      modeOverride = 'ci';
    } else if (arg === '--local') {
      modeOverride = 'local';
    } else if (arg === '--port') {
      const value = Number(argv[i + 1]);
      if (!Number.isInteger(value) || value < 1024 || value > 65535) {
        throw new Error('--port must be an integer between 1024 and 65535.');
      }
      port = value;
      i += 1;
    } else if (arg === '--runs') {
      const value = Number(argv[i + 1]);
      if (!Number.isInteger(value) || value < 1 || value > 25) {
        throw new Error('--runs must be an integer between 1 and 25.');
      }
      runs = value;
      i += 1;
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown CLI flag: ${arg}`);
    } else {
      distDir = arg;
    }
  }

  return { distDir, port, runs, modeOverride };
}

async function waitForServer(url: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Server still booting; retry until deadline.
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 150));
  }
  throw new Error(`Preview server at ${url} did not respond within ${timeoutMs.toString()} ms.`);
}

async function stopServer(server: ChildProcess): Promise<void> {
  if (server.exitCode !== null || server.killed) return;
  server.kill('SIGTERM');
  await new Promise<void>((resolveExit) => {
    const timer = setTimeout(() => {
      if (server.exitCode === null) server.kill('SIGKILL');
      resolveExit();
    }, 3000);
    server.once('exit', () => {
      clearTimeout(timer);
      resolveExit();
    });
  });
}

async function run(): Promise<void> {
  const repoRoot = resolve(import.meta.dirname, '..');
  const options = parseStartupTimingArgs(process.argv.slice(2));
  const distAbs = resolve(repoRoot, options.distDir);
  if (!existsSync(resolve(distAbs, 'index.html'))) {
    console.error(`${options.distDir}/index.html not found — build the standalone artifact before timing cold startup.`);
    process.exitCode = 1;
    return;
  }

  const thresholds = thresholdsForEnvironment(process.env, options.modeOverride);
  const origin = `http://127.0.0.1:${options.port.toString()}`;
  const server = spawn(
    process.execPath,
    [
      resolve(repoRoot, 'node_modules/vite/bin/vite.js'),
      'preview',
      '--host',
      '127.0.0.1',
      '--port',
      options.port.toString(),
      '--strictPort',
      '--outDir',
      options.distDir,
    ],
    { cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'] },
  );

  try {
    await waitForServer(origin);
    const browser = await chromium.launch(headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }));

    try {
      const samples: StartupTimingSample[] = [];
      for (let runIndex = 0; runIndex < options.runs; runIndex += 1) {
        const context = await browser.newContext({ viewport: STARTUP_TIMING_PROFILE.viewport });
        try {
          const page = await context.newPage();
          await page.addInitScript(() => {
            const marks: { hubInteractiveFrame?: number } = {};
            (window as unknown as { __startupMarks?: typeof marks }).__startupMarks = marks;
            const check = (): void => {
              if (marks.hubInteractiveFrame !== undefined) return;
              const hub = document.getElementById('project-hub');
              const startButton = hub
                ? Array.from(hub.querySelectorAll('button')).find(
                    (button) =>
                      !button.disabled
                      && /Open the layered sample document|Choose Photo/i.test(
                        `${button.textContent ?? ''} ${button.getAttribute('aria-label') ?? ''}`,
                      ),
                  )
                : null;
              if (hub && startButton) {
                requestAnimationFrame(() => {
                  if (marks.hubInteractiveFrame === undefined) {
                    marks.hubInteractiveFrame = performance.now();
                  }
                });
              }
            };
            const observer = new MutationObserver(check);
            window.addEventListener('DOMContentLoaded', () => {
              check();
              observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
            });
            const poll = setInterval(() => {
              check();
              if (marks.hubInteractiveFrame !== undefined) clearInterval(poll);
            }, 10);
          });

          const cdp = await context.newCDPSession(page);
          await cdp.send('Network.enable');
          await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
          await cdp.send('Emulation.setCPUThrottlingRate', { rate: STARTUP_TIMING_PROFILE.cpuRate });
          await cdp.send('Network.emulateNetworkConditions', STARTUP_TIMING_PROFILE.network);

          await page.goto(origin, { waitUntil: 'load', timeout: 60_000 });
          await page.waitForFunction(
            () => (window as unknown as { __startupMarks?: { hubInteractiveFrame?: number } }).__startupMarks?.hubInteractiveFrame !== undefined,
            null,
            { timeout: 60_000 },
          );

          const measured = await page.evaluate(() => {
            const fcp = performance.getEntriesByType('paint').find((e) => e.name === 'first-contentful-paint')?.startTime ?? null;
            const hubInteractiveMs = (window as unknown as { __startupMarks?: { hubInteractiveFrame?: number } }).__startupMarks?.hubInteractiveFrame ?? null;
            return { fcpMs: fcp, hubInteractiveMs };
          });

          if (measured.fcpMs === null || measured.hubInteractiveMs === null) {
            throw new Error(`Run ${(runIndex + 1).toString()} missed paint or Hub interactive timing marks.`);
          }
          samples.push({
            runIndex: runIndex + 1,
            fcpMs: measured.fcpMs,
            hubInteractiveMs: measured.hubInteractiveMs,
          });
          console.log(
            `  [run ${(runIndex + 1).toString()}/${options.runs.toString()}] FCP=${measured.fcpMs.toFixed(1)} ms | usableHub=${measured.hubInteractiveMs.toFixed(1)} ms`,
          );
        } finally {
          await context.close();
        }
      }

      const evaluation = evaluateStartupTiming(samples, thresholds);
      console.log(
        `Cold startup timing (4x CPU, 20 Mbps / 40 ms RTT, ${options.runs.toString()} runs, threshold=${thresholds.label}):`,
      );
      console.log(
        `  Usable Hub: median ${evaluation.hubInteractive.median.toFixed(1)} ms (min ${evaluation.hubInteractive.min.toFixed(1)}, max ${evaluation.hubInteractive.max.toFixed(1)}, IQR ${evaluation.hubInteractive.iqr.toFixed(1)}; limit ${thresholds.hubInteractiveMaxMs.toString()} ms)`,
      );
      console.log(
        `  FCP:        median ${evaluation.fcp.median.toFixed(1)} ms (min ${evaluation.fcp.min.toFixed(1)}, max ${evaluation.fcp.max.toFixed(1)}, IQR ${evaluation.fcp.iqr.toFixed(1)}; limit ${thresholds.fcpMaxMs.toString()} ms)`,
      );

      if (!evaluation.passed) {
        console.error('\nStartup timing check FAILED:');
        for (const error of evaluation.errors) console.error(`- ${error}`);
        process.exitCode = 1;
      }
    } finally {
      await browser.close();
    }
  } finally {
    await stopServer(server);
  }
}

if (!process.env.VITEST) {
  run().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
