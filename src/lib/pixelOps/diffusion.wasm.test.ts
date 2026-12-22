import { readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { anisotropicDiffusion, type AnisotropicOptions } from './anisotropic';
import {
  filtersWasmCallCount,
  loadFiltersWasm,
  resetFiltersWasmForTests,
  setFiltersWasmEnabled,
} from './filtersWasm';
import type { RgbaImage } from './rgbaImage';
import { totalVariationDenoise, type TVOptions } from './totalVariation';

/**
 * Filters > TV Denoise (`totalVariationDenoise`, native/filters-wasm `tv_rgba`) and Edge-Preserving Smooth
 * (`anisotropicDiffusion`, `anisotropic_rgba`) against their JS references. The TV port does f32 arithmetic where
 * JS does f64 between Float32Array stores, so its bar is every byte within 1/255 and a mean byte distance under
 * 1e-3 per cell, alpha exact. The diffusion port keeps JS's f64 arithmetic and JS's own conductance table, so its
 * bar is the same bytes (in f32 it was not: at kappa 1 values settle a hair under x.5 and an f32 rounding flips
 * them, mean 2e-3 on a 48x40 edge). Synthetic pixels only: seeded noise, hard edges at 0/45/90 degrees, a flat
 * field, alpha holes, 2x2 and 1xN frames, min/default/max of every dialog parameter.
 */

function noise(width: number, height: number, seed: number): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  let s = seed >>> 0;
  for (let i = 0; i < data.length; i += 1) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; data[i] = s >>> 24; }
  for (let i = 3; i < data.length; i += 4) data[i] = data[i]! < 26 ? 0 : data[i]! < 64 ? data[i]! : 255;
  return { width, height, data };
}

/** A hard two-colour edge at `angle` degrees with mild seeded noise and a few transparent holes. */
function edge(width: number, height: number, angle: number, seed: number): RgbaImage {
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
      data[i + 3] = (x * 7 + y * 13) % 23 === 0 ? 0 : 255;
    }
  }
  return { width, height, data };
}

function flat(width: number, height: number): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([90, 140, 200, 255], i);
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

type Filter = (img: RgbaImage) => RgbaImage;
const totals = { bytes: 0, differing: 0, cells: 0, worstMean: 0 };

/** One cell: JS, then WASM (which must run: rule 12); alpha and alpha-0 RGB exact, every byte within 1, mean < 1e-3. */
function compareCell(img: RgbaImage, filter: Filter, label: string, exact = false): void {
  const js = jsOnly(() => filter(img));
  const before = filtersWasmCallCount();
  const wasm = filter(img);
  const small = img.width < 2 || img.height < 2;
  // Frames under 2x2 are returned unchanged before either path runs.
  expect(filtersWasmCallCount(), `WASM path for ${label}`).toBe(before + (small ? 0 : 1));
  let max = 0, sum = 0;
  for (let i = 0; i < js.data.length; i += 1) {
    const d = Math.abs(js.data[i]! - wasm.data[i]!);
    if (i % 4 === 3) expect(d, `alpha changed at ${i} for ${label}`).toBe(0);
    if (img.data[i - (i % 4) + 3] === 0) expect(wasm.data[i], `alpha-0 byte rewritten at ${i} for ${label}`).toBe(img.data[i]);
    if (d > max) max = d;
    sum += d;
    if (d) totals.differing += 1;
  }
  const mean = sum / js.data.length;
  totals.bytes += js.data.length;
  totals.cells += 1;
  totals.worstMean = Math.max(totals.worstMean, mean);
  expect(max, `max diff for ${label}`).toBeLessThanOrEqual(exact ? 0 : 1);
  expect(mean, `mean diff for ${label}`).toBeLessThan(1e-3);
}

const frames = (): RgbaImage[] => [
  noise(2, 2, 1), noise(1, 9, 2), noise(9, 1, 3), noise(2, 13, 4), noise(13, 2, 5), noise(3, 7, 6),
  noise(64, 48, 7), flat(40, 30), edge(48, 40, 0, 8), edge(48, 40, 45, 9), edge(48, 40, 90, 10),
];

afterEach(() => {
  resetFiltersWasmForTests();
  totals.bytes = 0; totals.differing = 0; totals.cells = 0; totals.worstMean = 0;
});

