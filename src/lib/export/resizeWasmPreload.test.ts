import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { decodePngPixels } from '@/lib/image/pngDecoder';
import type { EncoderResponse } from './encoderWorker';
import { encodeExportSample } from './previewEstimate';
import type { PixelBuffer } from './encode';

/**
 * Browser & export-worker preload guards for `filters.wasm` export resize.
 *
 * `filtersWasm.ts` latches `resize` (WASM vs JS) on its first call per thread. Under Node `loadSync()`
 * hides the browser path, so every test here installs an async browser-like module source via
 * `resetFiltersWasmForTests(source)`. Without preloading before the first resize, the very first export
 * or preview thumbnail permanently latches `resize` to JS for the lifetime of the thread/worker.
 */

const WASM_BYTES = new Uint8Array(
  readFileSync(fileURLToPath(new URL('../../../native/filters-wasm/filters.wasm', import.meta.url))),
);

function syntheticPixels(width: number, height: number, seed: number, opaque = true): PixelBuffer {
  const data = new Uint8Array(width * height * 4);
  let s = seed >>> 0;
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s >>> 24;
  };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      data[i] = (((x * 255) / Math.max(1, width - 1)) + (next() & 15)) & 255;
      data[i + 1] = (((y * 255) / Math.max(1, height - 1)) + (next() & 15)) & 255;
      data[i + 2] = next();
      data[i + 3] = opaque ? 255 : (x + y) % 5 === 0 ? 0 : next();
    }
  }
  return { width, height, data };
}

function maxChannelDiff(a: ArrayLike<number>, b: ArrayLike<number>): { rgb: number; alpha: number } {
  let rgb = 0;
  let alpha = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = Math.abs(a[i]! - b[i]!);
    if (i % 4 === 3) alpha = Math.max(alpha, d);
    else rgb = Math.max(rgb, d);
  }
  return { rgb, alpha };
}

async function jsReferencePng(
  pixels: PixelBuffer,
  options: Parameters<typeof import('./encoding').encodePixelsToBlob>[1],
): Promise<Uint8Array> {
  const wasm = await import('@/lib/pixelOps/filtersWasm');
  const { encodePixelsToBlob } = await import('./encoding');
  wasm.setFiltersWasmEnabled(false);
  try {
    const blob = await encodePixelsToBlob(pixels, options);
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    wasm.setFiltersWasmEnabled(true);
  }
}

afterEach(async () => {
  vi.unstubAllGlobals();
  const wasm = await import('@/lib/pixelOps/filtersWasm');
  wasm.resetFiltersWasmForTests();
  await wasm.loadFiltersWasm();
});

