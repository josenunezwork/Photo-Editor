import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { canny } from './canny';
import { dehaze } from './dehaze';
import { exposureFusionWeights, fuseExposures } from './exposureFusion';
import {
  FILTERS2_WASM_MAX_PIXELS,
  FILTERS2_WASM_SHA256,
  cannyRgbaWasm,
  dehazeRgbaWasm,
  expandPlaneWasmInto,
  filters2WasmCallCount,
  gaussianBlurPlaneWasm,
  laplacian3x3Wasm,
  loadFilters2Wasm,
  pyramidAccumBandWasm,
  reducePlaneWasmInto,
  resetFilters2WasmForTests,
  setFilters2WasmEnabled,
} from './filters2Wasm';
import { focusStack } from './focusStack';
import {
  expandPlane,
  gaussianBlurPlane,
  laplacian3x3,
  reducePlane,
  type FloatPlane,
} from './imagePyramid';
import type { RgbaImage } from './rgbaImage';

type AlphaKind = 'opaque' | 'holes' | 'ramp';

const WASM_URL = new URL('../../../native/filters2-wasm/filters2.wasm', import.meta.url);
/** Real module behind an async-only source: models browser fetch (no synchronous disk read). */
const browserLikeSource = async () => new Uint8Array(await readFile(WASM_URL));

function syntheticImage(width: number, height: number, alpha: AlphaKind, seed: number): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  let s = seed >>> 0;
  const next = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 24;
  for (let p = 0; p < width * height; p += 1) {
    const x = p % width;
    const y = Math.floor(p / width);
    const i = p * 4;
    const checker = ((x >> 2) + (y >> 2)) % 2 === 0 ? 40 : 210;
    const wave = Math.round(125 + 60 * Math.sin(x * 0.17 + seed) * Math.cos(y * 0.13));
    const mix = (seed & 1) === 0 ? (x < width / 2 ? checker : wave) : (x >= width / 2 ? checker : wave);
    data[i] = Math.max(0, Math.min(255, mix + (next() & 15) - 7));
    data[i + 1] = Math.max(0, Math.min(255, ((x * 255) / Math.max(1, width - 1) + (next() & 31)) & 255));
    data[i + 2] = next();
    data[i + 3] = alpha === 'opaque'
      ? 255
      : alpha === 'holes'
        ? (x < Math.max(1, Math.floor(width / 5)) ? 0 : 255)
        : (x + y * 3) % 7 === 0 ? 0 : next();
  }
  return { width, height, data };
}

function syntheticPlane(width: number, height: number, seed: number): FloatPlane {
  const data = new Float32Array(width * height);
  let s = seed >>> 0;
  for (let p = 0; p < data.length; p += 1) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    data[p] = ((s >>> 8) / 16_777_216) * 2 - 0.5;
  }
  return { width, height, data };
}

function jsOnly<T>(run: () => T): T {
  setFilters2WasmEnabled(false);
  try {
    return run();
  } finally {
    setFilters2WasmEnabled(true);
  }
}

function maxFloatDiff(a: Float32Array, b: Float32Array): number {
  expect(a.length).toBe(b.length);
  let max = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = Math.abs(a[i] - b[i]);
    if (d > max) max = d;
  }
  return max;
}

function byteStats(a: ArrayLike<number>, b: ArrayLike<number>): { max: number; alphaMax: number } {
  expect(a.length).toBe(b.length);
  let max = 0;
  let alphaMax = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = Math.abs(a[i] - b[i]);
    if (i % 4 === 3) alphaMax = Math.max(alphaMax, d);
    else max = Math.max(max, d);
  }
  return { max, alphaMax };
}