describe('totalVariationDenoise WASM path', () => {
  it('stays within 1/255 (mean < 1e-3) of JS across frames, lambda, iterations and alpha holes', { timeout: 240_000 }, async () => {
    resetFiltersWasmForTests();
    expect(await loadFiltersWasm()).toBe(true);
    for (const img of frames()) {
      for (const lambda of [1, 14, 50]) {
        for (const iterations of [5, 40, 80]) {
          const o: TVOptions = { lambda, iterations };
          compareCell(img, (i) => totalVariationDenoise(i, o), `tv ${img.width}x${img.height} ${JSON.stringify(o)}`);
        }
      }
    }
    compareCell(noise(300, 200, 11), (i) => totalVariationDenoise(i), 'tv 300x200 defaults');
    compareCell(edge(320, 240, 45, 12), (i) => totalVariationDenoise(i, { lambda: 50, iterations: 80 }), 'tv 320x240 max');
    console.info(`tv parity: ${totals.cells} cells, ${totals.differing} of ${totals.bytes} bytes differ, worst mean ${totals.worstMean.toExponential(2)}`);
  });
});

describe('anisotropicDiffusion WASM path', () => {
  it('gives the JS bytes across frames, iterations, kappa, lambda and alpha holes', { timeout: 240_000 }, async () => {
    resetFiltersWasmForTests();
    expect(await loadFiltersWasm()).toBe(true);
    for (const img of frames()) {
      for (const iterations of [1, 15, 30]) {
        for (const kappa of [1, 20, 100]) {
          for (const lambda of [0.05, 0.2, 0.25]) {
            const o: AnisotropicOptions = { iterations, kappa, lambda };
            compareCell(img, (i) => anisotropicDiffusion(i, o), `aniso ${img.width}x${img.height} ${JSON.stringify(o)}`, true);
          }
        }
      }
    }
    compareCell(noise(300, 200, 11), (i) => anisotropicDiffusion(i), 'aniso 300x200 defaults', true);
    compareCell(edge(320, 240, 45, 12), (i) => anisotropicDiffusion(i, { iterations: 30, kappa: 100, lambda: 0.25 }), 'aniso 320x240 max', true);
    compareCell(flat(301, 7), (i) => anisotropicDiffusion(i, { iterations: 30, kappa: 1, lambda: 0.25 }), 'aniso 301x7 opaque', true);
    compareCell(edge(257, 33, 90, 14), (i) => anisotropicDiffusion(i, { iterations: 3 }), 'aniso 257x33', true);
    console.info(`aniso parity: ${totals.cells} cells, ${totals.differing} of ${totals.bytes} bytes differ, worst mean ${totals.worstMean.toExponential(2)}`);
  });
});

