import { expect, it } from 'vitest';
import { computeProjectBatchPoolLimits, projectBatchWorkerPeakBytes, runOrderedProjectMethodWindow, typicalProjectBatchPixels } from './projectMethodBatchPool';

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;
const PIXELS = [1_000_000, 2_680_000, 4_000_000, 12_000_000, 50_000_000] as const;
const sized = (env: { deviceMemoryGiB: number | null; jsHeapLimitBytes: number | null }, maxTargetPixels: number) =>
  computeProjectBatchPoolLimits({ hardwareConcurrency: 18, targetCount: 42, maxTargetPixels, ...env });

// Copied from main at c6bdc92a9a before the measured ceiling: [applyWorkers, keepWorkers] per PIXELS entry.
const MAIN = {
  dev8: { budget: 768 * MIB, inFlight: 384 * MIB, rows: [[6, 4], [3, 3], [2, 2], [1, 1], [1, 1]] },
  dev4: { budget: 768 * MIB, inFlight: 384 * MIB, rows: [[6, 4], [3, 3], [2, 2], [1, 1], [1, 1]] },
  dev2: { budget: 512 * MIB, inFlight: 256 * MIB, rows: [[4, 4], [2, 2], [1, 1], [1, 1], [1, 1]] },
  unknown: { budget: 768 * MIB, inFlight: 384 * MIB, rows: [[6, 4], [3, 3], [2, 2], [1, 1], [1, 1]] },
  heap4g: { budget: 768 * MIB, inFlight: 384 * MIB, rows: [[6, 4], [3, 3], [2, 2], [1, 1], [1, 1]] },
  heap1g: { budget: 0.45 * GIB, inFlight: Math.floor(0.45 * GIB * 0.5), rows: [[3, 3], [2, 2], [1, 1], [1, 1], [1, 1]] },
} as const;
const ENVS = {
  dev8: { deviceMemoryGiB: 8, jsHeapLimitBytes: null }, dev4: { deviceMemoryGiB: 4, jsHeapLimitBytes: null },
  dev2: { deviceMemoryGiB: 2, jsHeapLimitBytes: null }, unknown: { deviceMemoryGiB: null, jsHeapLimitBytes: null },
  heap4g: { deviceMemoryGiB: null, jsHeapLimitBytes: 4 * GIB }, heap1g: { deviceMemoryGiB: null, jsHeapLimitBytes: 1 * GIB },
} as const;

it('gives an 8 GiB desktop floor(1.5 GiB / its worker peak) workers for a 4 MP Look and never fewer than main', () => {
  const fourMp = sized(ENVS.dev8, 4_000_000);
  expect(fourMp.perWorkerPeakBytes).toBe(64 * MIB + 256_000_000); // about 308 MiB
  expect(fourMp.poolBudgetBytes).toBe(1536 * MIB);
  expect(fourMp.applyWorkers).toBe(Math.floor(1536 * MIB / fourMp.perWorkerPeakBytes));
  expect(fourMp.applyWorkers).toBe(4); // main gave 2. The pool-versus-serial parity test runs four workers.
  expect(fourMp.keepWorkers).toBe(4);
  PIXELS.forEach((pixels, row) => {
    const limits = sized(ENVS.dev8, pixels);
    expect(limits.applyWorkers).toBeGreaterThanOrEqual(MAIN.dev8.rows[row]![0]);
    expect(limits.keepWorkers).toBe(Math.min(4, limits.applyWorkers));
    expect(limits.maxInFlightCandidateBytes).toBe(MAIN.dev8.inFlight);
  });
  expect(sized(ENVS.dev8, 12_000_000).applyWorkers).toBe(1);
  // Still the quarter rule: a (non-Chrome) report above 8 GiB cannot lift the pool past the measured ceiling.
  expect(sized({ deviceMemoryGiB: 64, jsHeapLimitBytes: null }, 4_000_000).poolBudgetBytes).toBe(1536 * MIB);
});

it('keeps main exactly under 8 GiB, with unknown device memory and on the heap-limit path', () => {
  for (const name of ['dev4', 'dev2', 'unknown', 'heap4g', 'heap1g'] as const) {
    PIXELS.forEach((pixels, row) => {
      const limits = sized(ENVS[name], pixels);
      const [applyWorkers, keepWorkers] = MAIN[name].rows[row]!;
      expect({ name, pixels, applyWorkers: limits.applyWorkers, keepWorkers: limits.keepWorkers,
        poolBudgetBytes: limits.poolBudgetBytes, maxInFlightCandidateBytes: limits.maxInFlightCandidateBytes })
        .toEqual({ name, pixels, applyWorkers, keepWorkers, poolBudgetBytes: MAIN[name].budget, maxInFlightCandidateBytes: MAIN[name].inFlight });
    });
  }
});

it('still runs a camera file alone among shop photos at the raised 8 GiB budget', async () => {
  const pixelsOf = (ordinal: number) => ordinal === 3 ? 24_000_000 : ordinal === 6 ? 50_000_000 : 1_000_000;
  const all = Array.from({ length: 10 }, (_, ordinal) => pixelsOf(ordinal));
  const limits = sized(ENVS.dev8, typicalProjectBatchPixels(all));
  expect(limits.applyWorkers).toBe(12); // memory cap; the CPU cap at 18 cores is 16 (was 9)
  const active = new Set<number>();
  const beside = new Map<number, number>();
  let widest = 0;
  const committed: number[] = [];
  await runOrderedProjectMethodWindow({
    from: 0, end: all.length, workers: limits.applyWorkers, byteLimit: limits.maxInFlightCandidateBytes,
    estimateBytes: ordinal => 14 * all[ordinal]!, runningByteLimit: limits.poolBudgetBytes,
    estimateRunningBytes: ordinal => projectBatchWorkerPeakBytes(all[ordinal]!),
    async prepare(ordinal) {
      active.add(ordinal);
      widest = Math.max(widest, active.size);
      for (const camera of [3, 6]) if (active.has(camera)) beside.set(camera, Math.max(beside.get(camera) ?? 0, active.size - 1));
      await new Promise(resolve => setTimeout(resolve, 2));
      active.delete(ordinal);
      return ordinal;
    },
    commit(ordinal) { committed.push(ordinal); return true; },
  });
  expect(widest).toBeGreaterThan(2);
  expect(beside.get(3)).toBe(0);
  expect(beside.get(6)).toBe(0);
  expect(committed).toEqual(all.map((_, ordinal) => ordinal));
});

it('scales the CPU cap with cores (cores - 2, ceiling 16) without raising any memory ceiling', () => {
  const at = (hardwareConcurrency: number, env: { deviceMemoryGiB: number | null; jsHeapLimitBytes: number | null }) =>
    computeProjectBatchPoolLimits({ hardwareConcurrency, targetCount: 100, maxTargetPixels: 1_000_000, ...env });
  // Plenty of memory so the CPU cap decides. Before: 2, 4, 8, 9.
  expect([4, 8, 16, 30].map(c => at(c, ENVS.dev8).applyWorkers)).toEqual([2, 6, 12, 12]); // memory cap 12 at 1 MP on 8 GiB; the CPU cap alone is 2, 6, 14, 16
  expect(at(30, ENVS.dev8).poolBudgetBytes).toBe(1536 * MIB);
  // Low memory: the memory cap still decides, whatever the core count.
  expect(at(30, ENVS.dev2).applyWorkers).toBe(at(8, ENVS.dev2).applyWorkers);
  expect(at(30, ENVS.dev2).poolBudgetBytes).toBe(MAIN.dev2.budget);
  expect(at(30, ENVS.dev8).keepWorkers).toBe(4);
});
