import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  filtersWasmCallCount,
  loadFiltersWasm,
  resetFiltersWasmForTests,
  setFiltersWasmEnabled,
} from './filtersWasm';
import { medianFilter } from './median';
import type { RgbaImage } from './rgbaImage';

type AlphaKind = 'opaque' | 'holes' | 'ramp' | 'allZero';

function synthetic(width: number, height: number, alpha: AlphaKind, seed = 1): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  let s = seed >>> 0;
  const next = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) >>> 24;
  for (let p = 0; p < width * height; p += 1) {
    const x = p % width;
    const y = Math.floor(p / width);
    const i = p * 4;
    data[i] = ((x * 255) / Math.max(1, width - 1) + (next() & 31)) & 255;
    data[i + 1] = x > width / 2 ? 230 - (next() & 15) : 20 + (next() & 15);
    data[i + 2] = next();
    if (alpha === 'opaque') data[i + 3] = 255;
    else if (alpha === 'allZero') data[i + 3] = 0;
    else if (alpha === 'holes') data[i + 3] = next() < 40 ? 0 : 255;
    else data[i + 3] = (x + y * 3) % 7 === 0 ? 0 : next();
  }
  return { width, height, data };
}

function sameBytes(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function jsOnly<T>(fn: () => T): T {
  setFiltersWasmEnabled(false);
  try {
    return fn();
  } finally {
    setFiltersWasmEnabled(true);
  }
}

beforeAll(async () => {
  resetFiltersWasmForTests();
  expect(await loadFiltersWasm()).toBe(true);
});

afterEach(async () => {
  setFiltersWasmEnabled(true);
  await loadFiltersWasm();
});

describe('medianFilter radius 2 WASM-SIMD path', () => {
  it('routes radius 1 and radius 2 through WASM and keeps radius 3+ in JS', () => {
    const img = synthetic(64, 40, 'holes', 11);
    const c0 = filtersWasmCallCount();

    const r1 = medianFilter(img, { radius: 1 });
    expect(filtersWasmCallCount()).toBe(c0 + 1);
    expect(sameBytes(r1.data, jsOnly(() => medianFilter(img, { radius: 1 })).data)).toBe(true);

    const r2 = medianFilter(img, { radius: 2 });
    expect(filtersWasmCallCount()).toBe(c0 + 2);
    expect(sameBytes(r2.data, jsOnly(() => medianFilter(img, { radius: 2 })).data)).toBe(true);

    const r3 = medianFilter(img, { radius: 3 });
    expect(filtersWasmCallCount()).toBe(c0 + 2);
    expect(sameBytes(r3.data, jsOnly(() => medianFilter(img, { radius: 3 })).data)).toBe(true);
  });

  it('is bit-identical to the JS histogram median across narrow, misaligned, and interior SIMD sizes', () => {
    const sizes: Array<[number, number]> = [
      [1, 7], [7, 1], [2, 2], [4, 4], [5, 5], [7, 5], [8, 4], [8, 5],
      [9, 6], [10, 7], [11, 8], [12, 6], [13, 7], [16, 10], [17, 13], [64, 31], [129, 65],
    ];
    for (const [w, h] of sizes) {
      for (const kind of ['opaque', 'holes', 'ramp', 'allZero'] as const) {
        const img = synthetic(w, h, kind, w * 37 + h * 13);
        const before = filtersWasmCallCount();
        const wasmOut = medianFilter(img, { radius: 2 });
        const expectedCalls = w >= 2 && h >= 2 ? before + 1 : before;
        expect(filtersWasmCallCount(), `${w}x${h} ${kind}`).toBe(expectedCalls);
        const jsOut = jsOnly(() => medianFilter(img, { radius: 2 }));
        expect(sameBytes(wasmOut.data, jsOut.data), `${w}x${h} ${kind}`).toBe(true);
      }
    }
  });

  it('never leaks hidden RGB from an alpha-0 pixel at any offset in an 8x5 SIMD window', () => {
    const w = 16;
    const h = 10;
    const base = synthetic(w, h, 'opaque', 77);
    // Sweep a single transparent pixel with extreme hidden RGB across every column of a SIMD step and its neighbours.
    for (let hy = 0; hy < h; hy += 1) {
      for (let hx = 0; hx < 10; hx += 1) {
        const data = new Uint8ClampedArray(base.data);
        const idx = (hy * w + hx) * 4;
        data[idx] = 255;
        data[idx + 1] = 0;
        data[idx + 2] = 255;
        data[idx + 3] = 0;
        const img: RgbaImage = { width: w, height: h, data };
        const wasmOut = medianFilter(img, { radius: 2 });
        const jsOut = jsOnly(() => medianFilter(img, { radius: 2 }));
        expect(sameBytes(wasmOut.data, jsOut.data), `hole at (${hx},${hy})`).toBe(true);
        // Transparent pixel's hidden RGB stays untouched.
        expect([wasmOut.data[idx], wasmOut.data[idx + 1], wasmOut.data[idx + 2], wasmOut.data[idx + 3]])
          .toEqual([255, 0, 255, 0]);
      }
    }
  });

  it('is bit-identical on adversarial byte patterns (extremes, ties, checkerboard, gradients)', () => {
    const w = 37;
    const h = 21;
    const patterns: Array<[string, (x: number, y: number) => [number, number, number, number]]> = [
      ['constant-0', () => [0, 0, 0, 255]],
      ['constant-255', () => [255, 255, 255, 255]],
      ['checker-0-255', (x, y) => ((x + y) & 1 ? [255, 0, 255, 255] : [0, 255, 0, 255])],
      ['ascending', (x, y) => [(x * 7 + y) & 255, (y * 11 + x) & 255, ((x ^ y) * 13) & 255, 1 + ((x + y) % 255)]],
      ['descending', (x, y) => [255 - ((x * 5 + y * 3) & 255), 255 - ((y * 9) & 255), (x * 19) & 255, 255]],
      ['ties-three-values', (x, y) => {
        const v = [0, 128, 255][(x * 3 + y * 5) % 3]!;
        return [v, 255 - v, v === 128 ? 127 : v, 255];
      }],
    ];
    for (const [name, fill] of patterns) {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const [r, g, b, a] = fill(x, y);
          const i = (y * w + x) * 4;
          data[i] = r;
          data[i + 1] = g;
          data[i + 2] = b;
          data[i + 3] = a;
        }
      }
      const img: RgbaImage = { width: w, height: h, data };
      const wasmOut = medianFilter(img, { radius: 2 });
      const jsOut = jsOnly(() => medianFilter(img, { radius: 2 }));
      expect(sameBytes(wasmOut.data, jsOut.data), name).toBe(true);
    }
  });

  it('never mutates input data and always returns a distinct buffer (including 1px and fallback paths)', () => {
    for (const [w, h, r, wasmEnabled] of [
      [1, 6, 2, true],
      [6, 1, 1, true],
      [20, 14, 1, true],
      [20, 14, 2, true],
      [20, 14, 2, false],
      [20, 14, 3, true],
    ] as const) {
      const img = synthetic(w, h, 'holes', w * 7 + h + r);
      const snapshot = new Uint8ClampedArray(img.data);
      setFiltersWasmEnabled(wasmEnabled);
      const out = medianFilter(img, { radius: r });
      expect(out.data).not.toBe(img.data);
      expect(out.data.buffer).not.toBe(img.data.buffer);
      expect(sameBytes(img.data, snapshot)).toBe(true);
    }
  });
});
