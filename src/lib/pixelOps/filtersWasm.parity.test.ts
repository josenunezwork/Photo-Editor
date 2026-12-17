import { readFile } from 'node:fs/promises';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  FILTERS_WASM_MAX_PIXELS,
  filtersWasmCallCount,
  loadFiltersWasm,
  medianFilterWasm,
  multiScaleRetinexWasm,
  resetFiltersWasmForTests,
  resizeExportPixelsWasm,
  setFiltersWasmEnabled,
} from './filtersWasm';
import { medianFilter } from './median';
import { multiScaleRetinex, type RetinexOptions } from './retinex';
import { resizeExportPixels } from '@/lib/export/resize';
import { srgbToLinearChannel } from '@/lib/color/color';
import type { RgbaImage } from './rgbaImage';

type AlphaKind = 'opaque' | 'holes' | 'ramp';

function synthetic(width: number, height: number, alpha: AlphaKind, seed = 1): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  let s = seed >>> 0;
  const next = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 24;
  for (let p = 0; p < width * height; p += 1) {
    const x = p % width, y = Math.floor(p / width), i = p * 4;
    // Smooth gradients plus noise and a hard edge, so medians tie and surrounds vary.
    data[i] = ((x * 255) / Math.max(1, width - 1) + (next() & 31)) & 255;
    data[i + 1] = x > width / 2 ? 230 - (next() & 15) : 20 + (next() & 15);
    data[i + 2] = next();
    data[i + 3] = alpha === 'opaque' ? 255 : alpha === 'holes' ? (next() < 40 ? 0 : 255) : (x + y * 3) % 7 === 0 ? 0 : next();
  }
  return { width, height, data };
}

function sameBytes(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function jsOnly<T>(run: () => T): T {
  setFiltersWasmEnabled(false);
  try { return run(); } finally { setFiltersWasmEnabled(true); }
}

/** The real module behind an async-only source: how a browser sees it (no synchronous read). */
const browserLikeSource = async () => new Uint8Array(await readFile(new URL('../../../native/filters-wasm/filters.wasm', import.meta.url)));

function noise(width: number, height: number, seed: number): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(width * height * 4);
  let s = seed;
  for (let i = 0; i < data.length; i += 1) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; data[i] = s >>> 24; }
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { width, height, data };
}

function stats(a: ArrayLike<number>, b: ArrayLike<number>) {
  let max = 0, sum = 0, count = 0, alphaMax = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = Math.abs(a[i]! - b[i]!);
    if (i % 4 === 3) alphaMax = Math.max(alphaMax, d);
    else { max = Math.max(max, d); sum += d; count += 1; }
  }
  return { max, mean: count ? sum / count : 0, alphaMax };
}

const SIZES: Array<[number, number]> = [[1, 7], [7, 1], [2, 2], [3, 3], [5, 4], [9, 2], [17, 13], [64, 31], [129, 65]];

beforeAll(async () => {
  resetFiltersWasmForTests();
  expect(await loadFiltersWasm()).toBe(true);
});

afterEach(async () => {
  setFiltersWasmEnabled(true);
  await loadFiltersWasm();
});

describe('filters.wasm median', () => {
  it('is byte-identical to the JS histogram median at every size, alpha kind and radius 1-5', async () => {
    let compared = 0;
    for (const [w, h] of SIZES) {
      for (const kind of ['opaque', 'holes', 'ramp'] as const) {
        const img = synthetic(w, h, kind, w * 31 + h);
        for (let radius = 1; radius <= 5; radius += 1) {
          await loadFiltersWasm();
          const expected = jsOnly(() => medianFilter(img, { radius }));
          const actual = medianFilterWasm(img.data, w, h, radius);
          expect(actual, `${w}x${h} ${kind} r${radius}`).not.toBeNull();
          expect(sameBytes(actual!, expected.data), `${w}x${h} ${kind} r${radius}`).toBe(true);
          compared += 1;
        }
      }
    }
    expect(compared).toBe(SIZES.length * 3 * 5);
  });

  it('medianFilter reaches the WASM path at radius 1 and keeps radius 2+ in JS', async () => {
    const img = synthetic(64, 40, 'holes', 5);
    const before = filtersWasmCallCount();
    const viaWasm = medianFilter(img);
    expect(filtersWasmCallCount()).toBe(before + 1);
    expect(sameBytes(viaWasm.data, jsOnly(() => medianFilter(img)).data)).toBe(true);
    medianFilter(img, { radius: 3 });
    expect(filtersWasmCallCount()).toBe(before + 1);
  });
});

