import { describe, expect, it } from 'vitest';

import { slicMosaic } from './slic';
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

function distinctColors(img: RgbaImage): number {
  const set = new Set<number>();
  for (let i = 0; i < img.width * img.height; i += 1) {
    set.add((img.data[i * 4] << 16) | (img.data[i * 4 + 1] << 8) | img.data[i * 4 + 2]);
  }
  return set.size;
}

describe('slicMosaic', () => {
  it('leaves a uniform image essentially unchanged', () => {
    const img = makeImage(40, 40, () => [100, 140, 180, 255]);
    const out = slicMosaic(img, { regionSize: 10 });
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(Math.abs(out.data[p * 4] - 100)).toBeLessThanOrEqual(1);
      expect(Math.abs(out.data[p * 4 + 1] - 140)).toBeLessThanOrEqual(1);
      expect(Math.abs(out.data[p * 4 + 2] - 180)).toBeLessThanOrEqual(1);
    }
  });

  it('flattens a smooth gradient into far fewer colours (superpixel regions)', () => {
    const img = makeImage(64, 64, (x, y) => [(x * 4) % 256, (y * 4) % 256, 120, 255]);
    const before = distinctColors(img);
    const out = slicMosaic(img, { regionSize: 16, iterations: 8 });
    expect(distinctColors(out)).toBeLessThan(before);
    expect(distinctColors(out)).toBeLessThanOrEqual(64); // ~ (64/16)² regions, allowing slack
  });

  it('keeps two colour regions on their own side', () => {
    const img = makeImage(48, 24, (x) => (x < 24 ? [210, 40, 40, 255] : [40, 40, 210, 255]));
    const out = slicMosaic(img, { regionSize: 10, compactness: 20, iterations: 10 });
    const left = [out.data[(12 * 48 + 6) * 4], out.data[(12 * 48 + 6) * 4 + 2]];
    const right = [out.data[(12 * 48 + 42) * 4], out.data[(12 * 48 + 42) * 4 + 2]];
    expect(left[0]).toBeGreaterThan(left[1]); // reddish
    expect(right[1]).toBeGreaterThan(right[0]); // bluish
  });

  it('preserves alpha and produces valid bytes', () => {
    const img = makeImage(32, 32, (x, y) => [(x * 8) % 256, (y * 8) % 256, 90, x % 2 ? 128 : 255]);
    const out = slicMosaic(img, { regionSize: 8 });
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
  });

  it('is deterministic', () => {
    const build = () => makeImage(40, 30, (x, y) => [(x * 6) % 256, (y * 6) % 256, ((x + y) * 4) % 256, 255]);
    const a = slicMosaic(build(), { regionSize: 12 });
    const b = slicMosaic(build(), { regionSize: 12 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});
