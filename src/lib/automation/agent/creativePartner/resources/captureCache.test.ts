import { describe, expect, it } from 'vitest';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createCreativePartnerProofBufferPoolV1 } from './proofBufferPool';
import { createCreativePartnerCaptureCacheV1, type CreativePartnerCaptureKeyV1 } from './captureCache';
function key(): CreativePartnerCaptureKeyV1 { return { source: creativeAssignmentSourceFixtureV1(), graphDigest: 'b'.repeat(64), maskDigest: null, resourceEpoch: 1, storage: 'rgba8', tile: { index: 0, x: 0, y: 0, width: 9, height: 5, glY: 0 } }; }
describe('private reference capture cache', () => {
  it('copies on admission and into caller storage without returning private aliases', () => {
    const pool = createCreativePartnerProofBufferPoolV1(1000)!; const cache = createCreativePartnerCaptureCacheV1({ pool, isCurrent: () => true })!;
    const source = new Uint8Array(180).fill(17), target = new Uint8Array(180);
    expect(cache.put(key(), source)).toBe(true); source.fill(99);
    expect(cache.readInto(key(), target)).toBe(true); expect(target[0]).toBe(17); target.fill(3);
    expect(cache.readInto(key(), target)).toBe(true); expect(target[0]).toBe(17);
    expect(cache.readInto({ ...key(), resourceEpoch: 2 }, target)).toBe(false);
    cache.dispose(); expect(pool.snapshot().reservedBytes).toBe(0);
  });
  it('charges LRU entries to the shared pool and evicts before exceeding its own cap', () => {
    const pool = createCreativePartnerProofBufferPoolV1(360)!; const cache = createCreativePartnerCaptureCacheV1({ pool, isCurrent: () => true, limitBytes: 180 })!;
    expect(cache.put(key(), new Uint8Array(180))).toBe(true);
    expect(cache.put({ ...key(), graphDigest: 'c'.repeat(64) }, new Uint8Array(180))).toBe(true);
    expect(cache.readInto(key(), new Uint8Array(180))).toBe(false); expect(pool.snapshot().reservedBytes).toBe(180);
    const outside = pool.reserve(180)!; expect(cache.put({ ...key(), graphDigest: 'd'.repeat(64) }, new Uint8Array(180))).toBe(true);
    expect(pool.snapshot().peakReservedBytes).toBe(360); pool.release(outside); cache.clear(); expect(pool.snapshot().leases).toBe(0);
  });
  it('invalidates a stale entry and erases a destination when currentness changes during copying', () => {
    const pool = createCreativePartnerProofBufferPoolV1(1000)!; let calls = 0, invalidateAt = Infinity;
    const cache = createCreativePartnerCaptureCacheV1({ pool, isCurrent: () => ++calls < invalidateAt })!;
    cache.put(key(), new Uint8Array(180).fill(77)); invalidateAt = calls + 2;
    const target = new Uint8Array(180); expect(cache.readInto(key(), target)).toBe(false); expect(target.every(value => value === 0)).toBe(true);
    expect(cache.snapshot().entries).toBe(0); expect(pool.snapshot().reservedBytes).toBe(0);
  });
  it('bounds key and entry metadata even for one-pixel captures', () => {
    const pool = createCreativePartnerProofBufferPoolV1(10000)!;
    const cache = createCreativePartnerCaptureCacheV1({ pool, isCurrent: () => true })!;
    const tiny = { ...key(), source: { ...key().source, width: 1, height: 1 }, tile: { ...key().tile, width: 1, height: 1 } };
    for (let i = 0; i < 200; i += 1) expect(cache.put({ ...tiny, resourceEpoch: i }, new Uint8Array(4))).toBe(true);
    expect(cache.snapshot().entries).toBe(128); expect(pool.snapshot().reservedBytes).toBe(512); cache.dispose();
  });
  it('retains the original reservation owner when caller configuration is mutated', () => {
    const pool = createCreativePartnerProofBufferPoolV1(1000)!;
    const input = { pool, isCurrent: () => true };
    const cache = createCreativePartnerCaptureCacheV1(input)!;
    cache.put(key(), new Uint8Array(180)); input.pool = createCreativePartnerProofBufferPoolV1(1000)!;
    cache.dispose(); expect(pool.snapshot().reservedBytes).toBe(0); expect(input.pool.snapshot().reservedBytes).toBe(0);
  });
  it('refuses changed dimensions, carrier type and released resource leases', () => {
    const pool = createCreativePartnerProofBufferPoolV1(1000)!; const cache = createCreativePartnerCaptureCacheV1({ pool, isCurrent: () => true })!;
    expect(cache.put({ ...key(), tile: { ...key().tile, glY: 1 } }, new Uint8Array(180))).toBe(false);
    expect(cache.put(key(), new Float32Array(45))).toBe(false);
    cache.put(key(), new Uint8Array(180)); pool.dispose(); expect(cache.readInto(key(), new Uint8Array(180))).toBe(false);
  });
});
