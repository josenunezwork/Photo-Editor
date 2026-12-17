import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { UPSCALE_MODEL_SCALE } from '@/lib/automation/core/upscaleLimits';
import { measureGenerativeHallucination } from './generativeHallucination';
import { encodeGeneralImagePixels } from './pixels';
import {
  DEFAULT_ENHANCED_UPSCALE_MODEL,
  ENHANCED_UPSCALE_MODEL_SPEC,
  EnhancedUpscaleModelCorruptError,
  LOCAL_UPSCALE_MODEL_CACHE,
  createLiteRtEnhancedUpscaler,
  createLiteRtGeneralImageUpscaler,
  loadPinnedUpscaleModelBytes,
  validatePinnedUpscaleModelUrl,
  verifyPinnedUpscaleModelBytes,
  type PinnedRemoteUpscaleModel,
  type UpscaleFallbackReason,
} from './upscaleLiteRt';
import {
  UPSCALE_TILE_SIZE,
  measureGeneralImageUpscale,
  renderGeneralImageRgbUpscaleRgba,
  renderGeneralImageUpscaleRgba,
} from './upscaleRaster';

const FSRCNN_BYTES = new Uint8Array(
  readFileSync(new URL('../../../assets/models/fsrcnn-x4-160.tflite', import.meta.url)),
);
const FSRCNN_OUT_LEN = (UPSCALE_TILE_SIZE * UPSCALE_MODEL_SCALE) ** 2;

const nearestLuma = (input: Float32Array) => {
  const side = UPSCALE_TILE_SIZE * UPSCALE_MODEL_SCALE;
  const out = new Float32Array(FSRCNN_OUT_LEN);
  for (let i = 0; i < out.length; i += 1) {
    const y = Math.floor(Math.floor(i / side) / UPSCALE_MODEL_SCALE);
    const x = Math.floor((i % side) / UPSCALE_MODEL_SCALE);
    out[i] = input[y * UPSCALE_TILE_SIZE + x]!;
  }
  return out;
};

const nearestRgb = (input: Float32Array, tileSize = 160) => {
  const side = tileSize * UPSCALE_MODEL_SCALE;
  const out = new Float32Array(side * side * 3);
  for (let y = 0; y < side; y += 1) {
    const sy = Math.floor(y / UPSCALE_MODEL_SCALE);
    for (let x = 0; x < side; x += 1) {
      const sx = Math.floor(x / UPSCALE_MODEL_SCALE);
      const s = (sy * tileSize + sx) * 3;
      const d = (y * side + x) * 3;
      // Slight deterministic +0.04 lift so enhanced RGB output is distinguishable from FSRCNN fallback.
      out[d] = Math.min(1, input[s]! + 0.04);
      out[d + 1] = Math.min(1, input[s + 1]! + 0.04);
      out[d + 2] = Math.min(1, input[s + 2]! + 0.04);
    }
  }
  return out;
};

const rgba = (width: number, height: number, pixel: (x: number, y: number) => [number, number, number, number]) => {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      data.set(pixel(x, y), (y * width + x) * 4);
    }
  }
  return { width, height, data };
};

const sampleImage = rgba(48, 40, (x, y) => [(x * 13 + y * 7) & 255, (x * 5 + y * 19) & 255, (x * 17 + y * 3) & 255, 255]);
const target2x = { width: 96, height: 80 };
const target4x = { width: 192, height: 160 };

function makeFallbackStub() {
  const counts = { loads: 0, compiles: 0, runs: 0, released: 0 };
  class Tensor {
    constructor(readonly input: Float32Array) {}
    delete() {}
  }
  const module = {
    Tensor,
    loadAndCompile: async () => {
      counts.compiles += 1;
      return {
        run: async (tensor: Tensor) => {
          counts.runs += 1;
          return [{ data: async () => nearestLuma(tensor.input), delete() {} }];
        },
        delete: () => { counts.released += 1; },
      };
    },
  };
  const fallback = createLiteRtGeneralImageUpscaler(async () => {
    counts.loads += 1;
    return { module, bytes: FSRCNN_BYTES };
  });
  return { fallback, counts };
}