describe('encodePixelsToBlob: browser WASM preload before first resize', () => {
  it('preloads filters.wasm on the first resized export instead of latching to JS, and repeats byte-identically', async () => {
    const wasm = await import('@/lib/pixelOps/filtersWasm');
    const { encodePixelsToBlob } = await import('./encoding');
    const source = syntheticPixels(96, 64, 17, true);
    const options = { format: 'png' as const, resize: { mode: 'pixels' as const, width: 32, height: 21 }, omitColorProfile: true };
    const jsBytes = await jsReferencePng(source, options);
    const jsDecoded = await decodePngPixels(jsBytes);

    let loads = 0;
    wasm.resetFiltersWasmForTests(async () => {
      loads += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return WASM_BYTES;
    });

    const first = new Uint8Array(await (await encodePixelsToBlob(source, options)).arrayBuffer());
    expect(loads).toBe(1);
    expect(wasm.filtersWasmCallCount()).toBe(1);

    const second = new Uint8Array(await (await encodePixelsToBlob(source, options)).arrayBuffer());
    expect(loads).toBe(1);
    expect(wasm.filtersWasmCallCount()).toBe(2);
    expect(Buffer.from(second).equals(Buffer.from(first))).toBe(true);

    const wasmDecoded = await decodePngPixels(first);
    expect([wasmDecoded.width, wasmDecoded.height]).toEqual([32, 21]);
    const diff = maxChannelDiff(wasmDecoded.data, jsDecoded.data);
    expect(diff.rgb).toBeLessThanOrEqual(1);
    expect(diff.alpha).toBe(0);
  });

  it('preloads filters.wasm before squareSize scaling, and skips loading when squareSize only pads', async () => {
    const wasm = await import('@/lib/pixelOps/filtersWasm');
    const { encodePixelsToBlob } = await import('./encoding');
    const source = syntheticPixels(80, 40, 29, false);

    // Padding only (max(80, 40) === 80): no resize needed, so filters.wasm is not loaded.
    let loads = 0;
    wasm.resetFiltersWasmForTests(async () => {
      loads += 1;
      return WASM_BYTES;
    });
    const padded = await encodePixelsToBlob(source, { format: 'png', squareSize: 80, omitColorProfile: true });
    expect((await decodePngPixels(new Uint8Array(await padded.arrayBuffer()))).height).toBe(80);
    expect(loads).toBe(0);
    expect(wasm.filtersWasmCallCount()).toBe(0);

    // Scaling squareSize (80x40 -> fit in 40x40): preloads and uses WASM on the first call.
    const scaled = await encodePixelsToBlob(source, { format: 'png', squareSize: 40, omitColorProfile: true });
    const decoded = await decodePngPixels(new Uint8Array(await scaled.arrayBuffer()));
    expect([decoded.width, decoded.height]).toEqual([40, 40]);
    expect(loads).toBe(1);
    expect(wasm.filtersWasmCallCount()).toBe(1);
  });

  it('does not load filters.wasm for full-size exports that do not resize', async () => {
    const wasm = await import('@/lib/pixelOps/filtersWasm');
    const { encodePixelsToBlob } = await import('./encoding');
    const source = syntheticPixels(32, 24, 41, true);
    const baseline = await jsReferencePng(source, { format: 'png', omitColorProfile: true });

    let loads = 0;
    wasm.resetFiltersWasmForTests(async () => {
      loads += 1;
      return WASM_BYTES;
    });

    const out = new Uint8Array(await (await encodePixelsToBlob(source, { format: 'png', omitColorProfile: true })).arrayBuffer());
    expect(loads).toBe(0);
    expect(wasm.filtersWasmCallCount()).toBe(0);
    expect(Buffer.from(out).equals(Buffer.from(baseline))).toBe(true);
  });

  it('shares one preload across concurrent encodeExportSample resizes without latching JS', async () => {
    const wasm = await import('@/lib/pixelOps/filtersWasm');
    const { encodePixelsToBlob } = await import('./encoding');
    const visible = syntheticPixels(48, 32, 51, true);
    const atlas = syntheticPixels(64, 64, 52, true);

    let loads = 0;
    wasm.resetFiltersWasmForTests(async () => {
      loads += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return WASM_BYTES;
    });

    const result = await encodeExportSample(
      { visible, atlas, width: 480, height: 320 },
      { format: 'png', scale: 0.5, omitColorProfile: true },
      encodePixelsToBlob,
    );
    expect(result.blob.type).toBe('image/png');
    expect(result.estimate).toBeGreaterThan(0);
    expect(loads).toBe(1);
    // visible + atlas + 8x8 probe all resize concurrently and all run in WASM.
    expect(wasm.filtersWasmCallCount()).toBe(3);
  });

  it.each([
    ['throws on fetch', async (): Promise<BufferSource> => { throw new Error('offline'); }],
    ['returns non-wasm bytes', async (): Promise<BufferSource> => new TextEncoder().encode('<html>404</html>')],
  ])('falls back to JS byte-identically when the async wasm source %s', async (_label, sourceLoader) => {
    const wasm = await import('@/lib/pixelOps/filtersWasm');
    const { encodePixelsToBlob } = await import('./encoding');
    const source = syntheticPixels(64, 48, 63, false);
    const options = { format: 'png' as const, scale: 0.5, omitColorProfile: true };
    const expected = await jsReferencePng(source, options);

    wasm.resetFiltersWasmForTests(sourceLoader);
    const actual = new Uint8Array(await (await encodePixelsToBlob(source, options)).arrayBuffer());
    expect(wasm.filtersWasmCallCount()).toBe(0);
    expect(Buffer.from(actual).equals(Buffer.from(expected))).toBe(true);
  });
});

