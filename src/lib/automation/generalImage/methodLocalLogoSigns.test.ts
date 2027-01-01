import { expect, it } from 'vitest';

import { findLogoSign, readLogo, seeLogo } from './methodLocalLogoSigns';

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

type Color = readonly [number, number, number];
/** A drawn photo: `color` gives each pixel, `inside` what the outline holds. */
function drawn(color: (x: number, y: number) => Color, inside: (x: number, y: number) => boolean) {
  const width = 600, height = 600, data = new Uint8Array(width * height * 4).fill(255), alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    data.set(color(x, y), (y * width + x) * 4);
    if (inside(x, y)) alpha[y * width + x] = 255;
  }
  return { raster: { width, height, data }, alpha };
}
const product = (x: number, y: number) => x >= 200 && x < 400 && y >= 180 && y < 480;
const WOOD: Color = [150, 120, 90], INK: Color = [30, 30, 34];
/** Seven letters, each of other strokes, with the left end at `x0`. */
const letters = (x0: number, y0: number) => (x: number, y: number) => {
  const k = Math.floor((x - x0) / 20), u = (x - x0) % 20, v = y - y0;
  if (x < x0 || k > 6 || v < 0 || v >= 22 || u >= 14) return false;
  return u < 4 || (k % 2 === 0 && v < 4) || (k % 3 === 0 && v >= 18) || (k % 4 === 1 && u >= 10);
};

it('takes neither shade that falls in steps nor fur for a logo', () => {
  const shade = drawn((x, y) => {
    if (product(x, y)) return WOOD;
    const far = Math.hypot(x - 420, (y - 470) * 2), level = 214 - 6 * Math.max(0, 5 - Math.floor(far / 22));
    return [level, level, level];
  }, product);
  expect(findLogoSign(shade.raster, shade.alpha)).toBeNull();
  const fur = drawn((x, y) => {
    if (product(x, y)) return WOOD;
    const hair = 190 + 30 * Math.sin(x / 3 + 4 * Math.sin(y / 37)) * Math.sin(y / 11 + 3 * Math.sin(x / 29));
    return [hair, hair - 20, hair - 15];
  }, product);
  expect(findLogoSign(fur.raster, fur.alpha)).toBeNull();
});

it('sees a label and a name over the edge that the outline took in', () => {
  const label = (x: number, y: number) => x >= 340 && x < 460 && y >= 300 && y < 350;
  const labelled = drawn((x, y) => label(x, y) ? [200, 50, 40] : product(x, y) ? WOOD : [225, 225, 225], (x, y) => product(x, y) || label(x, y));
  expect(findLogoSign(labelled.raster, labelled.alpha)).toBe('across-the-product');
  const name = letters(330, 300), took = (x: number, y: number) => product(x, y) || x >= 326 && x < 474 && y >= 296 && y < 326;
  const named = drawn((x, y) => name(x, y) ? INK : product(x, y) ? WOOD : [225, 225, 225], took);
  expect(findLogoSign(named.raster, named.alpha)).toBe('across-the-product');
});

it("leaves a product its own print and its own flat doors", () => {
  const name = letters(230, 300), printed = drawn((x, y) => name(x, y) ? INK : product(x, y) ? WOOD : [225, 225, 225], product);
  expect(findLogoSign(printed.raster, printed.alpha)).toBeNull();
  const gap = (x: number, y: number) => (x - 200) % 100 > 95 || (y - 180) % 100 > 95;
  const cabinet = drawn((x, y) => !product(x, y) ? [225, 225, 225] : gap(x, y) ? INK : [70, 96, 120], product);
  expect(findLogoSign(cabinet.raster, cabinet.alpha)).toBeNull();
  const cap = (x: number, y: number) => x >= 240 && x < 360 && y >= 150 && y < 190, neck = (x: number, y: number) => x >= 265 && x < 335 && y >= 190 && y < 215;
  const capped = drawn((x, y) => cap(x, y) ? [196, 160, 110] : neck(x, y) || product(x, y) && y >= 215 ? [120, 124, 130] : [225, 225, 225], (x, y) => cap(x, y) || neck(x, y) || product(x, y) && y >= 215);
  expect(readLogo(capped.raster, capped.alpha, {})).toBeNull();
});

it('looks into a narrow corner piece of the outline: a badge holds, a cable is only told', () => {
  const cable = (x: number, y: number) => x >= 60 && x < 200 && y >= 462 && y < 468, badge = (x: number, y: number) => Math.hypot(x - 70, y - 530) < 34;
  const around = (x: number, y: number) => x >= 50 && x < 200 && y >= 455 && y < 475;
  const wired = drawn((x, y) => product(x, y) ? WOOD : cable(x, y) ? INK : [225, 225, 225], (x, y) => product(x, y) || around(x, y));
  expect(readLogo(wired.raster, wired.alpha, { reason: 'thinly-attached-matte' })).toBe('unsure');
  const badged = drawn((x, y) => product(x, y) ? WOOD : badge(x, y) ? [150, 30, 40] : [225, 225, 225], (x, y) => product(x, y) || badge(x, y));
  expect(readLogo(badged.raster, badged.alpha, { reason: 'detached-matte' })).toBe('across-the-product');
});

it('holds a photo with a label over the edge or a badge on a corner of the product, and lets a table on flat thin legs through, but says so', () => {
  const see = ({ raster, alpha }: ReturnType<typeof drawn>) => seeLogo({ width: raster.width, height: raster.height, rgba: raster.data }, alpha, false);
  const label = (x: number, y: number) => x >= 340 && x < 460 && y >= 300 && y < 350;
  expect(see(drawn((x, y) => label(x, y) ? [200, 50, 40] : product(x, y) ? WOOD : [225, 225, 225], (x, y) => product(x, y) || label(x, y))))
    .toEqual({ logoSeen: 'across-the-product', holds: true });
  const badge = (x: number, y: number) => x >= 380 && x < 440 && y >= 430 && y < 476;
  expect(see(drawn((x, y) => badge(x, y) ? [146, 72, 182] : product(x, y) ? WOOD : [225, 225, 225], (x, y) => product(x, y) || badge(x, y))).holds).toBe(true);
  const top = (x: number, y: number) => x >= 150 && x < 450 && y >= 120 && y < 330, leg = (x: number, y: number) => y >= 330 && y < 500 && x >= 170 && x < 430 && (x - 170) % 251 < 9;
  expect(see(drawn((x, y) => leg(x, y) ? INK : top(x, y) ? WOOD : [225, 225, 225], (x, y) => top(x, y) || leg(x, y))))
    .toEqual({ logoSeen: 'unsure', holds: false });
});
