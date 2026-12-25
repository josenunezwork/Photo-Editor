import { readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  filtersWasmCallCount,
  loadFiltersWasm,
  resetFiltersWasmForTests,
  setFiltersWasmEnabled,
} from './filtersWasm';
import type { RgbaImage } from './rgbaImage';
import { slicMosaic, type SlicOptions } from './slic';

/**
 * Filters > Superpixel Mosaic (`slicMosaic`, native/filters-wasm `slic_rgba`) against its JS reference. SLIC keeps JS's
 * f64 distance in JS's order and its strict `<` over centres in index order, so its bytes (every pixel's label, read back
 * as its centre's colour) must equal JS's. Synthetic pixels only: seeded noise, hard edges, flat fields, alpha
 * holes, fully transparent frames, 2x2 and 1xN frames, min/default/max of every dialog parameter.
 */

function noise(width: number, height: number, seed: number): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  let s = seed >>> 0;
  for (let i = 0; i < data.length; i += 1) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; data[i] = s >>> 24; }
  for (let i = 3; i < data.length; i += 4) data[i] = data[i]! < 26 ? 0 : data[i]! < 64 ? data[i]! : 255;
  return { width, height, data };
}

/** A hard two-colour edge at `angle` degrees with mild seeded noise and a few transparent holes. */
function edge(width: number, height: number, angle: number, seed: number, holes = true): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  const [c, s0] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  let s = seed >>> 0;
  const next = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 27;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const side = (x - width / 2) * c + (y - height / 2) * s0 >= 0;
      data[i] = (side ? 220 : 30) + next();
      data[i + 1] = (side ? 60 : 180) + next();
      data[i + 2] = (side ? 140 : 90) + next();
      data[i + 3] = holes && (x * 7 + y * 13) % 23 === 0 ? 0 : 255;
    }
  }
  return { width, height, data };
}

function flat(width: number, height: number, rgba: [number, number, number, number] = [90, 140, 200, 255]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return { width, height, data };
}

function jsOnly<T>(run: () => T): T {
  setFiltersWasmEnabled(false);
  try { return run(); } finally { setFiltersWasmEnabled(true); }
}

