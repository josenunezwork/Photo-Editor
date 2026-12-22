import { readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMatchColorCube, matchColor } from '@/lib/matchColor';
import {
  filtersWasmCallCount,
  loadFiltersWasm,
  resetFiltersWasmForTests,
  setFiltersWasmEnabled,
} from './filtersWasm';
import type { RgbaImage } from './rgbaImage';
import { slicMosaic, type SlicOptions } from './slic';

/**
 * Filters > Superpixel Mosaic (`slicMosaic`, native/filters-wasm `slic_rgba`) and Match Color (`matchColor`,
 * `match_color_rgba`) against their JS references. SLIC keeps JS's f64 distance in JS's order and its strict `<` over
 * centres in index order, so its bytes (every pixel's label, read back as its centre's colour) must equal JS's.
 * Match Color computes log10 and 10^x with its own f32x4 log2/exp2 (with f64 fallback on extreme gains/exponents), so its bar is every byte within 1/255 and a mean byte
 * distance under 1e-3 per cell, alpha exact. Synthetic pixels only: seeded noise, hard edges, flat fields, alpha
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

/** The same frame with every pixel at alpha 0 (Match Color's equal-weight fallback). */
function transparent(img: RgbaImage): RgbaImage {
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = 0;
  return img;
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
const totals = { bytes: 0, differing: 0, cells: 0, worstMean: 0 };

/** One cell: JS, then WASM (which must run: rule 12); alpha exact, every byte within `tol`, mean < 1e-3. */
function compareCell(js: Uint8ClampedArray, runWasm: () => Uint8ClampedArray, label: string, tol: number, expectWasm = true): void {
  const before = filtersWasmCallCount();
  const wasm = runWasm();
  expect(filtersWasmCallCount(), `WASM path for ${label}`).toBe(before + (expectWasm ? 1 : 0));
  let max = 0, sum = 0;
  for (let i = 0; i < js.length; i += 1) {
    const d = Math.abs(js[i]! - wasm[i]!);
    if (i % 4 === 3) expect(d, `alpha changed at ${i} for ${label}`).toBe(0);
    if (d > max) max = d;
    sum += d;
    if (d) totals.differing += 1;
  }
  const mean = sum / js.length;
  totals.bytes += js.length;
  totals.cells += 1;
  totals.worstMean = Math.max(totals.worstMean, mean);
  expect(max, `max diff for ${label}`).toBeLessThanOrEqual(tol);
  expect(mean, `mean diff for ${label}`).toBeLessThan(1e-3);
}

afterEach(() => {
  resetFiltersWasmForTests();
  totals.bytes = 0; totals.differing = 0; totals.cells = 0; totals.worstMean = 0;
});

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
        compareCell(js, () => slicMosaic(img, o).data, label, 0, reaches);
      }
    }
    for (const [img, o] of [
      [noise(300, 200, 11), {}], [edge(320, 240, 45, 12), { regionSize: 8, iterations: 20 }],
      [edge(257, 33, 90, 14, false), { regionSize: 64, compactness: 40 }],
    ] as const) {
      compareCell(jsOnly(() => slicMosaic(img, o)).data, () => slicMosaic(img, o).data, `slic ${img.width}x${img.height}`, 0);
    }
    expect(totals.differing).toBe(0);
    console.info(`slic parity: ${totals.cells} cells, ${totals.differing} of ${totals.bytes} bytes differ`);
  });
});

