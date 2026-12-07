import { describe, expect, it } from 'vitest';

import { clahe, clipHistogram, lumaBin, mappingFromHistogram } from './clahe';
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

function lumaRange(img: RgbaImage): { min: number; max: number } {
  let min = 255;
  let max = 0;
  for (let i = 0; i < img.width * img.height; i += 1) {
    const y = 0.2126 * img.data[i * 4] + 0.7152 * img.data[i * 4 + 1] + 0.0722 * img.data[i * 4 + 2];
    if (y < min) min = y;
    if (y > max) max = y;
  }
  return { min, max };
}

describe('lumaBin', () => {
  it('maps white→255, black→0, and is clamped', () => {
    expect(lumaBin(255, 255, 255)).toBe(255);
    expect(lumaBin(0, 0, 0)).toBe(0);
    expect(lumaBin(300, 300, 300)).toBe(255);
  });
});

describe('clipHistogram', () => {
  it('clips peaks and redistributes the excess, preserving the total', () => {
    const hist = new Float64Array(4);
    hist[0] = 100;
    hist[1] = 0;
    hist[2] = 0;
    hist[3] = 0;
    const before = hist.reduce((a, b) => a + b, 0);
    clipHistogram(hist, 10);
    const after = hist.reduce((a, b) => a + b, 0);
    expect(after).toBeCloseTo(before, 6); // total preserved
    expect(hist[0]).toBeLessThanOrEqual(10 + 90 / 4 + 1e-9); // peak clipped then got its share back
    expect(hist[1]).toBeCloseTo(90 / 4, 6); // empty bins got redistribution
  });

  it('is a no-op when clipValue <= 0', () => {
    const hist = new Float64Array([5, 5, 5, 5]);
    clipHistogram(hist, 0);
    expect(Array.from(hist)).toEqual([5, 5, 5, 5]);
  });
});

describe('mappingFromHistogram', () => {
  it('produces a monotonic non-decreasing mapping within 0..255', () => {
    const hist = new Float64Array(256);
    for (let i = 0; i < 256; i += 1) hist[i] = i; // ramp
    const map = mappingFromHistogram(hist);
    expect(map[0]).toBeGreaterThanOrEqual(0);
    expect(map[255]).toBe(255);
    for (let i = 1; i < 256; i += 1) {
      expect(map[i]).toBeGreaterThanOrEqual(map[i - 1]);
    }
  });

  it('falls back to identity for an empty or single-bin histogram', () => {
    const empty = new Float64Array(256);
    expect(Array.from(mappingFromHistogram(empty))).toEqual(Array.from({ length: 256 }, (_, i) => i));
    const single = new Float64Array(256);
    single[120] = 500;
    expect(Array.from(mappingFromHistogram(single))).toEqual(Array.from({ length: 256 }, (_, i) => i));
  });
});

describe('clahe', () => {
  it('expands the tonal range of a low-contrast image', () => {
    // Luma roughly in [100, 140] — a flat, low-contrast gradient.
    const img = makeImage(64, 64, (x) => {
      const v = 100 + Math.round((x / 63) * 40);
      return [v, v, v, 255];
    });
    const before = lumaRange(img);
    const after = lumaRange(clahe(img, { tilesX: 4, tilesY: 4, clipLimit: 4 }));
    expect(after.max - after.min).toBeGreaterThan(before.max - before.min);
  });

  it('preserves gray (achromatic stays achromatic)', () => {
    const img = makeImage(48, 48, (x, y) => {
      const v = 60 + ((x + y) % 80);
      return [v, v, v, 255];
    });
    const out = clahe(img, { tilesX: 4, tilesY: 4 });
    for (let i = 0; i < out.width * out.height; i += 1) {
      const r = out.data[i * 4];
      const g = out.data[i * 4 + 1];
      const b = out.data[i * 4 + 2];
      expect(Math.abs(r - g)).toBeLessThanOrEqual(1);
      expect(Math.abs(g - b)).toBeLessThanOrEqual(1);
    }
  });

  it('handles a uniform image without NaN or blow-out and preserves alpha', () => {
    const img = makeImage(32, 32, () => [128, 128, 128, 200]);
    const out = clahe(img, { tilesX: 4, tilesY: 4 });
    for (let i = 0; i < out.data.length; i += 1) {
      expect(Number.isNaN(out.data[i])).toBe(false);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(200); // alpha preserved
    }
  });

  it('is deterministic for the same input and options', () => {
    const build = () => makeImage(40, 40, (x, y) => [(x * 6) % 256, (y * 6) % 256, ((x + y) * 3) % 256, 255]);
    const a = clahe(build(), { tilesX: 5, tilesY: 5, clipLimit: 3 });
    const b = clahe(build(), { tilesX: 5, tilesY: 5, clipLimit: 3 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });

  it('keeps all output bytes in range', () => {
    const img = makeImage(50, 30, (x, y) => [(x * 9) % 256, (y * 11) % 256, ((x * y) % 200) + 30, 255]);
    const out = clahe(img, { clipLimit: 2 });
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
  });
});

describe('clahe hidden RGB under alpha 0', () => {
  // Left half: opaque ramp. Right half: alpha 0 carrying arbitrary hidden RGB.
  const build = (hidden: number): RgbaImage =>
    makeImage(32, 16, (x, y) => (x < 16 ? [40 + x * 8 + y, 60 + x * 6, 90 + y * 4, 255] : [hidden, hidden, hidden, 0]));

  it('does not let the hidden colour change visible pixels, and leaves it untouched', () => {
    const run = (i: RgbaImage) => clahe(i, { tilesX: 2, tilesY: 2 });
    const a = run(build(255));
    const b = run(build(0));
    for (let p = 0; p < 32 * 16; p += 1) {
      const i = p * 4;
      if (a.data[i + 3] === 0) {
        expect([a.data[i], a.data[i + 1], a.data[i + 2]]).toEqual([255, 255, 255]);
        expect([b.data[i], b.data[i + 1], b.data[i + 2]]).toEqual([0, 0, 0]);
      } else {
        expect(Array.from(a.data.slice(i, i + 4))).toEqual(Array.from(b.data.slice(i, i + 4)));
      }
    }
  });
});