function fnv(bytes: ArrayLike<number>): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) h = Math.imul(h ^ bytes[i]!, 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

const wasmBytes = async () => new Uint8Array(await readFile(new URL('../../../native/filters-wasm/filters.wasm', import.meta.url)));

/** One cell: JS, then WASM (which must run: rule 12), byte for byte. */
function compareCell(js: Uint8ClampedArray, runWasm: () => Uint8ClampedArray, label: string, expectWasm = true): void {
  const before = filtersWasmCallCount();
  const wasm = runWasm();
  expect(filtersWasmCallCount(), `WASM path for ${label}`).toBe(before + (expectWasm ? 1 : 0));
  expect(js.findIndex((value, i) => value !== wasm[i]), `first differing byte for ${label}`).toBe(-1);
}

afterEach(() => { resetFiltersWasmForTests(); });

describe('slicMosaic (Superpixel Mosaic) WASM path', () => {
  it('gives the JS bytes across frames, every parameter and alpha holes', { timeout: 240_000 }, async () => {
    resetFiltersWasmForTests();
    expect(await loadFiltersWasm()).toBe(true);
    // Dialog ranges (wholeLayerFilterParams.ts): regionSize 8..64, compactness 1..40, iterations 1..20; the photo
    // action preview goes down to regionSize 4, and slic.ts clamps the grid step to >= 4.
    const variants: SlicOptions[] = [
      {}, { regionSize: 4 }, { regionSize: 8 }, { regionSize: 64 }, { regionSize: 13.7 },
      { compactness: 1 }, { compactness: 40 }, { compactness: 0 }, { compactness: 7.25 },
      { iterations: 1 }, { iterations: 20 },
      { regionSize: 8, compactness: 1, iterations: 20 }, { regionSize: 64, compactness: 40, iterations: 1 },
    ];
    const frames = (): RgbaImage[] => [
      noise(2, 2, 1), noise(1, 9, 2), noise(9, 1, 3), noise(2, 13, 4), noise(13, 2, 5), noise(3, 7, 6),
      noise(64, 48, 7), flat(40, 30), flat(23, 17, [10, 20, 30, 0]), edge(48, 40, 0, 8), edge(48, 40, 45, 9),
      edge(48, 40, 90, 10), edge(61, 37, 45, 11, false),
    ];
    for (const img of frames()) {
      for (const o of variants) {
        const label = `slic ${img.width}x${img.height} ${JSON.stringify(o)}`;
        const js = jsOnly(() => slicMosaic(img, o)).data;
        // slic.ts returns frames under 2x2 before either path runs (a fully transparent frame reaches WASM, unchanged).
        const reaches = img.width >= 2 && img.height >= 2;
        compareCell(js, () => slicMosaic(img, o).data, label, reaches);
      }
    }
    for (const [img, o] of [
      [noise(300, 200, 11), {}], [edge(320, 240, 45, 12), { regionSize: 8, iterations: 20 }],
      [edge(257, 33, 90, 14, false), { regionSize: 64, compactness: 40 }],
    ] as const) {
      compareCell(jsOnly(() => slicMosaic(img, o)).data, () => slicMosaic(img, o).data, `slic ${img.width}x${img.height}`);
    }
  });
});

describe('Superpixel Mosaic: fallback', () => {
  const cases: Array<[string, () => Uint8ClampedArray]> = [
    ['slic defaults', () => slicMosaic(noise(64, 48, 1)).data],
    ['slic max', () => slicMosaic(edge(37, 29, 45, 2), { regionSize: 8, compactness: 40, iterations: 20 }).data],
  ];
  // FNV-1a of main's (pre-WASM, 53b642cce7) slicMosaic output on these inputs.
  const mainDigests = ['5b8a2d93', '10f1528e'];

  it('runs JS, byte-identical to main, when the module is unavailable or disabled', async () => {
    resetFiltersWasmForTests(async () => { throw new Error('offline'); });
    expect(await loadFiltersWasm()).toBe(false);
    expect(cases.map(([, f]) => fnv(f()))).toEqual(mainDigests);
    expect(filtersWasmCallCount()).toBe(0);
    resetFiltersWasmForTests();
    expect(cases.map(([, f]) => fnv(jsOnly(f)))).toEqual(mainDigests);
  });

  it('switches to WASM once it is ready, with the same bytes', async () => {
    const target = noise(32, 24, 9);
    resetFiltersWasmForTests(wasmBytes);
    const slicFirst = slicMosaic(target);
    expect(filtersWasmCallCount()).toBe(0);
    expect(await loadFiltersWasm()).toBe(true);
    expect(fnv(slicMosaic(target).data)).toBe(fnv(slicFirst.data));
    expect(filtersWasmCallCount()).toBe(1);
    // Out-of-range parameters run JS.
    slicMosaic(target, { compactness: Number.NaN });
    slicMosaic(target, { iterations: 1001 });
    expect(filtersWasmCallCount()).toBe(1);
  });
});

describe('whole-layer worker: the first Superpixel Mosaic runs in WASM (rule 12)', () => {
  const identity = { requestId: 1, generation: 0, documentId: 'doc-a', layerId: 'layer-1', revision: 1 };
  const w = 64, h = 48;
  const pixels = edge(w, h, 45, 21).data;

  it('preloads the module and replies with the JS kernel\'s bytes', async () => {
    vi.resetModules();
    const jsRef = await import('./filtersWasm');
    jsRef.setFiltersWasmEnabled(false);
    const { WHOLE_LAYER_FILTERS } = await import('@/ui/canvas/pixelOps/wholeLayerFilterRegistry');
    const expected = WHOLE_LAYER_FILTERS.superpixelMosaic.process(
      { width: w, height: h, data: pixels.slice() }, { regionSize: 8, compactness: 12, iterations: 10 },
    ).data;
    jsRef.setFiltersWasmEnabled(true);

    const scope = globalThis as unknown as Record<string, unknown>;
    const [originalAdd, originalPost] = [scope.addEventListener, scope.postMessage];
    const posted: Array<Record<string, unknown>> = [];
    let deliver: (data: unknown) => void = () => { throw new Error('no listener'); };
    scope.addEventListener = (type: string, listener: (event: unknown) => void) => {
      if (type === 'message') deliver = (data) => { listener({ data }); };
    };
    scope.postMessage = (message: unknown) => { posted.push(message as Record<string, unknown>); };
    try {
      vi.resetModules();
      const wasm = await import('./filtersWasm');
      const bytes = await wasmBytes();
      let loads = 0;
      // Async source, as a worker's fetch: without the preload the first call would run JS.
      wasm.resetFiltersWasmForTests(async () => { loads += 1; await new Promise((r) => setTimeout(r, 5)); return bytes; });
      await import('@/ui/canvas/pixelOps/wholeLayerFilter.worker');
      deliver({
        kind: 'run', method: 'superpixelMosaic', params: { regionSize: 8, compactness: 12, iterations: 10 },
        width: w, height: h, pixels: pixels.slice().buffer, identity,
      });
      for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0));
      expect(loads).toBe(1);
      expect(wasm.filtersWasmCallCount()).toBe(1);
      expect(posted[0]?.kind).toBe('ok');
      const out = new Uint8ClampedArray(posted[0]!.pixels as ArrayBuffer);
      expect(Array.from(out)).toEqual(Array.from(expected));
    } finally {
      if (originalAdd === undefined) delete scope.addEventListener; else scope.addEventListener = originalAdd;
      if (originalPost === undefined) delete scope.postMessage; else scope.postMessage = originalPost;
    }
  });
});