describe('matchColor (Match Color) WASM path', () => {
  it('stays within 1/255 (mean < 1e-3) of JS on target/reference pairs, flat and transparent ones included', { timeout: 240_000 }, async () => {
    resetFiltersWasmForTests();
    expect(await loadFiltersWasm()).toBe(true);
    const targets = (): RgbaImage[] => [
      noise(1, 1, 1), noise(2, 2, 2), noise(1, 9, 3), noise(9, 1, 4), noise(64, 48, 5), noise(65, 47, 6),
      edge(48, 40, 45, 7), edge(61, 37, 0, 8, false), flat(40, 30), flat(7, 5, [0, 0, 0, 255]), flat(7, 5, [255, 255, 255, 255]),
      flat(12, 9, [10, 200, 30, 0]), transparent(edge(33, 21, 90, 9)),
    ];
    const references = (): RgbaImage[] => [
      noise(40, 30, 21), edge(48, 40, 45, 22), flat(16, 16, [200, 120, 60, 255]), flat(3, 3, [0, 0, 0, 255]),
      flat(5, 4, [255, 0, 0, 255]), flat(6, 6, [50, 60, 70, 0]), noise(1, 1, 23),
    ];
    for (const target of targets()) {
      for (const reference of references()) {
        const label = `match ${target.width}x${target.height} -> ${reference.width}x${reference.height} ${fnv(reference.data)}`;
        const js = jsOnly(() => matchColor(target, reference)).data;
        compareCell(js, () => matchColor(target, reference).data, label, 1);
      }
    }
    const big = noise(300, 200, 31), bigRef = edge(320, 240, 45, 32);
    compareCell(jsOnly(() => matchColor(big, bigRef)).data, () => matchColor(big, bigRef).data, 'match 300x200', 1);
    compareCell(jsOnly(() => matchColor(bigRef, big)).data, () => matchColor(bigRef, big).data, 'match 320x240', 1);
    console.info(`matchColor parity: ${totals.cells} cells, ${totals.differing} of ${totals.bytes} bytes differ, worst mean ${totals.worstMean.toExponential(2)}`);
  });

  it('keeps parity within 1/255 on high-gain, near-EPS std, extreme-exponent and transparent-prefix cases', async () => {
    resetFiltersWasmForTests();
    expect(await loadFiltersWasm()).toBe(true);
    const refNoise = noise(64, 48, 71);

    // Near-EPS std: flat body with one slightly perturbed pixel (std ~ 1e-4) matched to high-contrast noise.
    const nearEps = flat(64, 48, [120, 120, 120, 255]);
    nearEps.data[0] = 123;
    compareCell(jsOnly(() => matchColor(nearEps, refNoise)).data, () => matchColor(nearEps, refNoise).data, 'match near-EPS std', 1);

    // High gain (k > 32): very narrow luminance spread matched to full-range noise.
    const lowVar = flat(64, 48, [100, 100, 100, 255]);
    for (let i = 0; i < lowVar.data.length; i += 8) {
      lowVar.data[i] = 101;
      lowVar.data[i + 1] = 101;
      lowVar.data[i + 2] = 101;
    }
    compareCell(jsOnly(() => matchColor(lowVar, refNoise)).data, () => matchColor(lowVar, refNoise).data, 'match high-gain', 1);

    // Extreme-exponent pixel within normal overall gain (hits per-block f64 exponent fallback in f32x4 loop).
    const outlier = flat(64, 48, [128, 128, 128, 255]);
    for (let i = 0; i < outlier.data.length; i += 16) {
      outlier.data[i] = 135;
      outlier.data[i + 1] = 122;
      outlier.data[i + 2] = 130;
    }
    outlier.data.set([255, 0, 0, 255], 0);
    outlier.data.set([0, 255, 255, 255], 4);
    outlier.data.set([0, 0, 0, 255], 8);
    outlier.data.set([255, 255, 255, 255], 12);
    compareCell(jsOnly(() => matchColor(outlier, refNoise)).data, () => matchColor(outlier, refNoise).data, 'match outlier exponents', 1);

    // Transparent garbage prefix followed by flat visible pixels (exercises first-visible shift anchor).
    const transPrefix = flat(48, 32, [180, 90, 45, 255]);
    for (let i = 0; i < 48 * 8 * 4; i += 4) {
      transPrefix.data.set([(i * 13) & 255, (i * 29) & 255, 255, 0], i);
    }
    compareCell(jsOnly(() => matchColor(transPrefix, refNoise)).data, () => matchColor(transPrefix, refNoise).data, 'match transparent prefix', 1);

    // Unaligned lengths (n % 4 in {1, 2, 3}) with mixed alpha.
    for (const [w, h] of [[17, 1], [19, 1], [23, 3], [5, 5]] as const) {
      const t = noise(w, h, 80 + w);
      const r = noise(w + 2, h + 1, 90 + w);
      compareCell(jsOnly(() => matchColor(t, r)).data, () => matchColor(t, r).data, `match unaligned ${w}x${h}`, 1);
    }
  });

  it('streams without a per-pixel f64 target cache (bounded peak WASM memory) and skips redundant JS pre-copy', async () => {
    const mod = new WebAssembly.Module(await wasmBytes());
    const inst = new WebAssembly.Instance(mod, {});
    const ex = inst.exports as {
      memory: WebAssembly.Memory;
      alloc(len: number): number;
      free(ptr: number, len: number): void;
      match_color_rgba(src: number, dst: number, w: number, h: number, ref: number, rw: number, rh: number): number;
    };
    const w = 1000, h = 1000; // 1 MP -> 3 I/O buffers = 12 MB; old 24 B/px f64 cache would add 24 MB (> 36 MB peak).
    const len = w * h * 4;
    const src = ex.alloc(len);
    const dst = ex.alloc(len);
    const ref = ex.alloc(len);
    expect(src).toBeGreaterThan(0);
    expect(dst).toBeGreaterThan(0);
    expect(ref).toBeGreaterThan(0);
    new Uint8Array(ex.memory.buffer, src, len).fill(128);
    new Uint8Array(ex.memory.buffer, ref, len).fill(200);
    expect(ex.match_color_rgba(src, dst, w, h, ref, w, h)).toBe(0);
    // Streaming allocates 0 bytes of internal per-pixel cache: peak linear memory stays well under 20 MiB (vs >36 MiB cached).
    expect(ex.memory.buffer.byteLength).toBeLessThan(20 * 1024 * 1024);
    ex.free(src, len);
    ex.free(dst, len);
    ex.free(ref, len);

    // matchColor() defers `new Uint8ClampedArray(data)` until the JS fallback path.
    resetFiltersWasmForTests();
    expect(await loadFiltersWasm()).toBe(true);
    const target = noise(32, 24, 91), reference = noise(32, 24, 92);
    const realCtor = globalThis.Uint8ClampedArray;
    let copyCalls = 0;
    globalThis.Uint8ClampedArray = new Proxy(realCtor, {
      construct(ctor, args, newTarget) {
        if (args[0] === target.data) copyCalls += 1;
        return Reflect.construct(ctor, args, newTarget) as Uint8ClampedArray;
      },
    });
    try {
      const before = filtersWasmCallCount();
      matchColor(target, reference);
      expect(filtersWasmCallCount()).toBe(before + 1);
      expect(copyCalls).toBe(0);
    } finally {
      globalThis.Uint8ClampedArray = realCtor;
    }
  });

  it('keeps the LUT export (createMatchColorCube) and a non-default scratch bound on JS', async () => {
    resetFiltersWasmForTests();
    expect(await loadFiltersWasm()).toBe(true);
    const target = edge(48, 40, 45, 41), reference = noise(40, 30, 42);
    const before = filtersWasmCallCount();
    const cube = createMatchColorCube(target, reference, 'Matched');
    const jsCube = jsOnly(() => createMatchColorCube(target, reference, 'Matched'));
    expect(Array.from(cube.data)).toEqual(Array.from(jsCube.data));
    const streamed = matchColor(target, reference, 0);
    expect(Array.from(streamed.data)).toEqual(Array.from(jsOnly(() => matchColor(target, reference)).data));
    expect(filtersWasmCallCount()).toBe(before);
  });
});

