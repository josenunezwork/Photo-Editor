import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { resampleBilinear } from '@/lib/bilinearResample';
import { encodeGeneralImagePixels } from './pixels';
import { SourceUnavailableError } from './sources/types';
import { GENERAL_IMAGE_UPSCALE_COPY } from './upscale';
import { sha256Bytes } from '@/lib/automation/core/digest';
import {
  EnhancedUpscaleModelCorruptError,
  createLiteRtGeneralImageUpscaler,
  loadPinnedUpscaleModelBytes,
  type LiteRtGeneralImageUpscalerOptions,
  type PinnedRemoteUpscaleModel,
} from './upscaleLiteRt';
import {
  UPSCALE_TILE_SIZE,
  renderGeneralImageUpscale,
  renderGeneralImageUpscaleRgba,
  renderLayerUpscaleRaster,
  type GeneralImageUpscaler,
} from './upscaleRaster';
import { UPSCALE_MODEL_SCALE } from '@/lib/automation/core/upscaleLimits';

const MODEL_BYTES = new Uint8Array(readFileSync(new URL('../../../assets/models/fsrcnn-x4-160.tflite', import.meta.url)));
const OUTPUT_LENGTH = (UPSCALE_TILE_SIZE * UPSCALE_MODEL_SCALE) ** 2;

/** Nearest-neighbour x4 of the input tile, so a normal stub output is non-zero exactly where the input is. */
const nearest = (input: Float32Array) => {
  const side = UPSCALE_TILE_SIZE * UPSCALE_MODEL_SCALE;
  const out = new Float32Array(OUTPUT_LENGTH);
  for (let i = 0; i < out.length; i += 1) {
    const y = Math.floor(Math.floor(i / side) / UPSCALE_MODEL_SCALE);
    const x = Math.floor((i % side) / UPSCALE_MODEL_SCALE);
    out[i] = input[y * UPSCALE_TILE_SIZE + x]!;
  }
  return out;
};

function stubRuntime(
  output: (input: Float32Array) => Float32Array,
  options: LiteRtGeneralImageUpscalerOptions & { readonly delayMs?: number; readonly bytes?: Uint8Array } = {},
) {
  const counts = {
    loads: 0,
    compiles: 0,
    runs: 0,
    concurrentRuns: 0,
    maxConcurrentRuns: 0,
    tensorsCreated: 0,
    tensorsDeleted: 0,
    outputsDeleted: 0,
    modelsDeleted: 0,
  };
  class Tensor {
    constructor(readonly input: Float32Array) { counts.tensorsCreated += 1; }
    delete() { counts.tensorsDeleted += 1; }
  }
  const module = {
    Tensor,
    loadAndCompile: async () => {
      counts.compiles += 1;
      return {
        run: async (tensor: Tensor) => {
          counts.runs += 1;
          counts.concurrentRuns += 1;
          counts.maxConcurrentRuns = Math.max(counts.maxConcurrentRuns, counts.concurrentRuns);
          try {
            if (options.delayMs) await new Promise(resolve => setTimeout(resolve, options.delayMs));
            const values = output(tensor.input);
            return [{ data: async () => values, delete: () => { counts.outputsDeleted += 1; } }];
          } finally {
            counts.concurrentRuns -= 1;
          }
        },
        delete: () => { counts.modelsDeleted += 1; },
      };
    },
  };
  const upscale = createLiteRtGeneralImageUpscaler(
    async () => {
      counts.loads += 1;
      return { module, bytes: options.bytes ?? MODEL_BYTES };
    },
    options.idleReleaseMs !== undefined ? { idleReleaseMs: options.idleReleaseMs } : {},
  );
  return { upscale, counts };
}

