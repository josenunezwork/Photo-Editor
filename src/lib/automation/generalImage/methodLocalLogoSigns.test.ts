import { expect, it } from 'vitest';

import { hasLetteringOverEdge } from './methodLocalLettering';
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

/** A product without a straight side. One that is a box itself stays held for its shadow. */
const vase = (x: number, y: number) => Math.hypot((x - 300) / 100, (y - 330) / 150) < 1;

/** A soft shadow beside the product, falling in bands as a clean studio photo has it. */
const shade = (x: number, y: number): Color => { const level = 224 - 5 * Math.max(0, 10 - Math.floor(Math.hypot(x - 420, (y - 470) * 2) / 5)); return [level, level, level]; };

it('takes a shadow in bands for no logo, but lets no photo go for it whose outline took a mark in', () => {
  const clean = drawn((x, y) => vase(x, y) ? WOOD : shade(x, y), vase);
  expect(findLogoSign(clean.raster, clean.alpha)).toBeNull();
  // A leather tag has a color of its own too, but it shades off.
  const tagged = drawn((x, y) => Math.abs(x - 300) < 9 && Math.abs(y - 300) < 30 ? [150 + (y - 270), 90 + (y - 270), 50 + (y - 270) / 2] : vase(x, y) ? [60, 70, 96] : shade(x, y), vase);
  expect(findLogoSign(tagged.raster, tagged.alpha)).toBeNull();
  const badge = (x: number, y: number) => Math.hypot(x - 200, y - 300) < 36, tone = (x: number): Color => x < 200 ? [60, 90, 210] : [230, 60, 130];
  const badged = drawn((x, y) => badge(x, y) ? tone(x) : vase(x, y) ? WOOD : shade(x, y), (x, y) => vase(x, y) || badge(x, y));
  expect(findLogoSign(badged.raster, badged.alpha)).toBe('across-the-product');
  // A mark beside the product leaves with the ground, so it must not stand for the one that stays.
  const corner = letters(12, 40), both = drawn((x, y) => corner(x, y) ? INK : badge(x, y) ? tone(x) : vase(x, y) ? WOOD : shade(x, y), (x, y) => vase(x, y) || badge(x, y));
  expect(findLogoSign(both.raster, both.alpha)).toBe('across-the-product');
  const name = letters(130, 300), took = (x: number, y: number) => vase(x, y) || x >= 126 && x < 210 && y >= 296 && y < 326;
  const named = drawn((x, y) => name(x, y) ? INK : vase(x, y) ? WOOD : shade(x, y), took);
  expect(findLogoSign(named.raster, named.alpha)).toBe('across-the-product');
});

it.each<[string, (x: number, y: number) => Color | null]>([
  ['a label', (x, y) => Math.abs(x - 300) < 60 && Math.abs(y - 300) < 16 ? letters(242, 290)(x, y) ? [230, 230, 230] : [40, 40, 44] : null],
  ['a ring', (x, y) => Math.abs(Math.hypot(x - 300, y - 300) - 30) < 2 ? [60, 60, 64] : null],
  ['a pale rhomb', (x, y) => Math.abs(x - 300) + Math.abs(y - 300) < 34 ? [190, 190, 188] : null],
  ['a square with a fall of light', (x, y) => { const level = 250 - 2 * (x - 270) - (y - 270) / 2; return Math.abs(x - 300) < 30 && Math.abs(y - 300) < 30 ? [level, level, level] : null; }],
  ['a small oval with a letter', (x, y) => Math.hypot((x - 300) / 26, (y - 300) / 15) >= 1 ? null : Math.abs(x - 300) < 3 && Math.abs(y - 300) < 9 ? [250, 250, 250] : [40, 70, 130]],
  ['a thin green sign', (x, y) => Math.abs(y - 300 + (x - 300) ** 2 / 90) < 5 && Math.abs(x - 300) < 34 ? [31, 111, 92] : null],
  ['a name', (x, y) => letters(240, 290)(x, y) ? [40, 40, 44] : null],
])('lets no photo go for its shadow with %s on the product', (_, mark) => {
  const { raster, alpha } = drawn((x, y) => mark(x, y) ?? (vase(x, y) ? [120, 120, 124] : shade(x, y)), vase);
  expect(findLogoSign(raster, alpha)).toBe('across-the-product');
});

it.each([
  ['four colors', (x: number): Color => ([[47, 111, 228], [219, 58, 47], [242, 181, 24], [44, 156, 80]] as const)[Math.floor(x / 20) % 4]!],
  ['two tones', (x: number): Color => x < 80 || x > 300 && x < 395 ? [27, 37, 48] : [224, 74, 31]],
  ['a fall of color', (x: number): Color => [255 - x, 60 + x / 2, 120 + x / 2]],
])('sees a name in %s, in a corner and over the edge', (_, ink) => {
  const corner = letters(12, 40), edge = letters(330, 300);
  const photo = (name: (x: number, y: number) => boolean) => drawn((x, y) => name(x, y) ? ink(x) : product(x, y) ? WOOD : shade(x, y), product);
  const first = photo(corner), second = photo(edge);
  expect(findLogoSign(first.raster, first.alpha)).toBe('on-the-ground');
  expect(findLogoSign(second.raster, second.alpha)).toBe('across-the-product');
});