describe('filters.wasm retinex', () => {
  const OPTIONS: RetinexOptions[] = [{}, { scales: [3, 9], alpha: 60, beta: 20, clip: 3 }, { scales: [250], clip: 0 }];
  it('stays within 2/255 max and 0.5/255 mean of the JS retinex', async () => {
    const report: string[] = [];
    for (const [w, h] of [[2, 2], [3, 5], [64, 48], [200, 150]] as const) {
      for (const kind of ['opaque', 'holes', 'ramp'] as const) {
        const img = synthetic(w, h, kind, w + h * 7);
        for (const options of OPTIONS) {
          await loadFiltersWasm();
          const before = filtersWasmCallCount();
          const actual = multiScaleRetinex(img, options);
          expect(filtersWasmCallCount(), `${w}x${h} ${kind}`).toBe(before + 1);
          const expected = jsOnly(() => multiScaleRetinex(img, options));
          const d = stats(actual.data, expected.data);
          report.push(`${w}x${h} ${kind} max=${d.max} mean=${d.mean.toFixed(4)}`);
          expect(d.max, report.at(-1)).toBeLessThanOrEqual(2);
          expect(d.mean, report.at(-1)).toBeLessThanOrEqual(0.5);
          expect(d.alphaMax, report.at(-1)).toBe(0);
        }
      }
    }
  });
});

