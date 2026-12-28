import { expect, it } from 'vitest';

import { findLogoSign } from './methodLocalLogoSigns';

/** A product on a ground with a fall of light, and bars like lettering with their left end at `at`. */
function photo(at?: readonly [number, number], step = 14) {
  const width = 600, height = 600, data = new Uint8Array(width * height * 4).fill(255), alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x, product = x >= 200 && x < 400 && y >= 180 && y < 480;
    const bar = at !== undefined && x >= at[0] && x < at[0] + 120 && y >= at[1] && y < at[1] + 20 && (x - at[0]) % 12 < 5;
    data.fill((product ? 96 : 205 + Math.round(y / 40)) + (bar ? step : 0), i * 4, i * 4 + 3);
    if (product) alpha[i] = 255;
  }
  return findLogoSign({ width, height, data }, alpha);
}

it('sees no logo in a clean photo, and pale lettering on the ground', () => {
  expect(photo()).toBeNull();
  expect(photo([30, 40])).toBe('on-the-ground');
});

it('names lettering that runs over the edge of the product, which a cut-out would keep', () => {
  expect(photo([340, 300], 40)).toBe('across-the-product');
});

it("takes a product's own stripes for the product, and a badge over the edge of striped goods for a badge", () => {
  const striped = (badge: boolean) => {
    const width = 600, height = 600, data = new Uint8Array(width * height * 4).fill(255), alpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const i = y * width + x, product = x >= 160 && x < 440 && y >= 120 && y < 480;
      const over = badge && x >= 380 && x < 490 && y >= 200 && y < 270;
      if (!product && !over) continue;
      data.set(over ? [170, 40, 40, 255] : (y - 120) % 90 < 6 ? [56, 72, 88, 255] : [70, 90, 110, 255], i * 4);
      alpha[i] = 255;
    }
    return findLogoSign({ width, height, data }, alpha);
  };
  expect(striped(false)).toBeNull();
  expect(striped(true)).toBe('across-the-product');
});
