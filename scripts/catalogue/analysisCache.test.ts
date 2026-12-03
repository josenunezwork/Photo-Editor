import { describe, expect, it } from 'vitest';
import {
  createAnalysisCache,
  packCachedAnalysis,
  resolveAnalysisCacheMaxBytes,
  unpackCachedAnalysis,
  type CachedRenderAnalysis,
} from './analysisCache';

const empty: CachedRenderAnalysis = {
  width: 1000,
  height: 1000,
  colorProfile: {
    byteLength: 0, colorSpace: null, fingerprint: null, name: 'sRGB', pcs: null, source: 'declared-srgb', version: null,
  },
  cutoutMethod: 'none',
  seed: null,
  seedGrid: null,
  details: null,
  sweep: null,
  sourceEnvelope: null,
  segmentationStatus: 'uncertain',
  segmentationReason: 'fixture',
  sourceBorderContact: -0,
  subjectContrast: undefined,
};

const alpha: CachedRenderAnalysis = {
  ...empty, cutoutMethod: 'alpha-input', seed: Uint8Array.of(99, 0, 127, 255, 99).subarray(1, 4),
  seedGrid: { width: 3, height: 1 }, segmentationStatus: 'ok', segmentationReason: null,
};

function expectBytes(actual: unknown, expected: unknown) {
  if (ArrayBuffer.isView(expected)) {
    expect(ArrayBuffer.isView(actual)).toBe(true);
    const view = actual as ArrayBufferView;
    expect(view.constructor).toBe(expected.constructor);
    expect(view.byteLength).toBe(expected.byteLength);
    expect(Buffer.compare(
      Buffer.from(view.buffer, view.byteOffset, view.byteLength),
      Buffer.from(expected.buffer, expected.byteOffset, expected.byteLength),
    )).toBe(0);
  } else if (expected && typeof expected === 'object') {
    const value = actual as Record<string, unknown>;
    expect(Object.keys(value).sort()).toEqual(Object.keys(expected).sort());
    for (const [key, child] of Object.entries(expected)) expectBytes(value[key], child);
  } else {
    expect(actual).toBe(expected);
  }
}

describe('catalogue analysis cache', () => {
  it('hits all 97 rows on a forward second pass', async () => {
    const cache = createAnalysisCache(resolveAnalysisCacheMaxBytes());
    const rows = Array.from({ length: 97 }, (_, index) => ({ ...alpha, sourceBorderContact: index / 100 }));
    for (const [index, row] of rows.entries()) await cache.put(String(index), row);
    const results = [];
    for (const [index, row] of rows.entries()) {
      const result = await cache.take(String(index), row);
      results.push(result);
      if (!result) await cache.put(String(index), row, false);
    }
    expect(cache.stats().hits).toBe(97);
    expect(cache.stats()).toMatchObject({ misses: 0, entries: 0, compressedBytes: 0 });
    expect(results).toEqual(rows);
  });

  it('frees a duplicate key only after both expected renders', async () => {
    const cache = createAnalysisCache(resolveAnalysisCacheMaxBytes());
    await cache.put('dup', alpha);
    await cache.put('dup', alpha);
    expect(await cache.take('dup', alpha)).toEqual(alpha);
    expect(cache.stats().entries).toBe(1);
    const last = cache.take('dup', alpha);
    expect(await cache.take('dup', alpha)).toBeNull();
    expect(await last).toEqual(alpha);
    expect(cache.stats()).toMatchObject({ hits: 2, entries: 0, compressedBytes: 0 });
  });

  it('evicts by recency and refuses an oversized entry without evicting other keys', async () => {
    const charge = (await packCachedAnalysis(alpha)).compressedBytes;
    const cache = createAnalysisCache(2 * charge);
    await cache.put('a', alpha);
    await cache.put('a', alpha);
    await cache.put('b', alpha);
    expect(await cache.take('a', alpha)).toEqual(alpha);
    await cache.put('c', alpha);
    expect(cache.stats()).toMatchObject({ entries: 2, compressedBytes: charge * 2, evicted: 1 });
    expect(await cache.take('b', alpha)).toBeNull();
    const oversized = { ...alpha, segmentationReason: 'oversized'.repeat(charge) };
    expect(await cache.put('large', oversized)).toBe(false);
    expect(cache.stats()).toMatchObject({ entries: 2, evicted: 1, refused: 1 });
    expect(await cache.take('large', alpha)).toBeNull();
    expect(await cache.take('a', alpha)).toEqual(alpha);
    expect(await cache.take('c', alpha)).toEqual(alpha);
  });

  it('counts hits and misses, including a mismatched dimension', async () => {
    const cache = createAnalysisCache(resolveAnalysisCacheMaxBytes());
    await cache.put('hit', empty);
    await cache.put('wrong-size', empty);
    expect(await cache.take('hit', empty)).toEqual(empty);
    expect(await cache.take('missing', empty)).toBeNull();
    expect(await cache.take('wrong-size', { ...empty, width: 999 })).toBeNull();
    expect(cache.stats()).toMatchObject({ hits: 1, misses: 2, entries: 0, compressedBytes: 0 });
  });

  it('retains an opportunistic render-miss entry until eviction or clear', async () => {
    const cache = createAnalysisCache(resolveAnalysisCacheMaxBytes());
    await cache.put('render-only', alpha, false);
    expect(await cache.take('render-only', alpha)).toEqual(alpha);
    expect(await cache.take('render-only', alpha)).toEqual(alpha);
    expect(cache.stats().entries).toBe(1);
    expect(cache.stats().compressedBytes).toBeGreaterThan(0);
    cache.clear();
    expect(cache.stats()).toMatchObject({ entries: 0, compressedBytes: 0 });
  });

  it('honours zero and fractional MiB and defaults for invalid settings', async () => {
    expect(resolveAnalysisCacheMaxBytes()).toBe(768 * 1024 * 1024);
    for (const invalid of ['', '-1', 'invalid', 'Infinity', '1e300']) {
      expect(resolveAnalysisCacheMaxBytes(invalid)).toBe(resolveAnalysisCacheMaxBytes());
    }
    expect(resolveAnalysisCacheMaxBytes('1.5')).toBe(1572864);
    const cache = createAnalysisCache(resolveAnalysisCacheMaxBytes('0'));
    expect(await cache.put('none', empty)).toBe(false);
    expect(cache.stats()).toMatchObject({ compressedBytes: 0, entries: 0, refused: 1 });
  });
});

