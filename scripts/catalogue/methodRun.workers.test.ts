import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { releaseWorkers } from './release';
import { methodRunSamWorkers, SAM_METHOD_MAX_WORKERS } from './samWorkerPlan';

const GIB = 1024 ** 3;
const MP = 1_000_000;

describe('plain method run: automatic worker count with SAM 3.1 on', () => {
  it('starts 8 workers on 2 children on a 64 GiB, 18-core machine', () => {
    expect(methodRunSamWorkers({ available: 64 * GIB, cores: 18, largestSourcePixels: MP })).toEqual({ workers: 8, children: 2, perChild: 4 });
    expect(SAM_METHOD_MAX_WORKERS).toBe(8);
  });

  it('fits 4 at 24 GiB and 1 at 9 GiB', () => {
    expect(methodRunSamWorkers({ available: 24 * GIB, cores: 18, largestSourcePixels: MP })).toMatchObject({ workers: 4, children: 1 });
    expect(methodRunSamWorkers({ available: 9 * GIB, cores: 18, largestSourcePixels: MP })).toMatchObject({ workers: 1, children: 1 });
  });

  it('lets the cores bind', () => {
    expect(methodRunSamWorkers({ available: 64 * GIB, cores: 2, largestSourcePixels: MP })).toMatchObject({ workers: 2, children: 1 });
  });

  it('gives larger sources fewer workers', () => {
    // 28 GiB: two children of four 2 GiB workers fit (27 / 13.25), but not of four 2.2 GiB 12 MP workers (27 / 14.1).
    expect(methodRunSamWorkers({ available: 28 * GIB, cores: 18, largestSourcePixels: MP }).workers).toBe(8);
    expect(methodRunSamWorkers({ available: 28 * GIB, cores: 18, largestSourcePixels: 12 * MP }).workers).toBe(4);
    // An unread size takes the largest (5 GiB) estimate: one worker beside the child at 16 GiB, against four at 1 MP.
    expect(methodRunSamWorkers({ available: 16 * GIB, cores: 18, largestSourcePixels: MP }).workers).toBe(4);
    expect(methodRunSamWorkers({ available: 16 * GIB, cores: 18 }).workers).toBe(1);
  });

  it('agrees with the release for the same machine and photos', async () => {
    for (const available of [9, 12, 16, 24, 28, 32, 48, 64, 128].map(gib => gib * GIB)) {
      for (const cores of [2, 6, 18]) {
        for (const pixels of [MP, 4 * MP, 12 * MP, 24 * MP, 50 * MP, undefined]) {
          const release = await releaseWorkers({}, { available, cores, largestSourcePixels: async () => pixels });
          expect({ available, cores, pixels, workers: methodRunSamWorkers({ available, cores, largestSourcePixels: pixels }).workers })
            .toEqual({ available, cores, pixels, workers: release.jobs });
        }
      }
    }
  });

  it('is what runMethodFiles uses when no --jobs is given', async () => {
    const source = await readFile(new URL('./methodRun.ts', import.meta.url), 'utf8');
    expect(source).toContain('methodRunSamWorkers({ available: process.availableMemory?.() ?? freemem(), cores: availableParallelism(), largestSourcePixels: await largestSourcePixels(input, witnesses) }).workers');
    expect(source).not.toContain('SHARED_SAM_RESERVE_BYTES');
  });
});
