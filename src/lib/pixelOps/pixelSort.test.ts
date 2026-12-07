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