describe('exportEncode.worker: WASM preload before preview thumbnail resize', () => {
  it('preloads filters.wasm before previewMaxEdge resize even when the main export did not resize', async () => {
    vi.resetModules();
    const posted: EncoderResponse[] = [];
    const scope = globalThis as unknown as Record<string, unknown>;
    const origOnMessage = scope.onmessage;
    const origPostMessage = scope.postMessage;
    const origSelf = scope.self;
    scope.self = { name: '' };
    scope.postMessage = (message: EncoderResponse) => { posted.push(message); };

    try {
      const wasm = await import('@/lib/pixelOps/filtersWasm');
      let loads = 0;
      wasm.resetFiltersWasmForTests(async () => {
        loads += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return WASM_BYTES;
      });

      await import('./exportEncode.worker');
      const onmessage = scope.onmessage as ((event: { data: unknown }) => void) | null;
      expect(onmessage).toBeTypeOf('function');

      const source = syntheticPixels(80, 60, 77, true);
      onmessage!({
        data: {
          id: 1,
          pixels: source,
          options: { format: 'png', omitColorProfile: true },
          previewMaxEdge: 32,
        },
      });

      await vi.waitFor(() => {
        expect(posted).toHaveLength(2);
      }, { timeout: 5_000 });

      expect(posted[0]).toMatchObject({ id: 1, thumbnailPending: true });
      expect(posted[1]).toMatchObject({ id: 1, thumbnail: true });
      expect(loads).toBe(1);
      expect(wasm.filtersWasmCallCount()).toBe(1);

      const thumbMsg = posted[1]!;
      expect('blob' in thumbMsg).toBe(true);
      if (!('blob' in thumbMsg)) throw new Error('expected thumbnail blob response');
      const thumbPixels = await decodePngPixels(new Uint8Array(await thumbMsg.blob.arrayBuffer()));
      expect([thumbPixels.width, thumbPixels.height]).toEqual([32, 24]);

      wasm.setFiltersWasmEnabled(false);
      const { resizeExportPixels } = await import('./resize');
      const jsThumb = resizeExportPixels(source, 32, 24);
      wasm.setFiltersWasmEnabled(true);
      const diff = maxChannelDiff(thumbPixels.data, jsThumb.data);
      expect(diff.rgb).toBeLessThanOrEqual(1);
      expect(diff.alpha).toBe(0);
    } finally {
      if (origOnMessage === undefined) delete scope.onmessage; else scope.onmessage = origOnMessage;
      if (origPostMessage === undefined) delete scope.postMessage; else scope.postMessage = origPostMessage;
      if (origSelf === undefined) delete scope.self; else scope.self = origSelf;
      vi.resetModules();
    }
  });
});

describe('encodePixelsToBlob: a stalled filters.wasm fetch', () => {
  it('falls back to JS resize instead of hanging the export', async () => {
    const wasm = await import('@/lib/pixelOps/filtersWasm');
    const { encodePixelsToBlob } = await import('./encoding');
    wasm.resetFiltersWasmForTests(() => new Promise<BufferSource>(() => {}));
    const source = syntheticPixels(8, 8, 5, true);
    const outcome = await Promise.race([
      encodePixelsToBlob(source, { format: 'png', scale: 0.5, omitColorProfile: true }).then(() => 'done' as const),
      new Promise<'hung'>((resolve) => setTimeout(() => resolve('hung'), 4_000)),
    ]);
    expect(outcome).toBe('done');
  }, 10_000);
});