describe('Superpixel Mosaic and Match Color: fallback and session latch', () => {
  const ref = edge(37, 29, 0, 5, false);
  const cases: Array<[string, () => Uint8ClampedArray]> = [
    ['slic defaults', () => slicMosaic(noise(64, 48, 1)).data],
    ['slic max', () => slicMosaic(edge(37, 29, 45, 2), { regionSize: 8, compactness: 40, iterations: 20 }).data],
    ['match edge->noise', () => matchColor(edge(48, 40, 45, 3), noise(32, 24, 4)).data],
    ['match flat ref', () => matchColor(noise(40, 30, 6), flat(8, 8, [200, 120, 60, 255])).data],
    ['match opaque edge', () => matchColor(noise(33, 17, 7), ref).data],
  ];
  // FNV-1a of main's (pre-WASM, 53b642cce7) slicMosaic / matchColor output on these inputs.
  const mainDigests = ['5b8a2d93', '10f1528e', 'ec1e06a5', '4d76e4b8', '3a3ac996'];

  it('runs JS, byte-identical to main, when the module is unavailable or disabled', async () => {
    resetFiltersWasmForTests(async () => { throw new Error('offline'); });
    expect(await loadFiltersWasm()).toBe(false);
    expect(cases.map(([, f]) => fnv(f()))).toEqual(mainDigests);
    expect(filtersWasmCallCount()).toBe(0);
    resetFiltersWasmForTests();
    expect(cases.map(([, f]) => fnv(jsOnly(f)))).toEqual(mainDigests);
  });

  it('Match Color latches its path at the first call of the session; SLIC (same bytes) switches once ready', async () => {
    const target = noise(32, 24, 9), reference = edge(20, 16, 45, 10);
    resetFiltersWasmForTests(wasmBytes);
    const first = matchColor(target, reference);
    expect(await loadFiltersWasm()).toBe(true);
    expect(fnv(matchColor(target, reference).data)).toBe(fnv(first.data));
    expect(filtersWasmCallCount()).toBe(0);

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

  it('a trap keeps Match Color on JS for the rest of the session (same input, same bytes)', async () => {
    resetFiltersWasmForTests(wasmBytes);
    const real = WebAssembly.instantiate.bind(WebAssembly) as (m: WebAssembly.Module, i: object) => Promise<WebAssembly.Instance>;
    const spy = vi.spyOn(WebAssembly, 'instantiate').mockImplementationOnce((async (m: WebAssembly.Module) => {
      const inst = await real(m, {});
      return { exports: { ...inst.exports, match_color_rgba: () => { throw new WebAssembly.RuntimeError('unreachable'); } } };
    }) as unknown as typeof WebAssembly.instantiate);
    try {
      expect(await loadFiltersWasm()).toBe(true);
      const target = noise(32, 24, 5), reference = edge(20, 16, 0, 6);
      const first = matchColor(target, reference);
      const second = matchColor(target, reference);
      expect(fnv(second.data)).toBe(fnv(first.data));
      expect(fnv(first.data)).toBe(fnv(jsOnly(() => matchColor(target, reference)).data));
      expect(filtersWasmCallCount()).toBe(0);
      slicMosaic(target);
      expect(filtersWasmCallCount()).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('whole-layer worker: first Superpixel Mosaic and Match Color run in WASM (rule 12)', () => {
  const identity = { requestId: 1, generation: 0, documentId: 'doc-a', layerId: 'layer-1', revision: 1 };
  const w = 64, h = 48;
  const pixels = edge(w, h, 45, 21).data;
  const reference = noise(40, 30, 22).data;

  it.each([
    ['superpixelMosaic', 0, (): Record<string, unknown> => ({
      kind: 'run', method: 'superpixelMosaic', params: { regionSize: 8, compactness: 12, iterations: 10 },
      width: w, height: h, pixels: pixels.slice().buffer, identity,
    })],
    ['match-color', 1, (): Record<string, unknown> => ({
      kind: 'match-color', width: w, height: h, pixels: pixels.slice().buffer,
      referenceWidth: 40, referenceHeight: 30, referencePixels: reference.slice().buffer, identity,
    })],
  ] as const)('preloads the module for %s and replies within %i/255 of the JS kernel', async (key, tol, request) => {
    vi.resetModules();
    const jsRef = await import('./filtersWasm');
    jsRef.setFiltersWasmEnabled(false);
    let expected: Uint8ClampedArray;
    if (key === 'superpixelMosaic') {
      const { WHOLE_LAYER_FILTERS } = await import('@/ui/canvas/pixelOps/wholeLayerFilterRegistry');
      expected = WHOLE_LAYER_FILTERS.superpixelMosaic.process(
        { width: w, height: h, data: pixels.slice() }, { regionSize: 8, compactness: 12, iterations: 10 },
      ).data;
    } else {
      const mc = await import('@/lib/matchColor');
      expected = mc.matchColor({ width: w, height: h, data: pixels.slice() }, { width: 40, height: 30, data: reference.slice() }).data;
    }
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
      // Async source, as a worker's fetch: without the preload the first call would run (and, for Match Color, latch) JS.
      wasm.resetFiltersWasmForTests(async () => { loads += 1; await new Promise((r) => setTimeout(r, 5)); return bytes; });
      await import('@/ui/canvas/pixelOps/wholeLayerFilter.worker');
      deliver(request());
      for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0));
      expect(loads).toBe(1);
      expect(wasm.filtersWasmCallCount()).toBe(1);
      expect(posted[0]?.kind).toBe('ok');
      const out = new Uint8ClampedArray(posted[0]!.pixels as ArrayBuffer);
      for (let i = 0; i < out.length; i += 1) {
        expect(Math.abs(out[i]! - expected[i]!)).toBeLessThanOrEqual(i % 4 === 3 ? 0 : tol);
      }
    } finally {
      if (originalAdd === undefined) delete scope.addEventListener; else scope.addEventListener = originalAdd;
      if (originalPost === undefined) delete scope.postMessage; else scope.postMessage = originalPost;
    }
  });
});
