import { describe, expect, it } from 'vitest';

import { buildSpeedOptions } from '../../vite.config';
import {
  formatTrialTable,
  median,
  minifyFlagFor,
  outDirFor,
  parseTrialArgs,
  refuseHeldOutPath,
  summarize,
  TRIAL_BASELINE_VARIANT,
  VITE_BIN,
  type VariantRun,
} from './minifierTrial';

const boot = (gzipBytes: number) => ({ rawBytes: gzipBytes * 3, gzipBytes, perChunk: {} });
const run = (variant: VariantRun['variant'], n: number, buildSeconds: number, gzip: number | null): VariantRun => ({
  variant,
  run: n,
  buildSeconds,
  exitCode: 0,
  boot: gzip === null ? null : boot(gzip),
  budget: gzip === null ? null : { exitCode: 0, firstFailure: null },
});

describe('minifier trial: the release default stays terser', () => {
  it('buildSpeedOptions picks terser with passes 2 unless the fast build is on', () => {
    const release = buildSpeedOptions({});
    expect(release.minify).toBe('terser');
    expect(release.terserOptions?.compress).toEqual({ passes: 2 });
    expect(release.sourcemap).toBe('hidden');
    // Selecting a minifier happens only through `vite build --minify`, never through an env var the trial invents.
    expect(buildSpeedOptions({ GIMPSHOP_MINIFIER: 'esbuild' }).minify).toBe('terser');
    expect(buildSpeedOptions({ GIMPSHOP_FAST_BUILD: '1' }).minify).toBe(false);
  });

  it('the control variant adds no flag, so it is the unmodified release build', () => {
    expect(TRIAL_BASELINE_VARIANT).toBe('terser');
    expect(VITE_BIN).toBe('node_modules/vite/bin/vite.js');
    expect(minifyFlagFor('terser')).toEqual([]);
    expect(minifyFlagFor('esbuild')).toEqual(['--minify', 'esbuild']);
    expect(minifyFlagFor('none')).toEqual(['--minify', 'false']);
  });
});

describe('minifier trial: arguments, statistics, table', () => {
  it('parses and rejects arguments', () => {
    expect(parseTrialArgs([])).toEqual({ runs: 3, variants: ['terser', 'esbuild', 'none'], keep: false, oxc: false });
    expect(parseTrialArgs(['--runs', '1', '--variants', 'terser,none', '--keep', '--oxc'])).toEqual({ runs: 1, variants: ['terser', 'none'], keep: true, oxc: true });
    expect(() => parseTrialArgs(['--runs', '0'])).toThrow();
    expect(() => parseTrialArgs(['--variants', 'swc'])).toThrow();
    expect(() => parseTrialArgs(['--wat'])).toThrow();
  });

  it('keeps out dirs under the git-ignored .tmp and refuses held-out paths', () => {
    expect(outDirFor('esbuild', 2)).toBe('.tmp/minifier-trial/esbuild-2');
    expect(() => refuseHeldOutPath('tests/fixtures/photos/smb/a.jpg')).toThrow();
    expect(() => refuseHeldOutPath('x/heldout/y')).toThrow();
    expect(refuseHeldOutPath('.tmp/minifier-trial/terser-1')).toBe('.tmp/minifier-trial/terser-1');
  });

  it('takes medians and derives the minify stage from the no-minify build', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 10])).toBe(2.5);
    const results = [
      run('terser', 1, 100, 800_000), run('terser', 2, 90, 800_000), run('terser', 3, 96, 800_000),
      run('esbuild', 1, 62, 816_000), run('esbuild', 2, 60, 816_000), run('esbuild', 3, 61, 816_000),
      run('none', 1, 55, null), run('none', 2, 57, null), run('none', 3, 56, null),
    ];
    const summary = summarize(results);
    const byName = Object.fromEntries(summary.map((s) => [s.variant, s]));
    expect(byName.terser!.minifySeconds).toBe(40);
    expect(byName.esbuild!.minifySeconds).toBe(5);
    expect(byName.none!.minifySeconds).toBeNull();
    expect(byName.esbuild!.bootGzip).toBe(816_000);
    const table = formatTrialTable(summary, 950_000);
    expect(table).toContain('control');
    expect(table).toContain('+16.00 kB (2.00%)');
    expect(table).toContain('134.00 kB headroom');
  });

  it('leaves failed builds out of the medians', () => {
    const failed: VariantRun = { ...run('esbuild', 1, 9, null), exitCode: 1 };
    expect(summarize([run('terser', 1, 90, 800_000), failed]).map((s) => s.variant)).toEqual(['terser']);
  });
});