describe('filters.wasm export resize', () => {
  const CASES: Array<[number, number, number, number]> = [[640, 480, 200, 150], [97, 61, 13, 40], [31, 17, 120, 70], [1, 9, 3, 2], [300, 200, 300, 199], [50, 50, 1, 1]];
  it('stays within 1/255 of the JS resize, with alpha exact on opaque images', async () => {
    for (const [sw, sh, tw, th] of CASES) {
      for (const kind of ['opaque', 'holes', 'ramp'] as const) {
        const img = synthetic(sw, sh, kind, sw * 3 + sh);
        const source = { width: sw, height: sh, data: new Uint8Array(img.data.buffer) };
        await loadFiltersWasm();
        const before = filtersWasmCallCount();
        const actual = resizeExportPixels(source, tw, th);
        expect(filtersWasmCallCount()).toBe(before + 1);
        const expected = jsOnly(() => resizeExportPixels(source, tw, th));
        const d = stats(actual.data, expected.data);
        const label = `${sw}x${sh}->${tw}x${th} ${kind} max=${d.max} mean=${d.mean.toFixed(4)} alpha=${d.alphaMax}`;
        expect(d.max, label).toBeLessThanOrEqual(1);
        expect(d.alphaMax, label).toBeLessThanOrEqual(kind === 'opaque' ? 0 : 1);
      }
    }
  });

  it('banded resize_rgba_band is bit-identical to single-pass resize_rgba across shrink, enlarge, and alpha modes', async () => {
    const tables = new Float32Array(511);
    for (let k = 0; k < 256; k += 1) tables[k] = srgbToLinearChannel(k / 255);
    for (let k = 1; k < 256; k += 1) tables[255 + k] = srgbToLinearChannel((k - 0.5) / 255);
    for (const [sw, sh, tw, th] of CASES) {
      for (const kind of ['opaque', 'holes', 'ramp'] as const) {
        const img = synthetic(sw, sh, kind, sw * 5 + sh);
        const source = { width: sw, height: sh, data: new Uint8Array(img.data.buffer) };
        await loadFiltersWasm();
        const full = resizeExportPixels(source, tw, th);
        const before = filtersWasmCallCount();
        const banded = resizeExportPixelsWasm(source.data, sw, sh, tw, th, tables, 12_000);
        expect(banded, `${sw}x${sh}->${tw}x${th} ${kind}`).not.toBeNull();
        expect(filtersWasmCallCount()).toBe(before + 1);
        expect(sameBytes(banded!, full.data), `${sw}x${sh}->${tw}x${th} ${kind} banded vs full`).toBe(true);
      }
    }
    // Single-row bands (maxBandPixels = 1) stress every output row boundary for both shrink and enlarge.
    for (const [sw, sh, tw, th] of [[64, 48, 17, 13], [17, 13, 64, 48]] as const) {
      const img = synthetic(sw, sh, 'ramp', sw * 11 + th);
      const source = { width: sw, height: sh, data: new Uint8Array(img.data.buffer) };
      const full = resizeExportPixels(source, tw, th);
      const rowBanded = resizeExportPixelsWasm(source.data, sw, sh, tw, th, tables, 1);
      expect(rowBanded).not.toBeNull();
      expect(sameBytes(rowBanded!, full.data)).toBe(true);
    }
  });

  it('resizes >40 MP (48 MP 8000x6000) rasters in WASM row bands within 1/255 of JS', async () => {
    const sw = 8000, sh = 6000, tw = 2000, th = 1500;
    const data = new Uint8Array(sw * sh * 4);
    for (let y = 0; y < sh; y += 1) {
      const base = y * sw * 4;
      const gy = ((y * 255) / (sh - 1)) | 0;
      for (let x = 0; x < sw; x += 1) {
        const i = base + x * 4;
        data[i] = ((x * 255) / (sw - 1)) | 0;
        data[i + 1] = gy;
        data[i + 2] = (x ^ y) & 255;
        data[i + 3] = 255;
      }
    }
    const source = { width: sw, height: sh, data };
    await loadFiltersWasm();
    const before = filtersWasmCallCount();
    const actual = resizeExportPixels(source, tw, th);
    expect(filtersWasmCallCount()).toBe(before + 1);
    const expected = jsOnly(() => resizeExportPixels(source, tw, th));
    const d = stats(actual.data, expected.data);
    expect(d.max).toBeLessThanOrEqual(1);
    expect(d.alphaMax).toBe(0);
  }, 120_000);
});

describe('filters.wasm loader', () => {
  it('runs the JS path when forced off', () => {
    const img = synthetic(40, 30, 'opaque', 9);
    const before = filtersWasmCallCount();
    setFiltersWasmEnabled(false);
    expect(medianFilterWasm(img.data, 40, 30, 1)).toBeNull();
    const out = medianFilter(img);
    multiScaleRetinex(img);
    resizeExportPixels({ width: 40, height: 30, data: new Uint8Array(img.data.buffer) }, 20, 15);
    expect(filtersWasmCallCount()).toBe(before);
    expect(out.data).toHaveLength(img.data.length);
  });

  it('refuses images over the pixel cap without allocating', () => {
    expect(medianFilterWasm(new Uint8ClampedArray(4), FILTERS_WASM_MAX_PIXELS + 1, 1, 1)).toBeNull();
    expect(multiScaleRetinexWasm(new Uint8ClampedArray(4), FILTERS_WASM_MAX_PIXELS + 1, 1, [15], 125, 46, 1)).toBeNull();
    expect(resizeExportPixelsWasm(new Uint8Array(4), FILTERS_WASM_MAX_PIXELS + 1, 1, 1, 1, new Float32Array(511))).toBeNull();
  });

  it('falls back to JS on the first call before the module is ready, then uses it', async () => {
    resetFiltersWasmForTests(browserLikeSource);
    const img = synthetic(30, 20, 'opaque', 3);
    expect(medianFilterWasm(img.data, 30, 20, 1)).toBeNull();
    expect(medianFilter(img).data).toHaveLength(img.data.length);
    expect(await loadFiltersWasm()).toBe(true);
    expect(medianFilterWasm(img.data, 30, 20, 1)).not.toBeNull();
  });

  it.each([
    ['bytes that are not wasm', () => Promise.resolve(new Uint8Array([1, 2, 3, 4]))],
    ['a valid module without the filter exports', () => Promise.resolve(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))],
    ['a source that throws', () => Promise.reject(new Error('missing file'))],
  ])('refuses %s and keeps the JS path', async (_label, source) => {
    resetFiltersWasmForTests(source);
    expect(await loadFiltersWasm()).toBe(false);
    const img = synthetic(30, 20, 'holes', 4);
    expect(medianFilterWasm(img.data, 30, 20, 1)).toBeNull();
    const out = medianFilter(img);
    setFiltersWasmEnabled(false);
    expect(sameBytes(out.data, medianFilter(img).data)).toBe(true);
    resetFiltersWasmForTests();
    expect(await loadFiltersWasm()).toBe(true);
  });
});

