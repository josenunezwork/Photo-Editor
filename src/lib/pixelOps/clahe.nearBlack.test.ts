import { describe, expect, it } from 'vitest';

import { clahe } from './clahe';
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

// Saturated near-black pixels (luma below 1) used to take a grey branch that wrote the new luma to
// R, G and B equally, so dark navy and deep-red shadows lost their hue.
describe('clahe near-black hue', () => {
  it('keeps a uniform dark navy layer blue', () => {
    const img = makeImage(16, 16, () => [0, 0, 10, 255]);
    const out = clahe(img);
    for (let p = 0; p < 16 * 16; p += 1) {
      const r = out.data[p * 4];
      const g = out.data[p * 4 + 1];
      const b = out.data[p * 4 + 2];
      expect(b).toBeGreaterThan(r);
      expect(b).toBeGreaterThan(g);
      expect(out.data[p * 4 + 3]).toBe(255);
    }
  });

  // (12,0,0) has luma 2.55; (4,0,0) has luma 0.85 and fell into the old grey branch.
  it.each([12, 4])('keeps a (%i,0,0) patch red inside a mid-grey image', (red) => {
    const size = 64;
    const inPatch = (x: number, y: number): boolean => x >= 16 && x < 48 && y >= 16 && y < 48;
    const img = makeImage(size, size, (x, y) => (inPatch(x, y) ? [red, 0, 0, 255] : [128, 128, 128, 255]));
    const out = clahe(img);
    let reddened = 0;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        if (!inPatch(x, y)) continue;
        const i = (y * size + x) * 4;
        const r = out.data[i];
        const g = out.data[i + 1];
        const b = out.data[i + 2];
        // R is never beaten by another channel anywhere in the patch.
        expect(r).toBeGreaterThanOrEqual(g);
        expect(r).toBeGreaterThanOrEqual(b);
        if (r > g && r > b) reddened += 1;
      }
    }
    // The patch core (tiles whose neighbours are all inside the patch) stays visibly red.
    expect(reddened).toBeGreaterThanOrEqual(16 * 16);
  });

  it('leaves pure black black and never produces NaN', () => {
    const img = makeImage(16, 16, (x) => (x < 8 ? [0, 0, 0, 255] : [0, 0, 1, 255]));
    const out = clahe(img);
    for (let i = 0; i < out.data.length; i += 1) expect(Number.isNaN(out.data[i])).toBe(false);
    for (let p = 0; p < 16 * 16; p += 1) {
      expect(out.data[p * 4]).toBe(out.data[p * 4 + 1]);
    }
  });
});
