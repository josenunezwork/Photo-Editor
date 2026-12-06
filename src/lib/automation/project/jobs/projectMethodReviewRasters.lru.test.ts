import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectMethodCandidateRecord } from './projectMethodTypes';
import type { AutomationJobPlan } from './types';
import { ProjectMethodReviewRasters } from './projectMethodReviewRasters';

// Synthetic sizes: every photo reserves 14 bytes while it prepares and holds `held(ordinal)` once ready.
const LIMIT = 110;
const RESERVED = 14;
const PHOTOS = 40;

vi.mock('./projectMethodBatchPool', () => ({
  browserProjectBatchPoolLimits: () => ({ keepWorkers: 2, maxInFlightCandidateBytes: LIMIT }),
  ProjectMethodBatchPool: class { readonly width = 2; materialize = vi.fn(); dispose() {} },
}));
vi.mock('./projectMethodCandidate', () => ({
  validateMethodCandidate: async () => true,
  methodCandidateByteLength: (record: { held: number }) => record.held,
}));
vi.mock('./projectMethodTypes', () => ({
  projectMethodSource: (target: { width: number; height: number }) => target,
}));

const plan = { projectMethod: { targets: Array.from({ length: PHOTOS }, () => ({ width: 1, height: 1 })) } } as unknown as AutomationJobPlan;
const draft = (ordinal: number, held = 10) => ({ jobId: 'job', ordinal, payloadDigest: `d${ordinal}`, held,
  candidate: {}, nativePixels: {} }) as unknown as ProjectMethodCandidateRecord;

const caches: ProjectMethodReviewRasters[] = [];
function setup(held: (ordinal: number) => number = () => 10) {
  const read = vi.fn(async (_job: string, ordinal: number) => draft(ordinal, held(ordinal)));
  const rasters = new ProjectMethodReviewRasters(plan, 'job', { readMethodCandidate: read }, 0);
  caches.push(rasters);
  return { rasters, read };
}
afterEach(() => { for (const value of caches.splice(0)) value.dispose(); });

const flush = async (rounds = 40) => { for (let i = 0; i < rounds; i++) await new Promise(resolve => setTimeout(resolve, 0)); };
const entries = (rasters: ProjectMethodReviewRasters) => Reflect.get(rasters, 'entries') as Map<number, { done: boolean; bytes: number }>;
const bytes = (rasters: ProjectMethodReviewRasters) => Reflect.get(rasters, 'bytes') as number;
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
const readsOf = (read: ReturnType<typeof setup>['read'], ordinal: number) => read.mock.calls.filter(([, value]) => value === ordinal).length;

async function filled() {
  const value = setup();
  value.rasters.updateReview(range(0, PHOTOS), false);
  await flush();
  expect([...entries(value.rasters).keys()]).toEqual(range(0, 10));
  expect(bytes(value.rasters)).toBe(100);
  return value;
}

describe('ReviewRasters least-recently-used eviction', () => {
  it('evicts the least recently used background entry so a new photo can be inspected', async () => {
    const { rasters } = await filled();
    expect((await rasters.inspect(0))?.ordinal).toBe(0);
    const inspection = await rasters.inspect(30);
    expect(inspection?.ordinal).toBe(30);
    expect(inspection?.payloadDigest).toBe('d30');
    const held = [...entries(rasters).keys()];
    expect(held).toContain(0);
    expect(held).not.toContain(1);
    expect(held).toContain(30);
    rasters.assertLedger();
    expect(bytes(rasters)).toBeLessThanOrEqual(LIMIT);
  });

  it('never evicts Keep-selected entries; inspection settles unavailable as before', async () => {
    const { rasters } = setup();
    rasters.beginKeep(range(0, 10));
    await flush();
    expect(bytes(rasters)).toBe(100);
    expect(await rasters.inspect(30)).toBeUndefined();
    expect([...entries(rasters).keys()]).toEqual(range(0, 10));
    for (const ordinal of range(0, 10)) expect((await rasters.take(plan, draft(ordinal)))?.kind).toBe('full');
    rasters.assertLedger();
  });

  it('reads the candidate once per inspection', async () => {
    const { rasters, read } = setup();
    expect((await rasters.inspect(5))?.ordinal).toBe(5);
    expect(read).toHaveBeenCalledTimes(1);
    expect((await rasters.inspect(5))?.ordinal).toBe(5);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('prefetches neighbours without a second preparation and protects them for one round', async () => {
    const { rasters, read } = setup();
    expect((await rasters.inspect(5))?.ordinal).toBe(5);
    rasters.prefetch([4, 6, 7]);
    await flush();
    expect([...entries(rasters).keys()].sort()).toEqual([4, 5, 6]);
    const prepared = entries(rasters).get(6);
    expect(readsOf(read, 6)).toBe(1);
    expect((await rasters.inspect(6))?.ordinal).toBe(6);
    expect(entries(rasters).get(6)).toBe(prepared);
    expect(readsOf(read, 6)).toBe(2);
  });

  it('keeps the first prefetched photo while the second one evicts', async () => {
    const { rasters } = await filled();
    rasters.prefetch([20, 21]);
    await flush();
    const held = [...entries(rasters).keys()];
    expect(held).toEqual(expect.arrayContaining([20, 21]));
    expect(held).not.toContain(0);
    expect(held).not.toContain(1);
    rasters.assertLedger();
  });

  it('does nothing during Keep or after close', async () => {
    const { rasters, read } = setup();
    rasters.beginKeep([0]);
    rasters.prefetch([1, 2]);
    await flush();
    expect([...entries(rasters).keys()]).toEqual([0]);
    expect(readsOf(read, 1) + readsOf(read, 2)).toBe(0);
    const other = setup();
    other.rasters.dispose();
    other.rasters.prefetch([1, 2]);
    await flush();
    expect(other.read).not.toHaveBeenCalled();
  });

  it('keeps the byte ledger exact through random inspect, prefetch and select operations', async () => {
    const { rasters } = setup(ordinal => (ordinal * 7) % (RESERVED + 1));
    let seed = 17;
    const random = (n: number) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };
    const inspections: Promise<unknown>[] = [];
    for (let step = 0; step < 200; step++) {
      const kind = random(3);
      if (kind === 0) inspections.push(rasters.inspect(random(PHOTOS)));
      else if (kind === 1) rasters.prefetch([random(PHOTOS), random(PHOTOS)]);
      else rasters.updateReview(range(0, PHOTOS).filter(() => random(3) > 0), random(2) === 0);
      await flush(random(4));
      rasters.assertLedger();
      expect(bytes(rasters)).toBeLessThanOrEqual(LIMIT + RESERVED);
    }
    await flush();
    await Promise.all(inspections);
    rasters.assertLedger();
  });
});
