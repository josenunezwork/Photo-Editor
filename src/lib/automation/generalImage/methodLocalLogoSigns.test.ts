import { expect, it } from 'vitest';

import { letteringOverEdgeAt } from './methodLocalLettering';
import { findLogoSign, seeLogo } from './methodLocalLogoSigns';

/** A product on a ground with a fall of light, and bars like lettering with their left end at `at`. */
function photo(at?: readonly [number, number], step = 14) {
  const width = 600, height = 600, data = new Uint8Array(width * height * 4).fill(255), alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x, product = x >= 200 && x < 400 && y >= 180 && y < 480;
    const bar = at !== undefined && x >= at[0] && x < at[0] + 120 && y >= at[1] && y < at[1] + 20 && (x - at[0]) % 12 < 5;
    data.fill((product ? 96 : 205 + Math.round(y / 40)) + (bar ? step : 0), i * 4, i * 4 + 3);
    if (product) alpha[i] = 255;
  }
  return findLogoSign({ width, height, data }, alpha)?.sign ?? null;
}

it('sees no logo in a clean photo, and pale lettering on the ground', () => {
  expect(photo()).toBeNull();
  expect(photo([30, 40])).toBe('on-the-ground');
});

it('says where it saw something, and whether it lies on the background or right beside the product', () => {
  const wide = (x0: number, y0: number) => drawn((x, y) => x >= x0 && x < x0 + 120 && y >= y0 && y < y0 + 20 && (x - x0) % 12 < 5 ? INK : product(x, y) ? WOOD : [225, 225, 225], product);
  const at = (x0: number, y0: number) => { const { raster, alpha } = wide(x0, y0); return findLogoSign(raster, alpha)?.place; };
  expect([at(30, 40), at(440, 540), at(340, 300), at(96, 330)]).toEqual([{ near: 'background', at: 'top-left' }, { near: 'background', at: 'bottom-right' },
    { near: 'beside', at: 'right' }, { near: 'beside', at: 'left' }]);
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
    return findLogoSign({ width, height, data }, alpha)?.sign ?? null;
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

it('sees a name on its own soft shadow, and takes the holes of a thin seat for none', () => {
  const name = letters(240, 484), CREAM: Color = [214, 206, 194], GROUND: Color = [226, 226, 226];
  const away = (x: number, y: number) => { for (let r = 0; r < 9; r += 1) for (let k = 0; k < 16; k += 1) if (name(Math.round(x + r * Math.cos(k * Math.PI / 8)), Math.round(y - 2 + r * Math.sin(k * Math.PI / 8)))) return r; return 9; };
  const near = (x: number, y: number) => x > 231 && x < 384 && y > 475 && y < 517 ? away(x, y) : 9;
  const named = drawn((x, y) => { if (name(x, y)) return [255, 255, 255]; const [r, g, b] = product(x, y) ? CREAM : GROUND, by = 10 * (9 - near(x, y)); return [r - by, g - by, b - by]; }, (x, y) => product(x, y) || near(x, y) < 9);
  expect(findLogoSign(named.raster, named.alpha)?.sign).toBe('across-the-product');
  // The same strokes as holes in a dark seat on legs: the seat lies under them, not the ground.
  const chair = (x: number, y: number) => x >= 200 && x < 420 && y >= 480 && y < 512 || y >= 512 && y < 590 && (x - 200) % 210 < 10;
  const seat = drawn((x, y) => name(x, y) || !chair(x, y) ? GROUND : [40, 44, 60], chair);
  const lettering = ({ raster, alpha }: ReturnType<typeof drawn>) => letteringOverEdgeAt(raster, alpha.map(v => v ? 1 : 0)) !== null;
  expect([lettering(named), lettering(seat)]).toEqual([true, false]);
});

it('sees a label and a name over the edge that the outline took in, and a badge on a corner of the product', () => {
  const see = ({ raster, alpha }: ReturnType<typeof drawn>) => seeLogo({ width: raster.width, height: raster.height, rgba: raster.data }, alpha, false);
  const label = (x: number, y: number) => x >= 340 && x < 460 && y >= 300 && y < 350;
  expect(see(drawn((x, y) => label(x, y) ? [200, 50, 40] : product(x, y) ? WOOD : [225, 225, 225], (x, y) => product(x, y) || label(x, y))))
    .toEqual({ logoSeen: 'across-the-product', holds: true, logoPlace: { near: 'over', at: 'right' } });
  const name = letters(330, 300), took = (x: number, y: number) => product(x, y) || x >= 326 && x < 474 && y >= 296 && y < 326;
  expect(see(drawn((x, y) => name(x, y) ? INK : product(x, y) ? WOOD : [225, 225, 225], took)).holds).toBe(true);
  const badge = (x: number, y: number) => x >= 380 && x < 440 && y >= 430 && y < 476;
  expect(see(drawn((x, y) => badge(x, y) ? [146, 72, 182] : product(x, y) ? WOOD : [225, 225, 225], (x, y) => product(x, y) || badge(x, y))).holds).toBe(true);
});

it('sees a flat shape with the grain of a photo that runs over the edge, and takes ground, a black foot and a foot like the product for none', () => {
  const GRAY: Color = [225, 225, 225], diamond = (x: number, y: number) => Math.abs(x - 300) + Math.abs(y - 478) < 44;
  const see = ([r, g, b]: Color) => {
    const { raster, alpha } = drawn((x, y) => { const by = (x * 7 + y * 13) % 11 - 5; return diamond(x, y) ? [r + by, g + by, b + by] : product(x, y) ? WOOD : GRAY; }, (x, y) => product(x, y) || diamond(x, y));
    return findLogoSign(raster, alpha)?.place ?? null;
  };
  expect(see([200, 50, 40])).toEqual({ near: 'over', at: 'bottom' });
  expect([see([222, 223, 224]), see([30, 30, 32]), see([138, 110, 82])]).toEqual([null, null, null]);
});

it('leaves a product its own print', () => {
  const name = letters(230, 300), { raster, alpha } = drawn((x, y) => name(x, y) ? INK : product(x, y) ? WOOD : [225, 225, 225], product);
  expect(findLogoSign(raster, alpha)).toBeNull();
});
