import { describe, expect, it } from 'vitest';
import {
  attributeSamples, availableGbFromVmStat, classifyProcess, descendantsOf, median, parseFootprint, parseModelShareArgs,
  refuseHeldOutPath, sharedModelSavingMb, stopRule, type PsSample,
} from './measure';

const KB_PER_MB = 1e6 / 1024;

describe('modelShare bench arguments', () => {
  it('defaults to jobs 1 and 4, three runs of eight 4000x3000 scenes', () => {
    const args = parseModelShareArgs(['node', 'measure.ts']);
    expect(args).toMatchObject({ jobs: [1, 4], runs: 3, photos: 8, width: 4000, height: 3000, skipRun: false, child: null });
    expect(args.out).toMatch(/\.tmp\/w-memsharespike$/);
  });
  it('reads flags and refuses bad values', () => {
    expect(parseModelShareArgs(['--jobs', '2,8', '--runs', '1', '--skip-run', '--child', 'isnet'])).toMatchObject({ jobs: [2, 8], runs: 1, skipRun: true, child: 'isnet' });
    expect(() => parseModelShareArgs(['--jobs', '0'])).toThrow(/--jobs/);
    expect(() => parseModelShareArgs(['--runs', '1.5'])).toThrow(/--runs/);
    expect(() => parseModelShareArgs(['--child', 'other'])).toThrow(/--child/);
  });
  it('refuses held-out paths', () => {
    expect(() => refuseHeldOutPath('/x/holdout-fixtures/a')).toThrow(/held-out/);
    expect(() => refuseHeldOutPath('/x/HeldOut/a')).toThrow(/held-out/);
    expect(() => parseModelShareArgs(['--out', '.tmp/heldout'])).toThrow(/held-out/);
    expect(refuseHeldOutPath('/x/synthetic')).toBe('/x/synthetic');
  });
});

describe('modelShare attribution', () => {
  const listing = [
    '  100     1  700000 node vite-node.mjs scripts/method.ts run',
    '  101   100 2700000 node vite-node.mjs methodWorker.ts --method-worker',
    '  102   100 2500000 node vite-node.mjs methodWorker.ts --method-worker',
    '  103   101 4500000 /usr/bin/python3 -I sam31.py --checkpoint x.pt',
    '  104   100   30000 esbuild --service',
    '  200     1 9999999 unrelated',
  ].join('\n');
  it('keeps only the root and its descendants, classed by command line', () => {
    const rows = descendantsOf(listing, 100, 0);
    expect(rows.map(r => r.pid)).toEqual([100, 101, 102, 103, 104]);
    expect(rows.map(r => classifyProcess(r.pid, 100, r.command))).toEqual(['parent', 'worker', 'worker', 'sam', 'other']);
  });
  it('takes per-process peaks and per-snapshot sums on a fixed table', () => {
    const at = (t: number, pid: number, mb: number, command: string): PsSample => ({ t, pid, ppid: 100, rssKb: mb * KB_PER_MB, command });
    const samples = [
      at(0, 100, 600, 'method.ts'), at(0, 101, 2000, '--method-worker'), at(0, 102, 1000, '--method-worker'),
      at(1, 100, 700, 'method.ts'), at(1, 101, 2700, '--method-worker'), at(1, 102, 2500, '--method-worker'), at(1, 103, 4500, 'python --checkpoint'),
      at(2, 100, 650, 'method.ts'), at(2, 101, 1500, '--method-worker'), at(2, 104, 30, 'esbuild'),
    ];
    const a = attributeSamples(samples, 100);
    expect(a).toEqual({ parentPeakMb: 700, workerPeaksMb: [2700, 2500], samPeaksMb: [4500], otherPeakMb: 30, totalPeakMb: 10400, workersTotalPeakMb: 5200 });
  });
  it('derives the shared-model saving and applies the owner stop rule', () => {
    expect(sharedModelSavingMb(1460, 4)).toBe(4380);
    expect(sharedModelSavingMb(1460, 1)).toBe(0);
    expect(stopRule(0, 2737).build).toBe(false);
    expect(stopRule(40, 300).reason).toMatch(/under 50 MB/);
    expect(stopRule(200, 2737)).toEqual({ build: false, reason: 'saves 200 MB, under 10% of the 2737 MB worker peak' });
    expect(stopRule(4380, 2737).build).toBe(true);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
  });
  it('parses vm_stat and footprint output', () => {
    expect(availableGbFromVmStat('Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:  1000000.\nPages inactive:  500000.\nPages speculative:  0.\n')).toBe(24.6);
    expect(parseFootprint('Auxiliary data:\n    phys_footprint: 2700000000\n    phys_footprint_peak: 2800000000\n')).toEqual({ footprintMb: 2700, peakMb: 2800 });
  });
});
