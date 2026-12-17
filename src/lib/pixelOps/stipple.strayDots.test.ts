import { describe, expect, it } from 'vitest';

import { stipple } from './stipple';
import type { RgbaImage } from './rgbaImage';

/** 360×360 white layer with a black 10×10 square at (10..19, 10..19). */
function whiteWithSquare(): RgbaImage {
  const width = 360;
  const height = 360;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 10; y <= 19; y += 1) {
    for (let x = 10; x <= 19; x += 1) {
      const i = (y * width + x) * 4;
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
    }
  }
  return { width, height, data };
}

/** Count pixels darker than 250 that lie more than `margin` px outside the square. */
function strayDarkPixels(img: RgbaImage, margin: number): number {
  let n = 0;
  for (let y = 0; y < img.height; y += 1) {
    for (let x = 0; x < img.width; x += 1) {
      const outside = x < 10 - margin || x > 19 + margin || y < 10 - margin || y > 19 + margin;
      if (outside && img.data[(y * img.width + x) * 4] < 250) n += 1;
    }
  }
  return n;
}

describe('stipple stray dots on mostly white artwork', () => {
  for (const seed of [1, 7, 42]) {
    it(`draws no dots on blank paper away from the ink (seed ${seed})`, () => {
      const out = stipple(whiteWithSquare(), { seed });
      expect(strayDarkPixels(out, 5)).toBe(0);
    });
  }

  it('still draws dots on the square itself', () => {
    const out = stipple(whiteWithSquare(), { seed: 1 });
    let ink = 0;
    for (let y = 5; y <= 24; y += 1) {
      for (let x = 5; x <= 24; x += 1) {
        if (out.data[(y * out.width + x) * 4] < 250) ink += 1;
      }
    }
    expect(ink).toBeGreaterThan(0);
  });
});