// Review round 1: an export's bytes must not depend on what ran earlier in the session.
describe('filters.wasm session determinism', () => {
  afterEach(async () => {
    resetFiltersWasmForTests();
    expect(await loadFiltersWasm()).toBe(true);
  });

  it('Node: the first export resize of a process already runs in WASM, so a later one gives the same bytes', async () => {
    resetFiltersWasmForTests();
    const src = noise(997, 701, 12345);
    const first = resizeExportPixels(src, 300, 211);
    expect(filtersWasmCallCount()).toBe(1);
    await loadFiltersWasm();
    const second = resizeExportPixels(src, 300, 211);
    expect(filtersWasmCallCount()).toBe(2);
    expect(sameBytes(second.data, first.data)).toBe(true);
  });

  it('an export right after a large retinex (instance retired) gives the same bytes as before it', async () => {
    resetFiltersWasmForTests();
    expect(await loadFiltersWasm()).toBe(true);
    const src = noise(997, 701, 777);
    const before = resizeExportPixels(src, 300, 211);
    const big = { width: 6000, height: 4000, data: new Uint8ClampedArray(6000 * 4000 * 4).fill(200) };
    const calls = filtersWasmCallCount();
    multiScaleRetinex(big);
    expect(filtersWasmCallCount()).toBe(calls + 1);
    const after = resizeExportPixels(src, 300, 211);
    expect(filtersWasmCallCount()).toBe(calls + 2);
    expect(sameBytes(after.data, before.data)).toBe(true);
  }, 120_000);

  it('browser-like load: an op that ran JS before the module was ready stays JS for the session; exact ops switch', async () => {
    resetFiltersWasmForTests(browserLikeSource);
    const src = noise(301, 207, 99);
    const img = synthetic(64, 48, 'holes', 21);
    const firstResize = resizeExportPixels(src, 100, 69);
    const firstRetinex = multiScaleRetinex(img);
    expect(filtersWasmCallCount()).toBe(0);
    expect(await loadFiltersWasm()).toBe(true);
    expect(sameBytes(resizeExportPixels(src, 100, 69).data, firstResize.data)).toBe(true);
    expect(sameBytes(multiScaleRetinex(img).data, firstRetinex.data)).toBe(true);
    expect(filtersWasmCallCount()).toBe(0);
    // Median is bit-identical, so it takes the fast path as soon as it is there.
    medianFilter(img);
    expect(filtersWasmCallCount()).toBe(1);
  });

  it('browser-like load: a host that preloads gets WASM for every op from the first call', async () => {
    resetFiltersWasmForTests(browserLikeSource);
    expect(await loadFiltersWasm()).toBe(true);
    resizeExportPixels(noise(301, 207, 5), 100, 69);
    multiScaleRetinex(synthetic(64, 48, 'opaque', 6));
    expect(filtersWasmCallCount()).toBe(2);
  });
});

