import { describe, expect, it } from 'vitest';
import { createCreativePartnerProofBufferPoolV1, inspectCreativePartnerNativePixelsV1 } from './proofBufferPool';

describe('shared proof byte reservations', () => {
  it('requires exact lease identity and enforces the shared peak', () => {
    const pool = createCreativePartnerProofBufferPoolV1(100)!; const lease = pool.reserve(60)!;
    expect(pool.reserve(41)).toBeNull(); expect(pool.release({ ...lease })).toBe(false);
    const other = pool.reserve(40)!; expect(pool.snapshot().peakReservedBytes).toBe(100);
    expect(pool.release(lease)).toBe(true); expect(pool.release(lease)).toBe(false);
    pool.dispose(); expect(pool.isCurrent(other)).toBe(false); expect(pool.snapshot().reservedBytes).toBe(0); expect(pool.reserve(1)).toBeNull();
  });
  it('caps metadata for tiny reservations independently of byte headroom', () => {
    const pool = createCreativePartnerProofBufferPoolV1(1000)!;
    for (let i = 0; i < 256; i += 1) expect(pool.reserve(1)).not.toBeNull();
    expect(pool.reserve(1)).toBeNull(); expect(pool.snapshot().reservedBytes).toBe(256);
  });
  it('rejects malformed sizes and raised working ceilings', () => {
    for (const limit of [0, -1, 1.5, Infinity, 128 * 1024 * 1024 + 1]) expect(createCreativePartnerProofBufferPoolV1(limit)).toBeNull();
    expect(createCreativePartnerProofBufferPoolV1(20)!.reserve(NaN)).toBeNull();
  });
  it('reads actual typed array storage despite forged own metadata', () => {
    const pixels = new Float32Array(4); Object.defineProperty(pixels, 'byteLength', { value: 1 }); Object.defineProperty(pixels, 'buffer', { value: new ArrayBuffer(1) });
    expect(inspectCreativePartnerNativePixelsV1(pixels, 'rgba16f-float32')?.byteLength).toBe(16);
    expect(inspectCreativePartnerNativePixelsV1(pixels, 'rgba8')).toBeNull();
  });
  it('rejects shared, proxied, detached and subclass carriers', () => {
    class Bytes extends Uint8Array {}
    const detached = new Uint8Array(4); structuredClone(detached.buffer, { transfer: [detached.buffer] });
    for (const value of [new Uint8Array(new SharedArrayBuffer(4)), new Proxy(new Uint8Array(4), {}), detached, new Bytes(4), new Uint8ClampedArray(4)]) expect(inspectCreativePartnerNativePixelsV1(value, 'rgba8')).toBeNull();
  });
});