it('sees a white name by its shadow alone', () => {
  const name = letters(40, 40), soft = (x: number, y: number) => name(x - 3, y - 3) || name(x - 2, y - 2);
  const { raster, alpha } = drawn((x, y) => name(x, y) ? [252, 252, 252] : product(x, y) ? WOOD : soft(x, y) ? [170, 170, 170] : [236, 236, 236], product);
  expect(findLogoSign(raster, alpha)).not.toBeNull();
});

it.each([['beside', 90, 300], ['below', 240, 484]] as const)('sees a white name with a soft shadow that the outline took in %s the product', (_, x0, y0) => {
  const name = letters(x0, y0), CREAM: Color = [214, 206, 194];
  const away = (x: number, y: number) => { for (let r = 0; r < 9; r += 1) for (let k = 0; k < 16; k += 1) if (name(Math.round(x + r * Math.cos(k * Math.PI / 8)), Math.round(y - 2 + r * Math.sin(k * Math.PI / 8)))) return r; return 9; };
  const dim = (color: Color, by: number): Color => [color[0] - by, color[1] - by, color[2] - by];
  const near = (x: number, y: number) => x > x0 - 9 && x < x0 + 144 && y > y0 - 9 && y < y0 + 33 ? away(x, y) : 9;
  const see = (marked: boolean) => { const { raster, alpha } = drawn((x, y) => marked && name(x, y) ? [255, 255, 255] : dim(vase(x, y) ? CREAM : shade(x, y), marked ? 10 * (9 - near(x, y)) : 0), (x, y) => vase(x, y) || marked && near(x, y) < 9); return findLogoSign(raster, alpha); };
  expect(see(true)).toBe('across-the-product');
  expect(see(false)).toBeNull();
});

it('sees a name on its own shadow where no other shadow is, and takes the holes of a thin seat for none', () => {
  const name = letters(240, 484), CREAM: Color = [214, 206, 194], GROUND: Color = [226, 226, 226];
  const away = (x: number, y: number) => { for (let r = 0; r < 9; r += 1) for (let k = 0; k < 16; k += 1) if (name(Math.round(x + r * Math.cos(k * Math.PI / 8)), Math.round(y - 2 + r * Math.sin(k * Math.PI / 8)))) return r; return 9; };
  const near = (x: number, y: number) => x > 231 && x < 384 && y > 475 && y < 517 ? away(x, y) : 9;
  const named = drawn((x, y) => { if (name(x, y)) return [255, 255, 255]; const [r, g, b] = product(x, y) ? CREAM : GROUND, by = 10 * (9 - near(x, y)); return [r - by, g - by, b - by]; }, (x, y) => product(x, y) || near(x, y) < 9);
  expect(findLogoSign(named.raster, named.alpha)).toBe('across-the-product');
  // The same strokes as holes in a dark seat on legs: the seat lies under them, not the ground.
  const chair = (x: number, y: number) => x >= 200 && x < 420 && y >= 480 && y < 512 || y >= 512 && y < 590 && (x - 200) % 210 < 10;
  const seat = drawn((x, y) => name(x, y) || !chair(x, y) ? GROUND : [40, 44, 60], chair);
  const lettering = ({ raster, alpha }: ReturnType<typeof drawn>) => hasLetteringOverEdge(raster, alpha.map(v => v ? 1 : 0), false);
  expect([lettering(named), lettering(seat)]).toEqual([true, false]);
});

it('sees a label and a name over the edge that the outline took in, and a badge on a corner of the product', () => {
  const see = ({ raster, alpha }: ReturnType<typeof drawn>) => seeLogo({ width: raster.width, height: raster.height, rgba: raster.data }, alpha, false);
  const label = (x: number, y: number) => x >= 340 && x < 460 && y >= 300 && y < 350;
  expect(see(drawn((x, y) => label(x, y) ? [200, 50, 40] : product(x, y) ? WOOD : [225, 225, 225], (x, y) => product(x, y) || label(x, y))))
    .toEqual({ logoSeen: 'across-the-product', holds: true });
  const name = letters(330, 300), took = (x: number, y: number) => product(x, y) || x >= 326 && x < 474 && y >= 296 && y < 326;
  expect(see(drawn((x, y) => name(x, y) ? INK : product(x, y) ? WOOD : [225, 225, 225], took)).holds).toBe(true);
  const badge = (x: number, y: number) => x >= 380 && x < 440 && y >= 430 && y < 476;
  expect(see(drawn((x, y) => badge(x, y) ? [146, 72, 182] : product(x, y) ? WOOD : [225, 225, 225], (x, y) => product(x, y) || badge(x, y))).holds).toBe(true);
});

it('leaves a product its own print', () => {
  const name = letters(230, 300), { raster, alpha } = drawn((x, y) => name(x, y) ? INK : product(x, y) ? WOOD : [225, 225, 225], product);
  expect(findLogoSign(raster, alpha)).toBeNull();
});