async function makePinnedModel(bytes: Uint8Array, tileSize = 160, context = 16): Promise<PinnedRemoteUpscaleModel> {
  return {
    id: 'test-srvgg-x4',
    fileName: 'realesr-general-x4v3-160.tflite',
    url: 'https://models.example.invalid/realesr-general-x4v3-160.tflite',
    byteLength: bytes.byteLength,
    sha256: await sha256Bytes(bytes),
    licence: 'BSD-3-Clause',
    tileSize,
    context,
    channels: 3,
    scale: 4,
  };
}

describe('createLiteRtEnhancedUpscaler (WebGPU + hash pin + FSRCNN fallback)', () => {
  it('keeps DEFAULT_ENHANCED_UPSCALE_MODEL null until hosted weights are pinned', () => {
    expect(DEFAULT_ENHANCED_UPSCALE_MODEL).toBeNull();
    expect(ENHANCED_UPSCALE_MODEL_SPEC).toMatchObject({
      architecture: 'SRVGGNetCompact',
      licence: 'BSD-3-Clause',
      paramCount: 1_213_296,
      tileSize: 160,
      channels: 3,
      scale: 4,
    });
  });

  it('guard: falls back to bundled FSRCNN when the enhanced model hash mismatches (never compiles tampered bytes)', async () => {
    const goodBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const tamperedBytes = goodBytes.slice();
    tamperedBytes[5] ^= 0xff;
    const spec = await makePinnedModel(goodBytes);

    const gpuCounts = { compiles: 0, runs: 0 };
    const fallbackReasons: UpscaleFallbackReason[] = [];
    const { fallback, counts: fbCounts } = makeFallbackStub();

    class Tensor {
      constructor(readonly input: Float32Array) {}
      delete() {}
    }
    const enhanced = createLiteRtEnhancedUpscaler({
      enhanced: {
        model: spec,
        onFallback: reason => { fallbackReasons.push(reason); },
        load: async () => ({
          module: {
            Tensor,
            isWebGPUSupported: () => true,
            loadAndCompile: async () => {
              gpuCounts.compiles += 1;
              return {
                run: async (t: Tensor) => {
                  gpuCounts.runs += 1;
                  return [{ data: async () => nearestRgb(t.input, spec.tileSize), delete() {} }];
                },
                delete() {},
              };
            },
          },
          bytes: tamperedBytes,
        }),
      },
      fallback,
    });

    const result = await enhanced.upscaleRgba(sampleImage, target2x, new AbortController().signal);
    const expectedFsrcnn = await renderGeneralImageUpscaleRgba(
      sampleImage,
      target2x,
      async tile => nearestLuma(tile),
      new AbortController().signal,
    );

    expect(gpuCounts).toEqual({ compiles: 0, runs: 0 });
    expect(fallbackReasons).toEqual(['hash-mismatch']);
    expect(fbCounts.runs).toBeGreaterThan(0);
    expect(result.data).toEqual(expectedFsrcnn.data);
    enhanced.release();
  });

  it('falls back to FSRCNN without compiling when WebGPU is unavailable', async () => {
    const goodBytes = new Uint8Array([10, 20, 30, 40]);
    const spec = await makePinnedModel(goodBytes);
    const reasons: UpscaleFallbackReason[] = [];
    const { fallback, counts: fbCounts } = makeFallbackStub();
    let gpuCompiles = 0;

    class Tensor { delete() {} }
    const enhanced = createLiteRtEnhancedUpscaler({
      enhanced: {
        model: spec,
        onFallback: r => { reasons.push(r); },
        load: async () => ({
          module: {
            Tensor,
            isWebGPUSupported: () => false,
            loadAndCompile: async () => { gpuCompiles += 1; throw new Error('should not compile'); },
          },
          bytes: null,
        }),
      },
      fallback,
    });

    const out = await enhanced.upscaleRgba(sampleImage, target2x, new AbortController().signal);
    expect(out).toMatchObject(target2x);
    expect(gpuCompiles).toBe(0);
    expect(reasons).toEqual(['no-webgpu']);
    expect(fbCounts.runs).toBeGreaterThan(0);
    enhanced.release();
  });

  it('falls back to FSRCNN on download error, WebGPU compile failure, and all-zero WebGPU tile', async () => {
    const goodBytes = new Uint8Array([7, 8, 9, 10, 11, 12]);
    const spec = await makePinnedModel(goodBytes, 64, 8);

    // 1. Download/load error
    {
      const reasons: UpscaleFallbackReason[] = [];
      const { fallback, counts: fbCounts } = makeFallbackStub();
      const upscaler = createLiteRtEnhancedUpscaler({
        enhanced: {
          model: spec,
          onFallback: r => { reasons.push(r); },
          load: async () => { throw new Error('HTTP 503'); },
        },
        fallback,
      });
      const out = await upscaler.upscaleRgba(sampleImage, target2x, new AbortController().signal);
      expect(out).toMatchObject(target2x);
      expect(reasons).toEqual(['load-failed']);
      expect(fbCounts.runs).toBeGreaterThan(0);
      upscaler.release();
    }

    // 2. WebGPU compile error
    {
      const reasons: UpscaleFallbackReason[] = [];
      const { fallback, counts: fbCounts } = makeFallbackStub();
      class Tensor { delete() {} }
      const upscaler = createLiteRtEnhancedUpscaler({
        enhanced: {
          model: spec,
          onFallback: r => { reasons.push(r); },
          load: async () => ({
            module: {
              Tensor,
              isWebGPUSupported: () => true,
              loadAndCompile: async () => { throw new Error('WebGPU pipeline failed'); },
            },
            bytes: goodBytes,
          }),
        },
        fallback,
      });
      const out = await upscaler.upscaleRgba(sampleImage, target2x, new AbortController().signal);
      expect(out).toMatchObject(target2x);
      expect(reasons).toEqual(['compile-failed']);
      expect(fbCounts.runs).toBeGreaterThan(0);
      upscaler.release();
    }

    // 3. Runtime all-zero tile output evicts GPU model and falls back cleanly
    {
      const reasons: UpscaleFallbackReason[] = [];
      const { fallback, counts: fbCounts } = makeFallbackStub();
      let gpuDeleted = 0;
      let tensorsCreated = 0;
      let tensorsDeleted = 0;
      class Tensor {
        constructor() { tensorsCreated += 1; }
        delete() { tensorsDeleted += 1; }
      }
      const upscaler = createLiteRtEnhancedUpscaler({
        enhanced: {
          model: spec,
          onFallback: r => { reasons.push(r); },
          load: async () => ({
            module: {
              Tensor,
              isWebGPUSupported: () => true,
              loadAndCompile: async () => ({
                run: async () => [{ data: async () => new Float32Array((spec.tileSize * 4) ** 2 * 3), delete() {} }],
                delete: () => { gpuDeleted += 1; },
              }),
            },
            bytes: goodBytes,
          }),
        },
        fallback,
      });
      const out = await upscaler.upscaleRgba(sampleImage, target2x, new AbortController().signal);
      expect(out).toMatchObject(target2x);
      expect(reasons).toEqual(['inference-failed']);
      expect(gpuDeleted).toBe(1);
      expect(tensorsDeleted).toBe(tensorsCreated);
      expect(fbCounts.runs).toBeGreaterThan(0);
      upscaler.release();
    }
  });

  it('propagates caller aborts without swallowing them into fallback', async () => {
    const goodBytes = new Uint8Array([1, 2, 3, 4]);
    const spec = await makePinnedModel(goodBytes);
    const { fallback, counts: fbCounts } = makeFallbackStub();
    const reasons: UpscaleFallbackReason[] = [];

    const upscaler = createLiteRtEnhancedUpscaler({
      enhanced: {
        model: spec,
        onFallback: r => { reasons.push(r); },
        load: async signal => {
          await new Promise<void>((_, reject) => {
            signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
          });
          throw new Error('unreachable');
        },
      },
      fallback,
    });

    const controller = new AbortController();
    const pending = upscaler.upscaleRgba(sampleImage, target2x, controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow();
    expect(fbCounts.runs).toBe(0);
    expect(reasons).toEqual([]);
    upscaler.release();
  });

  it('runs enhanced WebGPU RGB x4 model when hash matches, caches across calls, and releases on idle', async () => {
    vi.useFakeTimers();
    try {
      const goodBytes = new Uint8Array([3, 1, 4, 1, 5, 9, 2, 6]);
      const spec = await makePinnedModel(goodBytes, 64, 8);
      const { fallback, counts: fbCounts } = makeFallbackStub();
      const gpu = { compiles: 0, runs: 0, deleted: 0 };

      class Tensor {
        constructor(readonly input: Float32Array, readonly shape: number[]) {}
        delete() {}
      }
      const upscaler = createLiteRtEnhancedUpscaler({
        idleReleaseMs: 60_000,
        enhanced: {
          model: spec,
          load: async () => ({
            module: {
              Tensor,
              isWebGPUSupported: () => true,
              loadAndCompile: async (_bytes, opts) => {
                expect(opts.accelerator).toBe('webgpu');
                gpu.compiles += 1;
                return {
                  run: async (t: Tensor) => {
                    expect(t.shape).toEqual([1, 64, 64, 3]);
                    gpu.runs += 1;
                    return [{ data: async () => nearestRgb(t.input, 64), delete() {} }];
                  },
                  delete: () => { gpu.deleted += 1; },
                };
              },
            },
            bytes: goodBytes,
          }),
        },
        fallback,
      });

      const first = await upscaler.upscaleRgba(sampleImage, target4x, new AbortController().signal);
      const second = await upscaler.upscaleRgba(sampleImage, target4x, new AbortController().signal);
      expect(first.data).toEqual(second.data);
      expect(gpu.compiles).toBe(1);
      expect(gpu.runs).toBe(2);
      expect(fbCounts.runs).toBe(0);

      await vi.advanceTimersByTimeAsync(61_000);
      expect(gpu.deleted).toBe(1);
      upscaler.release();
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves straight-alpha edges cleanly in renderGeneralImageRgbUpscaleRgba', async () => {
    const src = rgba(32, 24, (x, y) => [60, 120, 180, x < 4 || y < 4 ? 0 : 255]);
    const out = await renderGeneralImageRgbUpscaleRgba(
      src,
      { width: 64, height: 48 },
      async _tile => {
        const res = new Float32Array((64 * 4) ** 2 * 3);
        // Constant bright prediction should not bleed into transparent pixels
        res.fill(0.95);
        return res;
      },
      new AbortController().signal,
      { tileSize: 64, context: 8 },
    );
    // Transparent corner stays transparent with preserved edge RGB from straight-alpha resize
    expect([out.data[0], out.data[1], out.data[2], out.data[3]]).toEqual([60, 120, 180, 0]);
    // Interior opaque pixel uses the RGB model prediction
    const mid = (24 * 64 + 32) * 4;
    expect(out.data[mid]).toBeGreaterThan(235);
    expect(out.data[mid + 3]).toBe(255);
  });

  it('caches verified remote weights in Cache Storage, deletes corrupt cache entries, and never caches corrupt downloads', async () => {
    const goodBytes = new Uint8Array([11, 22, 33, 44, 55, 66]);
    const badBytes = new Uint8Array([11, 22, 33, 44, 55, 99]);
    const spec = await makePinnedModel(goodBytes);

    expect(await verifyPinnedUpscaleModelBytes(goodBytes, spec)).toBe(true);
    expect(await verifyPinnedUpscaleModelBytes(badBytes, spec)).toBe(false);

    const store = new Map<string, Response>();
    const cache = {
      match: vi.fn(async (key: RequestInfo | URL) => store.get(String(key))?.clone()),
      put: vi.fn(async (key: RequestInfo | URL, res: Response) => { store.set(String(key), res.clone()); }),
      delete: vi.fn(async (key: RequestInfo | URL) => store.delete(String(key))),
    };
    const fakeCaches = {
      open: vi.fn(async (name: string) => {
        expect(name).toBe(LOCAL_UPSCALE_MODEL_CACHE);
        return cache as unknown as Cache;
      }),
    };

    // Corrupt cached copy is deleted and corrupt download is rejected without caching
    store.set(spec.url, new Response(badBytes));
    const badFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', mode: 'cors' });
      return new Response(badBytes, { status: 200 });
    });
    await expect(loadPinnedUpscaleModelBytes(spec, { fetch: badFetch as unknown as typeof fetch, caches: fakeCaches }))
      .rejects.toBeInstanceOf(EnhancedUpscaleModelCorruptError);
    expect(cache.delete).toHaveBeenCalledWith(spec.url);
    expect(store.has(spec.url)).toBe(false);

    // Valid download is verified, cached, and reused on second load without another fetch
    const goodFetch = vi.fn(async () => new Response(goodBytes, { status: 200 }));
    const first = await loadPinnedUpscaleModelBytes(spec, { fetch: goodFetch as unknown as typeof fetch, caches: fakeCaches });
    const second = await loadPinnedUpscaleModelBytes(spec, { fetch: goodFetch as unknown as typeof fetch, caches: fakeCaches });
    expect(first).toEqual(goodBytes);
    expect(second).toEqual(goodBytes);
    expect(goodFetch).toHaveBeenCalledTimes(1);
  });

  it('refuses non-HTTPS and opaque enhanced model URLs before any fetch', () => {
    expect(validatePinnedUpscaleModelUrl('https://huggingface.co/owner/repo/resolve/abc/m.tflite', 'http://localhost:3000'))
      .toBe('https://huggingface.co/owner/repo/resolve/abc/m.tflite');
    expect(() => validatePinnedUpscaleModelUrl('http://evil.example/m.tflite', 'http://localhost:3000')).toThrow();
    expect(() => validatePinnedUpscaleModelUrl('file:///etc/passwd', 'file://')).toThrow();
    expect(() => validatePinnedUpscaleModelUrl('data:application/octet-stream;base64,AAAA', 'https://app.example')).toThrow();
  });

  it('existing print & fidelity guards accept clean RGB upscale and gate hallucinated texture', () => {
    // Flat neutral backdrop with a printed dark-navy emblem in the center
    const hr = rgba(128, 128, (x, y) => {
      const inBadge = x >= 44 && x < 84 && y >= 44 && y < 84;
      const onBar = inBadge && ((x - 44) % 10 < 4 || y < 50 || y >= 78);
      if (onBar) return [24, 48, 88, 255];
      if (inBadge) return [224, 226, 230, 255];
      return [240, 240, 238, 255];
    });
    const lr = rgba(32, 32, (x, y) => {
      const hx = x * 4 + 2;
      const hy = y * 4 + 2;
      const p = (hy * 128 + hx) * 4;
      return [hr.data[p]!, hr.data[p + 1]!, hr.data[p + 2]!, 255];
    });
    const logoRect = { x: 44, y: 44, width: 40, height: 40 };
    const fullMask = new Uint8Array(128 * 128).fill(255);

    // Clean HR matches source fidelity and triggers no hallucination
    const lrEncoded = encodeGeneralImagePixels(lr.width, lr.height, lr.data)!;
    const cleanEncoded = encodeGeneralImagePixels(hr.width, hr.height, hr.data)!;
    const cleanFidelity = measureGeneralImageUpscale(lrEncoded, cleanEncoded)!;
    const cleanHalluc = measureGenerativeHallucination(hr, hr, fullMask, [logoRect]);
    expect(cleanFidelity.meanAbsoluteDelta).toBeLessThanOrEqual(12);
    expect(cleanHalluc.hallucinationFlagged).toBe(false);
    expect(cleanHalluc.landmarksCorrupted).toBe(0);

    // Hallucinated texture injected on flat backdrop + erased logo is gated by BOTH guards
    const hallucinated = { width: 128, height: 128, data: hr.data.slice() };
    for (let y = 8; y < 32; y += 1) {
      for (let x = 8; x < 120; x += 1) {
        const v = (((x >> 2) ^ (y >> 2)) & 1) ? 30 : 220;
        hallucinated.data.set([v, v, v, 255], (y * 128 + x) * 4);
      }
    }
    for (let y = 44; y < 84; y += 1) {
      for (let x = 44; x < 84; x += 1) {
        hallucinated.data.set([224, 226, 230, 255], (y * 128 + x) * 4);
      }
    }
    const hallucEncoded = encodeGeneralImagePixels(128, 128, hallucinated.data)!;
    const hallucFidelity = measureGeneralImageUpscale(lrEncoded, hallucEncoded)!;
    const hallucReport = measureGenerativeHallucination(hr, hallucinated, fullMask, [logoRect]);
    expect(hallucFidelity.meanAbsoluteDelta).toBeGreaterThan(12);
    expect(hallucReport.hallucinationFlagged).toBe(true);
    expect(hallucReport.landmarksCorrupted).toBe(1);
  });
});