/** Exact pre-optimization reference pipeline for bit-identical parity verification. */
function referenceUpscaleRgba(
  source: { readonly width: number; readonly height: number; readonly data: Uint8Array },
  target: { readonly width: number; readonly height: number },
  infer: (tile: Float32Array) => Float32Array,
): Uint8Array {
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
  const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;
  const CONTEXT = 16;
  const CORE_SIZE = UPSCALE_TILE_SIZE - 2 * CONTEXT;
  const SCALE = UPSCALE_MODEL_SCALE;
  const PREDICTION_TILE_SIZE = SCALE * UPSCALE_TILE_SIZE;
  const DETAIL_FLOOR = 2 / 255;
  const DETAIL_STRENGTH = 0.8;
  const { width, height, data: input } = source;
  const nativeWidth = width * SCALE;
  const nativeHeight = height * SCALE;
  const plane = new Float32Array(width * height);
  for (let i = 0; i < plane.length; i += 1) {
    const p = i * 4;
    plane[i] = luma(input[p]!, input[p + 1]!, input[p + 2]!) / 255;
  }
  const prediction = new Float32Array(nativeWidth * nativeHeight);
  const tile = new Float32Array(UPSCALE_TILE_SIZE ** 2);
  for (let y = 0; y < height; y += CORE_SIZE) {
    for (let x = 0; x < width; x += CORE_SIZE) {
      for (let row = 0; row < UPSCALE_TILE_SIZE; row += 1) {
        const srcRow = clamp(y + row - CONTEXT, 0, height - 1) * width;
        for (let col = 0; col < UPSCALE_TILE_SIZE; col += 1) {
          tile[row * UPSCALE_TILE_SIZE + col] = plane[srcRow + clamp(x + col - CONTEXT, 0, width - 1)]!;
        }
      }
      const result = infer(tile);
      const copiedWidth = Math.min(CORE_SIZE, width - x) * SCALE;
      const copiedHeight = Math.min(CORE_SIZE, height - y) * SCALE;
      for (let row = 0; row < copiedHeight; row += 1) {
        const start = (row + CONTEXT * SCALE) * PREDICTION_TILE_SIZE + CONTEXT * SCALE;
        const dstRow = (y * SCALE + row) * nativeWidth + x * SCALE;
        for (let col = 0; col < copiedWidth; col += 1) {
          const p = start + col;
          const center = result[p]!;
          const near = (result[p - SCALE]! + result[p + SCALE]!
            + result[p - SCALE * PREDICTION_TILE_SIZE]! + result[p + SCALE * PREDICTION_TILE_SIZE]!) / 4;
          const detail = center - near;
          prediction[dstRow + col] = center + Math.sign(detail) * Math.max(0, Math.abs(detail) - DETAIL_FLOOR) * DETAIL_STRENGTH;
        }
      }
    }
  }
  const output = resampleBilinear(
    { width, height, data: new Uint8ClampedArray(input.buffer, input.byteOffset, input.byteLength) },
    target.width,
    target.height,
  ).data;
  const lookup = (size: number, outSize: number) => {
    const lows = new Int32Array(outSize);
    const fractions = new Float32Array(outSize);
    for (let i = 0; i < outSize; i += 1) {
      const position = clamp((i + 0.5) * size / outSize - 0.5, 0, size - 1);
      lows[i] = Math.floor(position);
      fractions[i] = position - lows[i]!;
    }
    return { lows, fractions };
  };
  const xSource = lookup(width, target.width);
  const ySource = lookup(height, target.height);
  const xModel = lookup(nativeWidth, target.width);
  const yModel = lookup(nativeHeight, target.height);
  for (let y = 0; y < target.height; y += 1) {
    const sy = ySource.lows[y]!;
    const sr0 = sy * width;
    const sr1 = Math.min(sy + 1, height - 1) * width;
    const my = yModel.lows[y]!;
    const mr0 = my * nativeWidth;
    const mr1 = Math.min(my + 1, nativeHeight - 1) * nativeWidth;
    const fy = yModel.fractions[y]!;
    for (let x = 0; x < target.width; x += 1) {
      const sx0 = xSource.lows[x]!;
      const sx1 = Math.min(sx0 + 1, width - 1);
      const a = sr0 + sx0, b = sr0 + sx1, c = sr1 + sx0, d = sr1 + sx1;
      if (input[a * 4 + 3] !== 255 || input[b * 4 + 3] !== 255 || input[c * 4 + 3] !== 255 || input[d * 4 + 3] !== 255) continue;
      const low = 255 * Math.min(plane[a]!, plane[b]!, plane[c]!, plane[d]!);
      const high = 255 * Math.max(plane[a]!, plane[b]!, plane[c]!, plane[d]!);
      const mx0 = xModel.lows[x]!, mx1 = Math.min(mx0 + 1, nativeWidth - 1);
      const fx = xModel.fractions[x]!;
      const top = prediction[mr0 + mx0]! * (1 - fx) + prediction[mr0 + mx1]! * fx;
      const bottom = prediction[mr1 + mx0]! * (1 - fx) + prediction[mr1 + mx1]! * fx;
      const p = (y * target.width + x) * 4;
      const r = output[p]!, g = output[p + 1]!, bl = output[p + 2]!;
      const existing = luma(r, g, bl);
      const detail = clamp(clamp(255 * (top * (1 - fy) + bottom * fy), low, high) - existing, -36, 36);
      const delta = clamp(detail, -Math.min(r, g, bl), 255 - Math.max(r, g, bl));
      output[p] = r + delta; output[p + 1] = g + delta; output[p + 2] = bl + delta;
    }
  }
  return new Uint8Array(output.buffer, output.byteOffset, output.byteLength);
}