describe('TV and anisotropic: fallback and session latch', () => {
  const cases: Array<[string, Filter, RgbaImage]> = [
    ['tv defaults', (i) => totalVariationDenoise(i), noise(64, 48, 1)],
    ['tv max', (i) => totalVariationDenoise(i, { lambda: 50, iterations: 80 }), edge(37, 29, 45, 2)],
    ['aniso defaults', (i) => anisotropicDiffusion(i), noise(64, 48, 1)],
    ['aniso extremes', (i) => anisotropicDiffusion(i, { iterations: 30, kappa: 1, lambda: 0.25 }), edge(37, 29, 90, 3)],
  ];
  // FNV-1a of main's (pre-WASM) totalVariationDenoise / anisotropicDiffusion output on these inputs.
  const mainDigests = ['7c999882', '5bfb23b9', 'c994b701', '606ae38f'];

  it('runs JS, byte-identical to main, when the module is unavailable or disabled', async () => {
    resetFiltersWasmForTests(async () => { throw new Error('offline'); });
    expect(await loadFiltersWasm()).toBe(false);
    expect(cases.map(([, f, img]) => fnv(f(img).data))).toEqual(mainDigests);
    expect(filtersWasmCallCount()).toBe(0);
    resetFiltersWasmForTests();
    expect(cases.map(([, f, img]) => fnv(jsOnly(() => f(img)).data))).toEqual(mainDigests);
  });

  it('latches each path at the first call of the session; out-of-range parameters run JS', async () => {
    const browserLike = async () => new Uint8Array(await readFile(new URL('../../../native/filters-wasm/filters.wasm', import.meta.url)));
    const img = noise(32, 24, 9);
    for (const f of [(i: RgbaImage) => totalVariationDenoise(i), (i: RgbaImage) => anisotropicDiffusion(i)]) {
      resetFiltersWasmForTests(browserLike);
      const first = f(img);
      expect(await loadFiltersWasm()).toBe(true);
      expect(fnv(f(img).data)).toBe(fnv(first.data));
      expect(filtersWasmCallCount()).toBe(0);
    }
    resetFiltersWasmForTests(browserLike);
    expect(await loadFiltersWasm()).toBe(true);
    totalVariationDenoise(img);
    anisotropicDiffusion(img);
    expect(filtersWasmCallCount()).toBe(2);
    totalVariationDenoise(img, { lambda: Number.POSITIVE_INFINITY });
    totalVariationDenoise(img, { iterations: 5000 });
    anisotropicDiffusion(img, { iterations: 5000 });
    expect(filtersWasmCallCount()).toBe(2);
  });

  it('a trap keeps the op on JS for the rest of the session (same input, same bytes)', async () => {
    resetFiltersWasmForTests(async () => new Uint8Array(await readFile(new URL('../../../native/filters-wasm/filters.wasm', import.meta.url))));
    const real = WebAssembly.instantiate.bind(WebAssembly) as (m: WebAssembly.Module, i: object) => Promise<WebAssembly.Instance>;
    const spy = vi.spyOn(WebAssembly, 'instantiate').mockImplementationOnce((async (m: WebAssembly.Module) => {
      const inst = await real(m, {});
      return { exports: { ...inst.exports, tv_rgba: () => { throw new WebAssembly.RuntimeError('unreachable'); } } };
    }) as unknown as typeof WebAssembly.instantiate);
    try {
      expect(await loadFiltersWasm()).toBe(true);
      const img = noise(32, 24, 5);
      const first = totalVariationDenoise(img);
      const second = totalVariationDenoise(img);
      expect(fnv(second.data)).toBe(fnv(first.data));
      expect(fnv(first.data)).toBe(fnv(jsOnly(() => totalVariationDenoise(img)).data));
      expect(filtersWasmCallCount()).toBe(0);
      anisotropicDiffusion(img);
      expect(filtersWasmCallCount()).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('whole-layer worker: first TV Denoise and Anisotropic Smooth run in WASM (rule 12)', () => {
  it.each([
    ['tvDenoise', { lambda: 14, iterations: 40 }],
    ['anisotropicSmooth', { iterations: 15, kappa: 20, lambda: 0.2 }],
  ] as const)('preloads the module for %s and replies within 1/255 of the JS kernel', async (method, params) => {
    const w = 64, h = 48;
    const pixels = edge(w, h, 45, 21).data;
    vi.resetModules();
    const ref = await import('./filtersWasm');
    ref.setFiltersWasmEnabled(false);
    const { WHOLE_LAYER_FILTERS } = await import('@/ui/canvas/pixelOps/wholeLayerFilterRegistry');
    const expected = WHOLE_LAYER_FILTERS[method].process({ width: w, height: h, data: pixels.slice() }, params).data;
    ref.setFiltersWasmEnabled(true);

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
      const bytes = new Uint8Array(await readFile(new URL('../../../native/filters-wasm/filters.wasm', import.meta.url)));
      let loads = 0;
      // Async source, as a worker's fetch: without the preload the first call would latch JS.
      wasm.resetFiltersWasmForTests(async () => { loads += 1; await new Promise((r) => setTimeout(r, 5)); return bytes; });
      await import('@/ui/canvas/pixelOps/wholeLayerFilter.worker');
      deliver({
        kind: 'run', method, params, width: w, height: h, pixels: pixels.slice().buffer,
        identity: { requestId: 1, generation: 0, documentId: 'doc-a', layerId: 'layer-1', revision: 1 },
      });
      for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0));
      expect(loads).toBe(1);
      expect(wasm.filtersWasmCallCount()).toBe(1);
      expect(posted[0]?.kind).toBe('ok');
      const out = new Uint8ClampedArray(posted[0]!.pixels as ArrayBuffer);
      for (let i = 0; i < out.length; i += 1) {
        expect(Math.abs(out[i]! - expected[i]!)).toBeLessThanOrEqual(i % 4 === 3 ? 0 : 1);
      }
    } finally {
      if (originalAdd === undefined) delete scope.addEventListener; else scope.addEventListener = originalAdd;
      if (originalPost === undefined) delete scope.postMessage; else scope.postMessage = originalPost;
    }
  });
});
