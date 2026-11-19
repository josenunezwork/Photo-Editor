import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  CI_FCP_THRESHOLD_MS,
  CI_HUB_INTERACTIVE_THRESHOLD_MS,
  LOCAL_FCP_THRESHOLD_MS,
  LOCAL_HUB_INTERACTIVE_THRESHOLD_MS,
  STARTUP_TIMING_PROFILE,
  STARTUP_TIMING_RUNS,
  evaluateStartupTiming,
  parseStartupTimingArgs,
  summarizeTimingSamples,
  thresholdsForEnvironment,
} from './check-startup-timing';

describe('check-startup-timing', () => {
  it('pins the ADR 0162 5-run Profile (b) configuration and local vs CI-estimate thresholds', () => {
    expect(STARTUP_TIMING_RUNS).toBe(5);
    expect(STARTUP_TIMING_PROFILE.cpuRate).toBe(4);
    expect(STARTUP_TIMING_PROFILE.network.latency).toBe(40);
    expect(STARTUP_TIMING_PROFILE.network.downloadThroughput).toBe(2_500_000);
    expect(LOCAL_HUB_INTERACTIVE_THRESHOLD_MS).toBe(950);
    expect(CI_HUB_INTERACTIVE_THRESHOLD_MS).toBe(1400);
    expect(LOCAL_FCP_THRESHOLD_MS).toBe(850);
    expect(CI_FCP_THRESHOLD_MS).toBe(1150);
  });

  it('selects CI estimate thresholds in CI and local measured thresholds locally', () => {
    expect(thresholdsForEnvironment({ CI: 'true' })).toEqual({
      label: 'ci-estimate',
      hubInteractiveMaxMs: 1400,
      fcpMaxMs: 1150,
    });
    expect(thresholdsForEnvironment({})).toEqual({
      label: 'local-measured',
      hubInteractiveMaxMs: 950,
      fcpMaxMs: 850,
    });
    expect(thresholdsForEnvironment({ CI: 'true' }, 'local').label).toBe('local-measured');
    expect(thresholdsForEnvironment({}, 'ci').label).toBe('ci-estimate');
  });

  it('computes exact median, min, max, and IQR and passes/fails against thresholds', () => {
    const stats = summarizeTimingSamples([810, 740, 770, 760, 790]);
    expect(stats).toEqual({
      median: 770,
      min: 740,
      max: 810,
      iqr: 30,
      samples: [740, 760, 770, 790, 810],
    });

    const passing = evaluateStartupTiming(
      [
        { runIndex: 1, fcpMs: 670, hubInteractiveMs: 760 },
        { runIndex: 2, fcpMs: 680, hubInteractiveMs: 770 },
        { runIndex: 3, fcpMs: 675, hubInteractiveMs: 765 },
        { runIndex: 4, fcpMs: 690, hubInteractiveMs: 780 },
        { runIndex: 5, fcpMs: 660, hubInteractiveMs: 755 },
      ],
      thresholdsForEnvironment({}),
    );
    expect(passing.passed).toBe(true);
    expect(passing.errors).toEqual([]);

    const failing = evaluateStartupTiming(
      [
        { runIndex: 1, fcpMs: 900, hubInteractiveMs: 1020 },
        { runIndex: 2, fcpMs: 890, hubInteractiveMs: 990 },
        { runIndex: 3, fcpMs: 870, hubInteractiveMs: 980 },
      ],
      thresholdsForEnvironment({}),
    );
    expect(failing.passed).toBe(false);
    expect(failing.errors).toHaveLength(2);
    expect(failing.errors[0]).toContain('usable Hub');
    expect(failing.errors[1]).toContain('FCP');
  });

  it('parses CLI flags and rejects invalid values', () => {
    expect(parseStartupTimingArgs(['dist', '--ci', '--runs', '7', '--port', '5395'])).toEqual({
      distDir: 'dist',
      modeOverride: 'ci',
      runs: 7,
      port: 5395,
    });
    expect(() => parseStartupTimingArgs(['--unknown'])).toThrow('Unknown CLI flag');
    expect(() => parseStartupTimingArgs(['--runs', '0'])).toThrow('--runs');
    expect(() => parseStartupTimingArgs(['--port', '80'])).toThrow('--port');
  });

  it('is wired into nightly.yml only and never into the ordinary landing gate or per-push ci.yml', () => {
    const root = resolve(import.meta.dirname, '..');
    const nightly = readFileSync(resolve(root, '.github/workflows/nightly.yml'), 'utf8');
    const ci = readFileSync(resolve(root, '.github/workflows/ci.yml'), 'utf8');
    const gate = readFileSync(resolve(root, 'scripts/gate.mjs'), 'utf8');

    expect(nightly).toContain('run: npx vite-node scripts/check-startup-timing.ts');
    expect(ci).not.toContain('check-startup-timing');
    expect(gate).not.toContain('scripts/check-startup-timing.ts');
  });
});
