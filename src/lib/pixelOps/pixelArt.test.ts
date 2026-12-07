import { describe, expect, it } from 'vitest';

import { pixelArt } from './pixelArt';
import type { RgbaImage } from './rgbaImage';

function makeImage(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number, number],
): RgbaImage {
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
  for (let p = 0; p < img.width * img.height; p += 1) {
    set.add((img.data[p * 4] << 16) | (img.data[p * 4 + 1] << 8) | img.data[p * 4 + 2]);
  }
  return set.size;
}

describe('pixelArt', () => {
  it('leaves a uniform image unchanged', () => {
    const img = makeImage(40, 40, () => [120, 90, 200, 255]);
    const out = pixelArt(img, { targetSize: 16, colors: 16 });
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4]).toBe(120);
      expect(out.data[p * 4 + 1]).toBe(90);
      expect(out.data[p * 4 + 2]).toBe(200);
    }
  });

  it('reduces to at most the requested palette size', () => {
    const img = makeImage(64, 64, (x, y) => [(x * 4) % 256, (y * 4) % 256, ((x + y) * 3) % 256, 255]);
    const out = pixelArt(img, { targetSize: 16, colors: 8 });
    expect(distinctColors(out)).toBeLessThanOrEqual(8);
  });

  it('produces hard-edged blocks (cells of constant colour)', () => {
    // 64px / targetSize 16 → cell = 4. Pixels 0..3 share grid cell 0.
    const img = makeImage(64, 64, (x, y) => [(x * 4) % 256, (y * 4) % 256, 120, 255]);
    const out = pixelArt(img, { targetSize: 16, colors: 16 });
    const at = (x: number, y: number) => out.data[(y * 64 + x) * 4];
    for (let y = 0; y < 4; y += 1) {
      const v = at(0, y);
      expect(at(1, y)).toBe(v);
      expect(at(2, y)).toBe(v);
      expect(at(3, y)).toBe(v);
    }
  });

  it('keeps a fully-opaque image fully opaque and bytes valid', () => {
    const img = makeImage(48, 48, (x, y) => [(x * 9) % 256, (y * 9) % 256, 100, 255]);
    const out = pixelArt(img, { targetSize: 16 });
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(255);
    }
  });

  it('is deterministic', () => {
    const build = () => makeImage(48, 40, (x, y) => [(x * 6) % 256, (y * 7) % 256, ((x + y) * 4) % 256, 255]);
    const a = pixelArt(build(), { targetSize: 16, colors: 12 });
    const b = pixelArt(build(), { targetSize: 16, colors: 12 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});