describe('catalogue analysis codec', () => {
  it('round-trips alpha subarrays, empty values, and a multi-MiB sweep with details bit for bit', async () => {
    const side = 1500;
    const grid = Float64Array.of(-0, 1 / 3, NaN, Number.MIN_VALUE);
    new DataView(grid.buffer).setBigUint64(16, 0x7ff8000000000012n, new Uint8Array(grid.buffer)[7] === 128);
    const sweep: CachedRenderAnalysis = {
      ...alpha, cutoutMethod: 'plain-background',
      colorProfile: { ...alpha.colorProfile, source: 'embedded', byteLength: 512, name: 'Camera RGB' },
      seed: new Uint8Array(side * side).fill(127), seedGrid: { width: side, height: side },
      details: { width: side, height: side, alpha: new Int16Array(side * side).fill(-257) },
      sweep: {
        width: side, height: side, borderRgb: [252, 253, 254], fieldRms: 1.5, noiseSigma: 0.125,
        sweepThreshold: 7, gw: 2, gh: 2, grid,
        x0T: Int32Array.of(-1, 0), x1T: Int32Array.of(1, 2), fxT: Float64Array.of(0, 0.25),
        y0T: Int32Array.of(3, 4), y1T: Int32Array.of(5, 6), fyT: Float64Array.of(0.75, 1),
        cleanSweep: new Uint8Array(side * side).fill(1), sweepShadow: new Uint8Array(side * side).fill(2),
      },
      sourceEnvelope: { coverage: 0.25, bbox: { x: 1, y: 2, width: 3, height: 4 }, borderContact: 0 },
      subjectContrast: { measured: true, edgeRatio: 1.5, boundaryGradient: 2, ringGradient: 3, colourOverlap: 0.2 },
    };
    for (const item of [alpha, empty, { ...empty, seed: new Uint8Array() }, sweep]) {
      const packed = await packCachedAnalysis(item);
      const unpacked = await unpackCachedAnalysis(packed);
      expectBytes(unpacked, item);
      unpacked.seed?.fill(23);
      unpacked.colorProfile.name = 'changed';
      expectBytes(await unpackCachedAnalysis(packed), item);
    }
  });

  it('compresses a soft-edge 1000 by 1000 seed to at most 25 percent and detects truncation', async () => {
    const side = 1000;
    const seed = new Uint8Array(side * side);
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        const d = Math.hypot((x - 500) / 320, (y - 510) / 440);
        seed[y * side + x] = Math.round(255 * Math.max(0, Math.min(1, (1.025 - d) / 0.05)));
      }
    }
    const packed = await packCachedAnalysis({ ...alpha, seed });
    expect(packed.payloadRawBytes).toBe(seed.byteLength);
    expect(packed.payload.byteLength / packed.payloadRawBytes).toBeLessThanOrEqual(0.25);
    expectBytes((await unpackCachedAnalysis(packed)).seed, seed);
    await expect(unpackCachedAnalysis({ ...packed, payload: packed.payload.slice(0, -1) })).rejects.toThrow();
  });
});