function sameBytes(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

const SIZES: Array<[number, number]> = [
  [1, 7],
  [7, 1],
  [2, 2],
  [3, 3],
  [5, 4],
  [17, 13],
  [37, 23],
  [64, 31],
  [129, 65],
];

beforeAll(async () => {
  resetFilters2WasmForTests();
  expect(await loadFilters2Wasm()).toBe(true);
});

afterEach(async () => {
  setFilters2WasmEnabled(true);
  await loadFilters2Wasm();
});

describe('filters2.wasm digest pin', () => {
  it('matches the committed native/filters2-wasm/filters2.wasm binary sha256', async () => {
    const bytes = new Uint8Array(await readFile(WASM_URL));
    const digest = createHash('sha256').update(bytes).digest('hex');
    expect(digest).toBe(FILTERS2_WASM_SHA256);
  });
});

describe('filters2.wasm individual pyramid kernels', () => {
  it('gaussianBlurPlane matches JS within 1e-5 across edge and odd sizes', () => {
    for (const [w, h] of SIZES) {
      const plane = syntheticPlane(w, h, w * 31 + h);
      for (const sigma of [0.5, 2, 4]) {
        const before = filters2WasmCallCount();
        const actual = gaussianBlurPlane(plane, sigma);
        expect(filters2WasmCallCount(), `${w}x${h} s=${sigma}`).toBe(before + 1);
        const expected = jsOnly(() => gaussianBlurPlane(plane, sigma));
        expect(maxFloatDiff(actual.data, expected.data), `${w}x${h} s=${sigma}`).toBeLessThan(1e-5);
      }
    }
  });

  it('reducePlane matches JS within 1e-5 across edge and odd sizes', () => {
    for (const [w, h] of SIZES) {
      const plane = syntheticPlane(w, h, w * 17 + h);
      const before = filters2WasmCallCount();
      const actual = reducePlane(plane);
      expect(filters2WasmCallCount(), `${w}x${h}`).toBe(before + 1);
      const expected = jsOnly(() => reducePlane(plane));
      expect(actual.width).toBe(expected.width);
      expect(actual.height).toBe(expected.height);
      expect(maxFloatDiff(actual.data, expected.data), `${w}x${h}`).toBeLessThan(1e-5);
    }
  });

  it('expandPlane matches JS within 1e-5 for both exact-2x fast path and odd target dimensions', () => {
    const cases: Array<[number, number, number, number]> = [
      [1, 1, 1, 1],
      [1, 4, 2, 7],
      [2, 2, 4, 4],
      [5, 4, 9, 7],
      [19, 12, 37, 23],
      [32, 24, 64, 48],
      [65, 33, 129, 65],
      [16, 16, 32, 32],
    ];
    for (const [sw, sh, tw, th] of cases) {
      const plane = syntheticPlane(sw, sh, sw * 13 + th);
      const before = filters2WasmCallCount();
      const actual = expandPlane(plane, tw, th);
      expect(filters2WasmCallCount(), `${sw}x${sh}->${tw}x${th}`).toBe(before + 1);
      const expected = jsOnly(() => expandPlane(plane, tw, th));
      expect(maxFloatDiff(actual.data, expected.data), `${sw}x${sh}->${tw}x${th}`).toBeLessThan(1e-5);
    }
  });

  it('laplacian3x3 is bit-identical to JS (f64x2 accumulation preserves near-zero cancellation)', () => {
    for (const [w, h] of SIZES) {
      const plane = syntheticPlane(w, h, w * 29 + h);
      const before = filters2WasmCallCount();
      const actual = laplacian3x3(plane);
      expect(filters2WasmCallCount(), `${w}x${h}`).toBe(before + 1);
      const expected = jsOnly(() => laplacian3x3(plane));
      expect(maxFloatDiff(actual.data, expected.data), `${w}x${h}`).toBe(0);
    }
    // Linear ramp where near-zero cancellation previously amplified FUSION_WEIGHT_EPSILON (1e-12):
    const ramp: FloatPlane = {
      width: 64,
      height: 64,
      data: Float32Array.from({ length: 64 * 64 }, (_, i) => ((i % 64) + Math.floor(i / 64)) / 128),
    };
    const actualRamp = laplacian3x3(ramp);
    const expectedRamp = jsOnly(() => laplacian3x3(ramp));
    expect(maxFloatDiff(actualRamp.data, expectedRamp.data)).toBe(0);
  });

  it('pyramidAccumBandWasm matches JS for both band and coarsest-residual modes (including multi-chunk)', () => {
    for (const len of [1, 7, 17, 4099, 300_000]) {
      const baseAcc = syntheticPlane(len, 1, len + 1).data;
      const weight = syntheticPlane(len, 1, len + 2).data;
      const current = syntheticPlane(len, 1, len + 3).data;
      const expanded = syntheticPlane(len, 1, len + 4).data;

      // Band mode: acc += weight * (current - expanded)
      const accWasm = new Float32Array(baseAcc);
      const accJs = new Float32Array(baseAcc);
      const before = filters2WasmCallCount();
      expect(pyramidAccumBandWasm(accWasm, weight, current, expanded)).toBe(true);
      expect(filters2WasmCallCount()).toBe(before + 1);
      for (let i = 0; i < len; i += 1) accJs[i] += weight[i] * (current[i] - expanded[i]);
      expect(maxFloatDiff(accWasm, accJs), `band len=${len}`).toBeLessThan(1e-5);

      // Coarsest residual mode: acc += weight * current
      const resWasm = new Float32Array(baseAcc);
      const resJs = new Float32Array(baseAcc);
      expect(pyramidAccumBandWasm(resWasm, weight, current, null)).toBe(true);
      for (let i = 0; i < len; i += 1) resJs[i] += weight[i] * current[i];
      expect(maxFloatDiff(resWasm, resJs), `residual len=${len}`).toBeLessThan(1e-5);
    }
  });
});

describe('filters2.wasm end-to-end focusStack and fuseExposures parity', () => {
  it('stays within 1/255 of the JS reference across sizes, alpha modes, and 2-3 frames', () => {
    for (const [w, h] of [[9, 7], [37, 23], [64, 64], [129, 65], [200, 150]] as const) {
      for (const kind of ['opaque', 'holes', 'ramp'] as const) {
        const frames = [
          syntheticImage(w, h, kind, w * 3 + h + 1),
          syntheticImage(w, h, kind, w * 5 + h + 2),
          syntheticImage(w, h, kind, w * 7 + h + 3),
        ];

        const callsBeforeFocus = filters2WasmCallCount();
        const actualFocus = focusStack(frames);
        expect(filters2WasmCallCount(), `focusStack ${w}x${h} ${kind}`).toBeGreaterThan(callsBeforeFocus);
        const expectedFocus = jsOnly(() => focusStack(frames));
        const dFocus = byteStats(actualFocus.data, expectedFocus.data);
        expect(dFocus.max, `focusStack ${w}x${h} ${kind} max=${dFocus.max}`).toBeLessThanOrEqual(1);
        expect(dFocus.alphaMax, `focusStack ${w}x${h} ${kind} alpha=${dFocus.alphaMax}`).toBeLessThanOrEqual(kind === 'opaque' ? 0 : 1);

        const callsBeforeFusion = filters2WasmCallCount();
        const actualFusion = fuseExposures(frames);
        expect(filters2WasmCallCount(), `fuseExposures ${w}x${h} ${kind}`).toBeGreaterThan(callsBeforeFusion);
        const expectedFusion = jsOnly(() => fuseExposures(frames));
        const dFusion = byteStats(actualFusion.data, expectedFusion.data);
        expect(dFusion.max, `fuseExposures ${w}x${h} ${kind} max=${dFusion.max}`).toBeLessThanOrEqual(1);
        expect(dFusion.alphaMax, `fuseExposures ${w}x${h} ${kind} alpha=${dFusion.alphaMax}`).toBeLessThanOrEqual(kind === 'opaque' ? 0 : 1);

        // Exposure fusion weights themselves are bit-identical because laplacian3x3 uses f64x2.
        const wActual = exposureFusionWeights(frames[0]);
        const wExpected = jsOnly(() => exposureFusionWeights(frames[0]));
        expect(maxFloatDiff(wActual, wExpected), `exposureFusionWeights ${w}x${h} ${kind}`).toBeLessThan(1e-6);
      }
    }
  });

  it('preserves alpha-0 hidden-RGB invariance under WASM', () => {
    const mkHoled = (hidden: number): RgbaImage => {
      const img = syntheticImage(64, 64, 'opaque', 42);
      for (let y = 0; y < 64; y += 1) {
        for (let x = 0; x < 16; x += 1) {
          const i = (y * 64 + x) * 4;
          img.data[i] = hidden;
          img.data[i + 1] = hidden;
          img.data[i + 2] = hidden;
          img.data[i + 3] = 0;
        }
      }
      return img;
    };
    const other = syntheticImage(64, 64, 'opaque', 99);
    const before = filters2WasmCallCount();
    const f0 = focusStack([mkHoled(0), other]);
    const f255 = focusStack([mkHoled(255), other]);
    const e0 = fuseExposures([mkHoled(0), other]);
    const e255 = fuseExposures([mkHoled(255), other]);
    expect(filters2WasmCallCount()).toBeGreaterThan(before);
    expect(sameBytes(f0.data, f255.data)).toBe(true);
    expect(sameBytes(e0.data, e255.data)).toBe(true);
  });
});

describe('filters2.wasm dehaze parity, edge cases, and alpha-0 semantics', () => {
  it('stays within 1/255 of the JS reference across sizes and alpha modes (exact alpha preservation)', () => {
    for (const [w, h] of SIZES) {
      for (const kind of ['opaque', 'holes', 'ramp'] as const) {
        const src = syntheticImage(w, h, kind, w * 11 + h + 5);
        const beforeData = src.data.slice();
        const callsBefore = filters2WasmCallCount();
        const actual = dehaze(src);
        expect(filters2WasmCallCount(), `dehaze ${w}x${h} ${kind}`).toBe(callsBefore + 1);
        expect(sameBytes(src.data, beforeData), 'input image must not be mutated').toBe(true);
        const expected = jsOnly(() => dehaze(src));
        const d = byteStats(actual.data, expected.data);
        expect(d.max, `dehaze ${w}x${h} ${kind} max=${d.max}`).toBeLessThanOrEqual(1);
        expect(d.alphaMax, `dehaze ${w}x${h} ${kind} alpha=${d.alphaMax}`).toBe(0);
      }
    }
  });

  it('matches JS within 1/255 across smoothRadius=0, omega=0 on wide holes, large radii, and dark/uniform frames', () => {
    const wideHole = syntheticImage(64, 48, 'opaque', 77);
    for (let y = 0; y < 48; y += 1) {
      for (let x = 0; x < 32; x += 1) {
        const i = (y * 64 + x) * 4;
        wideHole.data[i] = 17;
        wideHole.data[i + 1] = 240;
        wideHole.data[i + 2] = 99;
        wideHole.data[i + 3] = 0;
      }
    }

    const darkImg = syntheticImage(37, 29, 'opaque', 101);
    for (let i = 0; i < darkImg.data.length; i += 4) {
      darkImg.data[i] = darkImg.data[i]! & 7;
      darkImg.data[i + 1] = darkImg.data[i + 1]! & 7;
      darkImg.data[i + 2] = darkImg.data[i + 2]! & 7;
    }

    const allBlack: RgbaImage = {
      width: 19,
      height: 17,
      data: Uint8ClampedArray.from({ length: 19 * 17 * 4 }, (_, i) => (i % 4 === 3 ? 255 : 0)),
    };
    const allWhite: RgbaImage = {
      width: 19,
      height: 17,
      data: new Uint8ClampedArray(19 * 17 * 4).fill(255),
    };
    const allTransparent: RgbaImage = {
      width: 19,
      height: 17,
      data: Uint8ClampedArray.from({ length: 19 * 17 * 4 }, (_, i) => (i % 4 === 3 ? 0 : (i * 13) & 255)),
    };

    const cases: Array<[string, RgbaImage, Parameters<typeof dehaze>[1]]> = [
      ['smoothRadius=0 opaque', syntheticImage(48, 36, 'opaque', 3), { patchRadius: 5, smoothRadius: 0 }],
      ['smoothRadius=0 holes', wideHole, { patchRadius: 5, smoothRadius: 0 }],
      ['omega=0 wide holes (no 0*Inf NaN)', wideHole, { patchRadius: 4, omega: 0, smoothRadius: 8 }],
      ['radii > dimensions', syntheticImage(17, 13, 'holes', 9), { patchRadius: 25, smoothRadius: 30 }],
      ['dark frame t0=0.01 omega=1', darkImg, { patchRadius: 3, omega: 1, t0: 0.01, smoothRadius: 5 }],
      ['all-black opaque', allBlack, { patchRadius: 5, smoothRadius: 6 }],
      ['all-white opaque', allWhite, { patchRadius: 5, smoothRadius: 6 }],
      ['all-transparent', allTransparent, { patchRadius: 5, smoothRadius: 6 }],
    ];

    for (const [label, src, opts] of cases) {
      const callsBefore = filters2WasmCallCount();
      const actual = dehaze(src, opts);
      expect(filters2WasmCallCount(), label).toBe(callsBefore + 1);
      const expected = jsOnly(() => dehaze(src, opts));
      const d = byteStats(actual.data, expected.data);
      expect(d.max, `${label} max=${d.max}`).toBeLessThanOrEqual(1);
      expect(d.alphaMax, `${label} alpha=${d.alphaMax}`).toBe(0);
    }
  });

  it('preserves alpha-0 hidden-RGB invariance and exact hidden bytes under WASM', () => {
    const mkHoled = (hidden: number): RgbaImage => {
      const img = syntheticImage(64, 48, 'opaque', 55);
      for (let y = 0; y < 48; y += 1) {
        for (let x = 32; x < 64; x += 1) {
          const i = (y * 64 + x) * 4;
          img.data[i] = hidden;
          img.data[i + 1] = hidden;
          img.data[i + 2] = hidden;
          img.data[i + 3] = 0;
        }
      }
      return img;
    };
    const a0 = mkHoled(0);
    const a255 = mkHoled(255);
    const before = filters2WasmCallCount();
    const out0 = dehaze(a0);
    const out255 = dehaze(a255);
    expect(filters2WasmCallCount()).toBe(before + 2);
    for (let y = 0; y < 48; y += 1) {
      for (let x = 0; x < 32; x += 1) {
        const i = (y * 64 + x) * 4;
        expect([out0.data[i], out0.data[i + 1], out0.data[i + 2], out0.data[i + 3]]).toEqual([
          out255.data[i], out255.data[i + 1], out255.data[i + 2], out255.data[i + 3],
        ]);
      }
      for (let x = 32; x < 64; x += 1) {
        const i = (y * 64 + x) * 4;
        expect([out0.data[i], out0.data[i + 1], out0.data[i + 2], out0.data[i + 3]]).toEqual([0, 0, 0, 0]);
        expect([out255.data[i], out255.data[i + 1], out255.data[i + 2], out255.data[i + 3]]).toEqual([255, 255, 255, 0]);
      }
    }
  });
});

describe('filters2.wasm canny bit-identical parity, edge cases, and alpha-0 semantics', () => {
  it('matches the JS reference bit-for-bit across all sizes (including <3 and SIMD boundaries) and alpha modes', () => {
    const sizes: Array<[number, number]> = [...SIZES, [3, 4], [4, 3], [6, 6], [7, 9], [10, 11]];
    for (const [w, h] of sizes) {
      for (const kind of ['opaque', 'holes', 'ramp'] as const) {
        const src = syntheticImage(w, h, kind, w * 13 + h * 7 + 3);
        const beforeData = src.data.slice();
        const callsBefore = filters2WasmCallCount();
        const actual = canny(src);
        const expectWasm = w >= 3 && h >= 3;
        expect(filters2WasmCallCount(), `canny ${w}x${h} ${kind}`).toBe(callsBefore + (expectWasm ? 1 : 0));
        expect(sameBytes(src.data, beforeData), 'input image must not be mutated').toBe(true);
        const expected = jsOnly(() => canny(src));
        expect(sameBytes(actual.data, expected.data), `canny bit-exact ${w}x${h} ${kind}`).toBe(true);
      }
    }
  });

  it('matches JS bit-for-bit across sigmas (including r > 64 large-radius path), percentiles, diagonals, and uniform/transparent frames', () => {
    const diagonal: RgbaImage = {
      width: 64,
      height: 64,
      data: new Uint8ClampedArray(64 * 64 * 4),
    };
    for (let y = 0; y < 64; y += 1) {
      for (let x = 0; x < 64; x += 1) {
        const i = (y * 64 + x) * 4;
        const v = x > y ? 220 : 30;
        diagonal.data[i] = v;
        diagonal.data[i + 1] = v;
        diagonal.data[i + 2] = v;
        diagonal.data[i + 3] = 255;
      }
    }

    const singleVisible: RgbaImage = {
      width: 21,
      height: 19,
      data: Uint8ClampedArray.from({ length: 21 * 19 * 4 }, (_, i) => (i % 4 === 3 ? 0 : (i * 19) & 255)),
    };
    const mid = (10 * 21 + 10) * 4;
    singleVisible.data[mid] = 180;
    singleVisible.data[mid + 1] = 180;
    singleVisible.data[mid + 2] = 180;
    singleVisible.data[mid + 3] = 255;

    const allTransparent: RgbaImage = {
      width: 19,
      height: 17,
      data: Uint8ClampedArray.from({ length: 19 * 17 * 4 }, (_, i) => (i % 4 === 3 ? 0 : (i * 17) & 255)),
    };

    const uniform: RgbaImage = {
      width: 25,
      height: 23,
      data: Uint8ClampedArray.from({ length: 25 * 23 * 4 }, (_, i) => (i % 4 === 3 ? 255 : 128)),
    };

    const thresholdFloor: RgbaImage = {
      width: 96,
      height: 64,
      data: new Uint8ClampedArray(96 * 64 * 4),
    };
    let s = 12345 >>> 0;
    for (let y = 0; y < 64; y += 1) {
      for (let x = 0; x < 96; x += 1) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        const base = x < 48 ? 18 : 236;
        const v = base + ((s >>> 30) - 1);
        const i = (y * 96 + x) * 4;
        thresholdFloor.data[i] = v;
        thresholdFloor.data[i + 1] = v;
        thresholdFloor.data[i + 2] = v;
        thresholdFloor.data[i + 3] = 255;
      }
    }

    const cases: Array<[string, RgbaImage, Parameters<typeof canny>[1]]> = [
      ['sigma=0.3 (r=1)', syntheticImage(48, 36, 'opaque', 2), { sigma: 0.3 }],
      ['sigma=3.5 (r=11)', syntheticImage(64, 48, 'holes', 4), { sigma: 3.5 }],
      ['sigma=25 opaque (r=75 > 64 large-radius path)', syntheticImage(80, 60, 'opaque', 6), { sigma: 25 }],
      ['sigma=25 holes r > dims', syntheticImage(17, 13, 'holes', 8), { sigma: 25 }],
      ['low percentile 0.01', syntheticImage(48, 36, 'opaque', 10), { highPercentile: 0.01, lowRatio: 0.01 }],
      ['high percentile 0.999', syntheticImage(48, 36, 'ramp', 12), { highPercentile: 0.999, lowRatio: 0.99 }],
      ['45-degree diagonal', diagonal, { sigma: 1.2 }],
      ['single visible pixel in alpha-0 sea', singleVisible, { sigma: 1.2 }],
      ['all transparent', allTransparent, { sigma: 1.2 }],
      ['uniform opaque', uniform, { sigma: 1.2 }],
      ['threshold floor (bin-0 clamp)', thresholdFloor, { sigma: 1.2 }],
    ];

    for (const [label, src, opts] of cases) {
      const callsBefore = filters2WasmCallCount();
      const actual = canny(src, opts);
      expect(filters2WasmCallCount(), label).toBe(callsBefore + 1);
      const expected = jsOnly(() => canny(src, opts));
      expect(sameBytes(actual.data, expected.data), `${label} bit-identical`).toBe(true);
    }
  });

  it('preserves alpha-0 hidden-RGB invariance and draws no silhouette edge under WASM', () => {
    const mkCutout = (hidden: number): RgbaImage => {
      const img = syntheticImage(48, 40, 'opaque', 91);
      for (let y = 0; y < 40; y += 1) {
        for (let x = 0; x < 48; x += 1) {
          if (x < 8 || x >= 40 || y < 8 || y >= 32) {
            const i = (y * 48 + x) * 4;
            img.data[i] = hidden;
            img.data[i + 1] = hidden;
            img.data[i + 2] = hidden;
            img.data[i + 3] = 0;
          }
        }
      }
      return img;
    };
    const before = filters2WasmCallCount();
    const out0 = canny(mkCutout(0));
    const out255 = canny(mkCutout(255));
    expect(filters2WasmCallCount()).toBe(before + 2);
    expect(sameBytes(out0.data, out255.data)).toBe(true);
    // Alpha-0 pixels render black RGB with alpha preserved as 0.
    for (let y = 0; y < 40; y += 1) {
      for (let x = 0; x < 48; x += 1) {
        if (x < 8 || x >= 40 || y < 8 || y >= 32) {
          const i = (y * 48 + x) * 4;
          expect([out0.data[i], out0.data[i + 1], out0.data[i + 2], out0.data[i + 3]]).toEqual([0, 0, 0, 0]);
        }
      }
    }
  });
});

