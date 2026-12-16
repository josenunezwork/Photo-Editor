import { describe, expect, it } from 'vitest';

import { pixelSort } from './pixelSort';
import type { RgbaImage } from './rgbaImage';

function makeImage(width: number, height: number, fill: (x: number, y: number) => [number, number, number, number]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = fill(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return { width, height, data };
}

function rowGray(img: RgbaImage, y: number): number[] {
  const out: number[] = [];
  for (let x = 0; x < img.width; x += 1) out.push(img.data[(y * img.width + x) * 4]);
  return out;
}

describe('pixelSort', () => {
  it('sorts a sortable span ascending by luma within a row', () => {
    // One row, all values inside the band [60,200], shuffled.
    const img = makeImage(5, 1, (x) => {
      const v = [120, 80, 200, 60, 160][x];
      return [v, v, v, 255];
    });
    const out = pixelSort(img, { low: 50, high: 210, ascending: true });
    expect(rowGray(out, 0)).toEqual([60, 80, 120, 160, 200]);
  });

  it('keeps out-of-band pixels as fixed anchors', () => {
    // 0 and 255 are outside [60,200]; the middle three sort among themselves.
    const img = makeImage(5, 1, (x) => {
      const v = [0, 160, 80, 120, 255][x];
      return [v, v, v, 255];
    });
    const out = pixelSort(img, { low: 60, high: 200, ascending: true });
    expect(rowGray(out, 0)).toEqual([0, 80, 120, 160, 255]);
  });

  it('sorts descending when asked', () => {
    const img = makeImage(4, 1, (x) => {
      const v = [80, 200, 120, 160][x];
      return [v, v, v, 255];
    });
    const out = pixelSort(img, { low: 50, high: 210, ascending: false });
    expect(rowGray(out, 0)).toEqual([200, 160, 120, 80]);
  });

  it('sorts columns in vertical mode', () => {
    const img = makeImage(1, 4, (_x, y) => {
      const v = [160, 80, 200, 120][y];
      return [v, v, v, 255];
    });
    const out = pixelSort(img, { direction: 'vertical', low: 50, high: 210, ascending: true });
    const col = [out.data[0], out.data[1 * 4], out.data[2 * 4], out.data[3 * 4]];
    expect(col).toEqual([80, 120, 160, 200]);
  });

  it('moves whole pixels (colour + alpha travel together)', () => {
    // Two in-band pixels with distinct colours/alpha; sorting swaps the whole pixel.
    // (150,150,10) luma ≈ 140; (70,70,70) luma = 70 — both inside [50,210].
    const img = makeImage(2, 1, (x) => (x === 0 ? [150, 150, 10, 200] : [70, 70, 70, 100]));
    const out = pixelSort(img, { low: 50, high: 210, ascending: true });
    // Darker (70,70,70,100) should come first.
    expect([out.data[0], out.data[1], out.data[2], out.data[3]]).toEqual([70, 70, 70, 100]);
    expect([out.data[4], out.data[5], out.data[6], out.data[7]]).toEqual([150, 150, 10, 200]);
  });

  it('leaves a uniform image unchanged and is deterministic', () => {
    const img = makeImage(12, 12, () => [130, 130, 130, 255]);
    const out = pixelSort(img, {});
    expect(Array.from(out.data)).toEqual(Array.from(img.data));
    const a = pixelSort(makeImage(10, 10, (x, y) => [(x * 20) % 256, (y * 20) % 256, 100, 255]), {});
    const b = pixelSort(makeImage(10, 10, (x, y) => [(x * 20) % 256, (y * 20) % 256, 100, 255]), {});
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});

// Reference: the original tuple-array implementation, kept to prove bit parity.
function referenceSort(img: RgbaImage, direction: 'horizontal' | 'vertical', low: number, high: number, ascending: boolean): Uint8ClampedArray {
  const { width, height } = img;
  const d = new Uint8ClampedArray(img.data);
  const luma = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const lines = direction === 'horizontal' ? height : width;
  const len = direction === 'horizontal' ? width : height;
  for (let l = 0; l < lines; l += 1) {
    const off = (i: number): number => (direction === 'horizontal' ? l * width + i : i * width + l);
    const inBand = (i: number): boolean => {
      const y = luma(d[off(i) * 4], d[off(i) * 4 + 1], d[off(i) * 4 + 2]);
      return y >= low && y <= high;
    };
    let i = 0;
    while (i < len) {
      while (i < len && !inBand(i)) i += 1;
      const start = i;
      while (i < len && inBand(i)) i += 1;
      const n = i - start;
      if (n > 1) {
        const px: Array<[number, number, number, number, number]> = [];
        for (let k = 0; k < n; k += 1) {
          const o = off(start + k) * 4;
          px.push([luma(d[o], d[o + 1], d[o + 2]), d[o], d[o + 1], d[o + 2], d[o + 3]]);
        }
        px.sort((p, q) => (ascending ? p[0] - q[0] : q[0] - p[0]));
        for (let k = 0; k < n; k += 1) {
          const o = off(start + k) * 4;
          d[o] = px[k][1]; d[o + 1] = px[k][2]; d[o + 2] = px[k][3]; d[o + 3] = px[k][4];
        }
      }
    }
  }
  return d;
}

describe('pixelSort parity with the reference implementation', () => {
  it('matches byte for byte including ties, long spans and strip edges', () => {
    let seed = 12345;
    const rnd = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    // 70 wide (not a multiple of the 32-column strip), 300 tall so spans exceed 32 (radix path).
    // Few distinct levels per channel force many equal-luma and equal-key ties.
    const img = makeImage(70, 300, () => [
      Math.floor(rnd() * 6) * 40,
      Math.floor(rnd() * 6) * 40,
      Math.floor(rnd() * 256),
      Math.floor(rnd() * 256),
    ]);
    for (const direction of ['horizontal', 'vertical'] as const) {
      for (const ascending of [true, false]) {
        for (const [low, high] of [[60, 200], [0, 255], [100, 100], [200, 60]]) {
          const got = pixelSort(img, { direction, low, high, ascending }).data;
          const want = referenceSort(img, direction, Math.min(low, high), Math.max(low, high), ascending);
          expect(Buffer.from(got).equals(Buffer.from(want))).toBe(true);
        }
      }
    }
  });

  it('orders pixels whose luma shares an integer key but differs exactly (radix fixup)', () => {
    // (0,0,59) and (18,0,6) land in the same 1/4096 luma bucket yet differ exactly.
    const pair: Array<[number, number, number, number]> = [[18, 0, 6, 255], [0, 0, 59, 255]];
    const other: Array<[number, number, number, number]> = [[13, 3, 3, 255], [0, 0, 71, 255]];
    const img = makeImage(80, 3, (x, y) => (y === 2 ? other : pair)[(x * 7 + y) % 2 === 0 ? 0 : 1]);
    for (const direction of ['horizontal', 'vertical'] as const) {
      for (const ascending of [true, false]) {
        const got = pixelSort(img, { direction, low: 0, high: 255, ascending }).data;
        const want = referenceSort(img, direction, 0, 255, ascending);
        expect(Buffer.from(got).equals(Buffer.from(want))).toBe(true);
      }
    }
  });
});