// Review round 1: a channel with one value everywhere has zero retinex signal; both paths must agree on it.
describe('filters.wasm retinex with a constant channel', () => {
  it('matches the JS retinex within 2/255 and passes the constant channel through', async () => {
    const failures: string[] = [];
    let compared = 0;
    for (const [w, h] of [[2, 2], [5, 3], [64, 48], [300, 200]] as const) {
      for (const kind of ['opaque', 'holes'] as const) {
        for (let channel = 0; channel < 3; channel += 1) {
          for (const value of [0, 1, 128, 254, 255]) {
            const img = synthetic(w, h, kind, w * 13 + h + channel + value);
            for (let p = 0; p < w * h; p += 1) img.data[p * 4 + channel] = value;
            await loadFiltersWasm();
            const before = filtersWasmCallCount();
            const actual = multiScaleRetinex(img);
            expect(filtersWasmCallCount()).toBe(before + 1);
            const expected = jsOnly(() => multiScaleRetinex(img));
            const d = stats(actual.data, expected.data);
            let kept = true;
            for (let p = 0; p < w * h; p += 1) {
              if (actual.data[p * 4 + channel] !== value || expected.data[p * 4 + channel] !== value) kept = false;
            }
            if (d.max > 2 || d.mean > 0.5 || !kept) failures.push(`${w}x${h} ${kind} ch${channel}=${value} max=${d.max} kept=${kept}`);
            compared += 1;
          }
        }
      }
    }
    expect(failures).toEqual([]);
    expect(compared).toBe(4 * 2 * 3 * 5);
  });

  it('a channel constant over the visible pixels only (hidden RGB differs) also passes through', async () => {
    const img = synthetic(64, 48, 'holes', 8);
    for (let p = 0; p < 64 * 48; p += 1) if (img.data[p * 4 + 3] !== 0) img.data[p * 4] = 255;
    await loadFiltersWasm();
    const actual = multiScaleRetinex(img);
    const expected = jsOnly(() => multiScaleRetinex(img));
    expect(stats(actual.data, expected.data).max).toBeLessThanOrEqual(2);
    expect(sameBytes(actual.data.filter((_, i) => i % 4 === 0), img.data.filter((_, i) => i % 4 === 0))).toBe(true);
  });

  it('flat and near-flat channels under partial alpha (1..254) match the JS retinex within 2/255', async () => {
    const failures: string[] = [];
    let compared = 0;
    for (const [w, h] of [[5, 3], [64, 48], [300, 200], [17, 1000]] as const) {
      for (let channel = 0; channel < 3; channel += 1) {
        for (const value of [0, 1, 37, 128, 254, 255]) {
          for (const mode of ['flat', 'near'] as const) {
            const img = synthetic(w, h, 'ramp', w * 7 + h + channel + value);
            for (let p = 0; p < w * h; p += 1) img.data[p * 4 + channel] = value;
            if (mode === 'near') {
              let q = 0;
              while (img.data[q * 4 + 3] === 0) q += 1;
              img.data[q * 4 + channel] = value === 255 ? 254 : value + 1;
            }
            await loadFiltersWasm();
            const before = filtersWasmCallCount();
            const actual = multiScaleRetinex(img);
            // A flat channel stays in WASM; a near-flat one may hand back to JS (too narrow a stretch).
            if (mode === 'flat') expect(filtersWasmCallCount()).toBe(before + 1);
            const expected = jsOnly(() => multiScaleRetinex(img));
            const d = stats(actual.data, expected.data);
            if (d.max > 2 || d.mean > 0.5) failures.push(`${w}x${h} ch${channel}=${value} ${mode} max=${d.max}`);
            if (mode === 'flat') {
              for (let p = 0; p < w * h; p += 1) {
                if (actual.data[p * 4 + channel] !== value || expected.data[p * 4 + channel] !== value) {
                  failures.push(`${w}x${h} ch${channel}=${value} flat not kept`);
                  break;
                }
              }
            }
            compared += 1;
          }
        }
      }
    }
    expect(failures).toEqual([]);
    expect(compared).toBe(4 * 3 * 6 * 2);
  }, 300_000);
});