const rgba = (width: number, height: number, pixel: (i: number) => [number, number, number, number]) => {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) data.set(pixel(i), i * 4);
  return { width, height, data };
};

const textured = rgba(48, 40, i => [(i * 37) % 256, (i * 11) % 256, (i * 5) % 256, 255]);
const target = { width: 96, height: 80 };

describe('createLiteRtGeneralImageUpscaler', () => {
  it('treats an all-zero model output for a non-zero tile as a runtime failure, so the unavailable fallback is used', async () => {
    const { upscale, counts } = stubRuntime(() => new Float32Array(OUTPUT_LENGTH));
    const source = encodeGeneralImagePixels(textured.width, textured.height, textured.data)!;
    await expect(upscale(source, target, new AbortController().signal)).rejects.toThrow('The upscale model returned an empty tile.');
    expect(counts.runs).toBe(1);
    // Every native handle is released on the failure path.
    expect(counts).toMatchObject({ tensorsCreated: 1, tensorsDeleted: 1, outputsDeleted: 1, modelsDeleted: 1 });

    const fallback = renderLayerUpscaleRaster(textured, target, upscale, new AbortController().signal);
    await expect(fallback).rejects.toBeInstanceOf(SourceUnavailableError);
    await expect(fallback).rejects.toThrow(GENERAL_IMAGE_UPSCALE_COPY.unavailable);
  });

  it('treats a non-finite model output as a runtime failure', async () => {
    const { upscale } = stubRuntime(input => nearest(input).fill(Number.NaN, 0, 1));
    const source = encodeGeneralImagePixels(textured.width, textured.height, textured.data)!;
    await expect(upscale(source, target, new AbortController().signal)).rejects.toThrow();
  });

  it('still upscales an all-black source whose model output is legitimately zero', async () => {
    const black = rgba(48, 40, () => [0, 0, 0, 255]);
    const { upscale, counts } = stubRuntime(() => new Float32Array(OUTPUT_LENGTH));
    const result = await renderLayerUpscaleRaster(black, target, upscale, new AbortController().signal);
    expect(counts.runs).toBeGreaterThan(0);
    expect(result).toMatchObject(target);
    upscale.release();
  });

  it('keeps a normal output byte-identical to the raster pipeline with the same inference', async () => {
    const { upscale, counts } = stubRuntime(nearest);
    const source = encodeGeneralImagePixels(textured.width, textured.height, textured.data)!;
    const viaLiteRt = await upscale(source, target, new AbortController().signal);
    const direct = await renderGeneralImageUpscale(source, target, async tile => nearest(tile), new AbortController().signal);
    expect(viaLiteRt).toEqual(direct);
    expect(counts.runs).toBeGreaterThan(0);
    expect(counts.tensorsDeleted).toBe(counts.tensorsCreated);
    upscale.release();
  });

  it('caches the verified compiled model across calls, serializes concurrent runs, and releases after idle timeout', async () => {
    vi.useFakeTimers();
    try {
      const { upscale, counts } = stubRuntime(nearest, { idleReleaseMs: 180_000 });
      const [first, second] = await Promise.all([
        renderLayerUpscaleRaster(textured, target, upscale, new AbortController().signal),
        renderLayerUpscaleRaster(textured, target, upscale, new AbortController().signal),
      ]);
      expect(first.data).toEqual(second.data);
      expect(counts.loads).toBe(1);
      expect(counts.compiles).toBe(1);
      expect(counts.maxConcurrentRuns).toBe(1);
      expect(counts.modelsDeleted).toBe(0);

      // Model stays cached before the 3-minute idle release window expires.
      await vi.advanceTimersByTimeAsync(179_000);
      expect(counts.modelsDeleted).toBe(0);

      // Expires at 3 minutes of idle time and reloads cleanly on the next call.
      await vi.advanceTimersByTimeAsync(1_500);
      expect(counts.modelsDeleted).toBe(1);

      const third = await renderLayerUpscaleRaster(textured, target, upscale, new AbortController().signal);
      expect(third.data).toEqual(first.data);
      expect(counts.loads).toBe(2);
      expect(counts.compiles).toBe(2);
      upscale.release();
      expect(counts.modelsDeleted).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects corrupt model bytes before compiling', async () => {
    const tampered = MODEL_BYTES.slice();
    tampered[0] = (tampered[0]! + 1) & 255;
    const { upscale, counts } = stubRuntime(nearest, { bytes: tampered });
    await expect(upscale.upscaleRgba(textured, target, new AbortController().signal))
      .rejects.toThrow('The bundled upscale model failed its integrity check.');
    expect(counts.compiles).toBe(0);
  });

  it('uses the raw upscaleRgba entry point in renderLayerUpscaleRaster without calling the base64 wrapper', async () => {
    const base64Wrapper = vi.fn(async () => { throw new Error('base64 wrapper should not be invoked'); });
    const rawResult = { width: target.width, height: target.height, data: new Uint8Array(target.width * target.height * 4).fill(77) };
    const upscaleRgba = vi.fn(async () => rawResult);
    const upscaler: GeneralImageUpscaler = Object.assign(base64Wrapper, { upscaleRgba });
    const out = await renderLayerUpscaleRaster(textured, target, upscaler, new AbortController().signal);
    expect(upscaleRgba).toHaveBeenCalledOnce();
    expect(base64Wrapper).not.toHaveBeenCalled();
    expect(out.data).toBe(rawResult.data);
  });

  it.each([
    { name: '4x exact opaque', sw: 140, sh: 132, tw: 560, th: 528, withAlpha: false },
    { name: '2x opaque', sw: 160, sh: 120, tw: 320, th: 240, withAlpha: false },
    { name: 'odd non-integer opaque', sw: 131, sh: 73, tw: 301, th: 168, withAlpha: false },
    { name: '4x semi-transparent edges', sw: 136, sh: 96, tw: 544, th: 384, withAlpha: true },
  ])('matches the reference pipeline bit-for-bit (maxDiff 0) on $name', async ({ sw, sh, tw, th, withAlpha }) => {
    const src = rgba(sw, sh, i => {
      const x = i % sw;
      const y = Math.floor(i / sw);
      const r = (x * 19 + y * 31 + ((x ^ y) & 63)) & 255;
      const g = (x * 7 + y * 53 + ((x * 5) & 31)) & 255;
      const b = (x * 41 + y * 13 + ((y * 3) & 127)) & 255;
      const a = withAlpha && (x < 8 || y < 8 || (x === 40 && y === 20)) ? ((x * 17 + y * 29) & 255) : 255;
      return [r, g, b, a];
    });
    const outSize = { width: tw, height: th };
    // High-contrast synthetic inference exercising detail tightening, local bounds, +-36 clamp, and gamut edges.
    const sharpInfer = (tile: Float32Array) => {
      const out = nearest(tile);
      for (let i = 0; i < out.length; i += 1) {
        const ripple = ((i % 7) - 3) * 0.06;
        out[i] = Math.max(0, Math.min(1, out[i]! + ripple));
      }
      return out;
    };
    const expected = referenceUpscaleRgba(src, outSize, sharpInfer);
    const actual = await renderGeneralImageUpscaleRgba(src, outSize, async tile => sharpInfer(tile), new AbortController().signal);
    expect(actual.width).toBe(tw);
    expect(actual.height).toBe(th);
    let maxDiff = 0;
    let mismatches = 0;
    for (let i = 0; i < expected.length; i += 1) {
      const diff = Math.abs(actual.data[i]! - expected[i]!);
      if (diff > 0) {
        mismatches += 1;
        if (diff > maxDiff) maxDiff = diff;
      }
    }
    expect({ maxDiff, mismatches }).toEqual({ maxDiff: 0, mismatches: 0 });
  });
});

describe('loadPinnedUpscaleModelBytes bounded streaming', () => {
  async function testSpec(bytes: Uint8Array): Promise<PinnedRemoteUpscaleModel> {
    return {
      id: 'test-upscale',
      fileName: 'test.tflite',
      url: 'https://models.example.invalid/test.tflite',
      byteLength: bytes.byteLength,
      sha256: await sha256Bytes(bytes),
      licence: 'BSD-3-Clause',
      tileSize: 160,
      context: 16,
      channels: 3,
      scale: 4,
    };
  }

  function makeFakeCaches() {
    const store = new Map<string, Response>();
    const cache = {
      match: vi.fn(async (key: RequestInfo | URL) => store.get(String(key))?.clone()),
      put: vi.fn(async (key: RequestInfo | URL, res: Response) => { store.set(String(key), res.clone()); }),
      delete: vi.fn(async (key: RequestInfo | URL) => store.delete(String(key))),
    };
    return { caches: { open: vi.fn(async () => cache as unknown as Cache) }, cache, store };
  }

  it('rejects an oversized Content-Length header before pulling chunks or writing to Cache Storage', async () => {
    const good = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const spec = await testSpec(good);
    const { caches, cache } = makeFakeCaches();
    let pulls = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(4));
      },
      cancel() { cancelled = true; },
    }, { highWaterMark: 0 });
    const getReaderSpy = vi.spyOn(body, 'getReader');
    const fakeFetch = vi.fn(async () => new Response(body, { headers: { 'content-length': String(spec.byteLength * 2 + 2048) } }));

    await expect(loadPinnedUpscaleModelBytes(spec, {
      caches,
      fetch: fakeFetch as unknown as typeof fetch,
    })).rejects.toBeInstanceOf(EnhancedUpscaleModelCorruptError);
    expect(pulls).toBe(0);
    expect(getReaderSpy).not.toHaveBeenCalled();
    expect(cancelled).toBe(true);
    expect(cache.put).not.toHaveBeenCalled();
  });

  it('cancels an infinite or oversized stream on the first overflowing chunk and still caches valid streamed bytes', async () => {
    const good = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2]);
    const spec = await testSpec(good);
    const { caches, cache } = makeFakeCaches();
    let pulls = 0;
    let cancelled = false;
    const infinite = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(5));
      },
      cancel() { cancelled = true; },
    });
    const badFetch = vi.fn(async () => new Response(infinite));

    await expect(loadPinnedUpscaleModelBytes(spec, {
      caches,
      fetch: badFetch as unknown as typeof fetch,
    })).rejects.toBeInstanceOf(EnhancedUpscaleModelCorruptError);
    expect(cancelled).toBe(true);
    expect(pulls).toBeLessThanOrEqual(3);
    expect(cache.put).not.toHaveBeenCalled();

    const chunkedValid = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(good.subarray(0, 3));
        controller.enqueue(good.subarray(3));
        controller.close();
      },
    });
    // A wire length a little past the pinned size (a compressed encoding) is not refused up front.
    const goodFetch = vi.fn(async () => new Response(chunkedValid, { headers: { 'content-length': String(good.byteLength + 16) } }));
    const loaded = await loadPinnedUpscaleModelBytes(spec, {
      caches,
      fetch: goodFetch as unknown as typeof fetch,
    });
    expect(loaded).toEqual(good);
    expect(cache.put).toHaveBeenCalledOnce();
  });

  it('rejects a truncated streamed response without writing to Cache Storage', async () => {
    const good = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2]);
    const spec = await testSpec(good);
    const { caches, cache } = makeFakeCaches();
    const truncated = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(good.subarray(0, 4));
        controller.close();
      },
    });
    const fakeFetch = vi.fn(async () => new Response(truncated, { headers: { 'content-length': '4' } }));

    await expect(loadPinnedUpscaleModelBytes(spec, {
      caches,
      fetch: fakeFetch as unknown as typeof fetch,
    })).rejects.toBeInstanceOf(EnhancedUpscaleModelCorruptError);
    expect(cache.put).not.toHaveBeenCalled();
  });
});
