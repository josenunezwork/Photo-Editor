import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';

import { inNewLight } from './newLight';

const SIDE = 160, CELL = 8, CELLS = SIDE / CELL, PHOTO = { width: 300, height: 240 }, BOX = { left: 60, top: 40, right: 60 + SIDE, bottom: 40 + SIDE };
type Light = (x: number, c: number) => number;
interface Ink { readonly paper: number; readonly dark: number }
const PAPER: Ink = { paper: 200, dark: 60 };

/** A print of dark and light squares, the same again for each seed. */
function print(seed: number): boolean[] {
  let next = seed;
  return Array.from({ length: CELLS * CELLS }, () => { next = (next * 1103515245 + 12345) % 2147483648; return Math.floor(next / 65536) % 3 === 0; });
}
const valueAt = (of: readonly boolean[], { dark, paper }: Ink, x: number, y: number): number => (of[Math.floor(y / CELL) * CELLS + Math.floor(x / CELL)] ? dark : paper);
const lit = (value: number, by: number): number => encodeLinear(SRGB8_TO_LINEAR[value]! * by);

function thing(of: readonly boolean[], ink = PAPER): Pixels {
  const data = new Uint8ClampedArray(SIDE * SIDE * 4);
  for (let p = 0; p < SIDE * SIDE; p += 1) { const v = valueAt(of, ink, p % SIDE, Math.floor(p / SIDE)); data.set([v, v, v, 255], p * 4); }
  return { width: SIDE, height: SIDE, data };
}
/** The whole picture as a model gives it back, the thing `dx`, `dy` beside its place. */
function drawing(of: readonly boolean[], light: Light, { dx = 0, dy = 0, ink = PAPER } = {}): Pixels {
  const { height, width } = PHOTO, data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p += 1) {
    const x = p % width - BOX.left - dx, y = Math.floor(p / width) - BOX.top - dy, isIn = x >= 0 && y >= 0 && x < SIDE && y < SIDE, v = isIn ? valueAt(of, ink, x, y) : 90;
    data.set([0, 1, 2].map((c) => (isIn ? lit(v, light(x, c)) : v)), p * 4);
    data[p * 4 + 3] = 255;
  }
  return { width, height, data };
}
/** A window on the right, a little warm. */
const window: Light = (x, c) => (0.5 + 0.8 * x / SIDE) * (c === 2 ? 0.9 : 1);
/** Mean distance from the thing as it would truly look in this light. */
function wrongBy({ data }: Pixels, of: readonly boolean[], light: Light): number {
  let sum = 0;
  for (let p = 0; p < SIDE * SIDE; p += 1) for (let c = 0; c < 3; c += 1) sum += Math.abs(data[p * 4 + c]! - lit(valueAt(of, PAPER, p % SIDE, Math.floor(p / SIDE)), light(p % SIDE, c)));
  return sum / (SIDE * SIDE * 3);
}

describe('inNewLight', () => {
  it('gives a kept thing the light of the scene, where today it keeps its old one, also when it was drawn beside its place', () => {
    const own = print(7), pixels = thing(own), got = inNewLight({ box: BOX, pixels }, PHOTO, drawing(own, window, { dx: 3, dy: -2 }));
    if (!got.ok) throw new Error(got.say);
    expect(got.isLit).toBe(true);
    expect(got.off).toBeGreaterThan(3);
    expect(got.off).toBeLessThan(5);
    expect(wrongBy(got.pixels, own, window)).toBeLessThan(wrongBy(pixels, own, window) * 0.35);
  });

  it('keeps the print of the photo where the model misspelled it', () => {
    const own = print(7), cells = [45, 88, 131, 174, 217, 260, 303, 346], misspelled = own.map((is, n) => (cells.includes(n) ? !is : is)), pixels = thing(own);
    const got = inNewLight({ box: BOX, pixels }, PHOTO, drawing(misspelled, window));
    if (!got.ok) throw new Error(got.say);
    for (const cell of cells) {
      const x = cell % CELLS * CELL + 4, y = Math.floor(cell / CELLS) * CELL + 4, value = got.pixels.data[(y * SIDE + x) * 4]!;
      expect(Math.abs(value - lit(valueAt(own, PAPER, x, y), window(x, 0)))).toBeLessThan(25);
    }
  });

  it('refuses the light of another thing, and of one without any lines', () => {
    expect(inNewLight({ box: BOX, pixels: thing(print(7)) }, PHOTO, drawing(print(11), window))).toMatchObject({ ok: false, why: 'other' });
    const plain = print(7).map(() => false);
    expect(inNewLight({ box: BOX, pixels: thing(plain) }, PHOTO, drawing(plain, window))).toMatchObject({ ok: false, why: 'plain' });
  });

  it('leaves the very same pixels when the light is the same but for the drift of a model', () => {
    const own = print(7), pixels = thing(own), before = pixels.data.slice(), got = inNewLight({ box: BOX, pixels }, PHOTO, drawing(own, () => 1.03));
    expect(got).toMatchObject({ ok: true, isLit: false });
    if (got.ok) expect(got.pixels).toBe(pixels);
    expect(pixels.data).toEqual(before);
  });

  it('does not turn a black label blue', () => {
    const own = print(7), ink = { paper: 40, dark: 12 }, blue: Light = (_, c) => (c === 2 ? 1.6 : 1), got = inNewLight({ box: BOX, pixels: thing(own, ink) }, PHOTO, drawing(own, blue, { ink }));
    if (!got.ok) throw new Error(got.say);
    const cell = own.findIndex((is, n) => !is && n > CELLS * 8 + 8), at = ((Math.floor(cell / CELLS) * CELL + 4) * SIDE + cell % CELLS * CELL + 4) * 4;
    expect(lit(40, 1.6)).toBeGreaterThan(48);
    expect(got.pixels.data[at + 2]!).toBeGreaterThan(40);
    expect(got.pixels.data[at + 2]!).toBeLessThan(48);
  });
});