describe('filters2.wasm loader, guards, and session determinism', () => {
  afterEach(async () => {
    resetFilters2WasmForTests();
    expect(await loadFilters2Wasm()).toBe(true);
  });

  it('runs the JS path when forced off', () => {
    const frames = [syntheticImage(32, 32, 'opaque', 1), syntheticImage(32, 32, 'opaque', 2)];
    const before = filters2WasmCallCount();
    setFilters2WasmEnabled(false);
    expect(reducePlaneWasmInto(new Float32Array(16), 4, 4, new Float32Array(4))).toBe(false);
    const out = focusStack(frames);
    expect(filters2WasmCallCount()).toBe(before);
    expect(out.data).toHaveLength(32 * 32 * 4);
  });

  it('refuses planes over FILTERS2_WASM_MAX_PIXELS without allocating', () => {
    const tiny = new Float32Array(1);
    const over = FILTERS2_WASM_MAX_PIXELS + 1;
    expect(gaussianBlurPlaneWasm(tiny, over, 1, new Float32Array([1]))).toBeNull();
    expect(reducePlaneWasmInto(tiny, over, 1, tiny)).toBe(false);
    expect(expandPlaneWasmInto(tiny, 1, 1, over, 1, tiny)).toBe(false);
    expect(laplacian3x3Wasm(tiny, over, 1)).toBeNull();
    expect(pyramidAccumBandWasm(new Float32Array(0), new Float32Array(0), new Float32Array(0), null)).toBe(false);
    expect(dehazeRgbaWasm(new Uint8ClampedArray(4), over, 1, 7, 0.95, 0.1, 12)).toBeNull();
    expect(dehazeRgbaWasm(new Uint8ClampedArray(4), 1, 1, 0, 0.95, 0.1, 12)).toBeNull();
    expect(dehazeRgbaWasm(new Uint8ClampedArray(4), 1, 1, 7, Number.NaN, 0.1, 12)).toBeNull();
    expect(dehazeRgbaWasm(new Uint8ClampedArray(4), 1, 1, 7, 0.95, 0.1, -1)).toBeNull();
    const k3 = new Float64Array([0.25, 0.5, 0.25]);
    expect(cannyRgbaWasm(new Uint8ClampedArray(4), over, 3, k3, 0.7, 0.4)).toBeNull();
    expect(cannyRgbaWasm(new Uint8ClampedArray(2 * 3 * 4), 2, 3, k3, 0.7, 0.4)).toBeNull();
    expect(cannyRgbaWasm(new Uint8ClampedArray(3 * 2 * 4), 3, 2, k3, 0.7, 0.4)).toBeNull();
    expect(cannyRgbaWasm(new Uint8ClampedArray(3 * 3 * 4), 3, 3, new Float64Array([0.5, 0.5]), 0.7, 0.4)).toBeNull();
    expect(cannyRgbaWasm(new Uint8ClampedArray(3 * 3 * 4), 3, 3, new Float64Array([Number.NaN]), 0.7, 0.4)).toBeNull();
    expect(cannyRgbaWasm(new Uint8ClampedArray(3 * 3 * 4), 3, 3, k3, 0, 0.4)).toBeNull();
    expect(cannyRgbaWasm(new Uint8ClampedArray(3 * 3 * 4), 3, 3, k3, 0.7, 1)).toBeNull();
  });

  it('refuses a tampered binary (sha256 mismatch) and falls back cleanly to JS', async () => {
    const realBytes = await browserLikeSource();
    resetFilters2WasmForTests(() => Promise.resolve(realBytes), '0'.repeat(64));
    expect(await loadFilters2Wasm()).toBe(false);
    const frames = [syntheticImage(32, 32, 'holes', 11), syntheticImage(32, 32, 'holes', 12)];
    const out = fuseExposures(frames);
    expect(filters2WasmCallCount()).toBe(0);
    expect(sameBytes(out.data, jsOnly(() => fuseExposures(frames)).data)).toBe(true);
  });

  it.each([
    ['bytes that are not wasm', () => Promise.resolve(new Uint8Array([1, 2, 3, 4]))],
    ['a valid module without the filters2 exports', () => Promise.resolve(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))],
    ['a source that throws', () => Promise.reject(new Error('missing file'))],
  ])('refuses %s and keeps the JS path', async (_label, source) => {
    resetFilters2WasmForTests(source, null);
    expect(await loadFilters2Wasm()).toBe(false);
    const plane = syntheticPlane(16, 16, 7);
    expect(reducePlaneWasmInto(plane.data, 16, 16, new Float32Array(64))).toBe(false);
    const out = reducePlane(plane);
    expect(filters2WasmCallCount()).toBe(0);
    expect(maxFloatDiff(out.data, jsOnly(() => reducePlane(plane)).data)).toBe(0);
  });

  it('Node: first call of a process loads synchronously into WASM and stays deterministic', async () => {
    resetFilters2WasmForTests();
    const frames = [syntheticImage(48, 36, 'opaque', 21), syntheticImage(48, 36, 'opaque', 22)];
    const first = focusStack(frames);
    expect(filters2WasmCallCount()).toBeGreaterThan(0);
    await loadFilters2Wasm();
    const second = focusStack(frames);
    expect(sameBytes(second.data, first.data)).toBe(true);
  });

  it('browser-like load: latches to JS if called before load completes, and stays deterministic', async () => {
    resetFilters2WasmForTests(browserLikeSource);
    const frames = [syntheticImage(48, 36, 'holes', 31), syntheticImage(48, 36, 'holes', 32)];
    const first = fuseExposures(frames);
    expect(filters2WasmCallCount()).toBe(0);
    expect(await loadFilters2Wasm()).toBe(true);
    const second = fuseExposures(frames);
    expect(filters2WasmCallCount()).toBe(0);
    expect(sameBytes(second.data, first.data)).toBe(true);
  });

  it('browser-like load: a host that awaits loadFilters2Wasm() runs WASM from the first call', async () => {
    resetFilters2WasmForTests(browserLikeSource);
    expect(await loadFilters2Wasm()).toBe(true);
    const frames = [syntheticImage(48, 36, 'opaque', 41), syntheticImage(48, 36, 'opaque', 42)];
    focusStack(frames);
    expect(filters2WasmCallCount()).toBeGreaterThan(0);
  });

  it('browser-like load: dehaze latches independently of pyramid (JS when unawaited, WASM when awaited)', async () => {
    resetFilters2WasmForTests(browserLikeSource);
    const img = syntheticImage(48, 36, 'holes', 61);
    const first = dehaze(img);
    expect(filters2WasmCallCount()).toBe(0);
    expect(await loadFilters2Wasm()).toBe(true);
    // Still latched to JS for dehaze, even after load completes:
    const second = dehaze(img);
    expect(filters2WasmCallCount()).toBe(0);
    expect(sameBytes(second.data, first.data)).toBe(true);
    // Pyramid was not latched yet, so it uses WASM once loaded:
    focusStack([img, syntheticImage(48, 36, 'holes', 62)]);
    expect(filters2WasmCallCount()).toBeGreaterThan(0);

    // Fresh session where loadFilters2Wasm() is awaited before first dehaze runs WASM immediately:
    resetFilters2WasmForTests(browserLikeSource);
    expect(await loadFilters2Wasm()).toBe(true);
    const before = filters2WasmCallCount();
    dehaze(img);
    expect(filters2WasmCallCount()).toBe(before + 1);
  });

  it('browser-like load: bit-identical canny upgrades to WASM once loaded without changing output bytes', async () => {
    resetFilters2WasmForTests(browserLikeSource);
    const img = syntheticImage(48, 36, 'holes', 83);
    const first = canny(img);
    expect(filters2WasmCallCount()).toBe(0);
    expect(await loadFilters2Wasm()).toBe(true);
    const second = canny(img);
    expect(filters2WasmCallCount()).toBe(1);
    expect(sameBytes(second.data, first.data)).toBe(true);
  });

  it('pyramidAccumBandWasm leaves acc untouched when a later chunk fails (no double accumulate in the JS fallback)', async () => {
    const realBytes = await browserLikeSource();
    const realInstantiate = WebAssembly.instantiate.bind(WebAssembly);
    const spy = vi.spyOn(WebAssembly, 'instantiate').mockImplementation((async (module: WebAssembly.Module, imports?: WebAssembly.Imports) => {
      const instance = await realInstantiate(module, imports);
      const real = instance.exports.pyramid_accum_band_f32 as (...a: number[]) => number;
      let n = 0;
      return {
        exports: {
          ...instance.exports,
          pyramid_accum_band_f32: (...a: number[]) => {
            n += 1;
            const code = real(...a);
            return n === 1 ? code : 1;
          },
        },
      } as unknown as WebAssembly.Instance;
    }) as never);
    try {
      resetFilters2WasmForTests(() => Promise.resolve(realBytes), null);
      expect(await loadFilters2Wasm()).toBe(true);
      const len = 300_000;
      const acc = new Float32Array(len).fill(1);
      const weight = new Float32Array(len).fill(1);
      const current = new Float32Array(len).fill(50);
      expect(pyramidAccumBandWasm(acc, weight, current, null)).toBe(false);
      expect(acc[0]).toBe(1);
      expect(acc[len - 1]).toBe(1);
    } finally {
      spy.mockRestore();
      resetFilters2WasmForTests();
      await loadFilters2Wasm();
    }
  });
});
