import { describe, expect, it } from 'vitest';

import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';

import { inLight, type Laid } from './inLight';

type Rgb = readonly [number, number, number];
const painted = (width: number, height: number, left: number, top: number, color: (x: number, y: number) => Rgb): Laid => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set([...color(x, y).map(encodeLinear), 255], (y * width + x) * 4);
  return { width, height, left, top, data };
};
const isOdd = (x: number, y: number): boolean => ((x >> 3) + (y >> 3)) % 2 === 1;
/** Squares of two grays, linear, under a light. */
const squares = (dark: number, pale: number, [r, g, b]: Rgb = [1, 1, 1]) => (x: number, y: number): Rgb => { const gray = isOdd(x, y) ? pale : dark; return [gray * r, gray * g, gray * b]; };
const scene = (color: (x: number, y: number) => Rgb): Laid => painted(400, 300, 0, 0, color);
const thing = (color: (x: number, y: number) => Rgb): Laid => painted(120, 160, 140, 70, color);
/** Mean linear value of a channel over some columns. */
const mean = ({ data, height, width }: Laid, channel: number, from = 0, to = width): number => {
  let sum = 0;
  for (let y = 0; y < height; y += 1) for (let x = from; x < to; x += 1) sum += SRGB8_TO_LINEAR[data[(y * width + x) * 4 + channel]!]!;
  return sum / height / (to - from);
};
const warmth = (of: Laid): number => Math.log(mean(of, 0) / mean(of, 2));

describe('inLight', () => {
  it('takes more than half of a cool cast away in a warm room', () => {
    const room = scene(squares(0.25, 0.5, [1.1, 1, 0.85])), cool = thing(squares(0.2, 0.4, [0.93, 1, 1.15])), lit = inLight(cool, room);
    expect(Math.abs(warmth(lit) - warmth(room))).toBeLessThan(Math.abs(warmth(cool) - warmth(room)) * 0.5);
  });

  it('leaves a thing on paper as it is, whatever color the paper has', () => {
    const cool = thing(squares(0.2, 0.4, [0.93, 1, 1.15]));
    for (const paper of [[0.5, 0.5, 0.5], [1, 1, 1], [0.8, 0.5, 0.55]] as const) expect(inLight(cool, scene(() => paper), { side: true })).toBe(cool);
  });

  it('leaves alone what is in that light already, and a black thing before a light wall', () => {
    const same = thing(squares(0.25, 0.5, [1.1, 1, 0.85])), black = thing(() => [0.007, 0.007, 0.007]);
    expect(inLight(same, scene(squares(0.25, 0.5, [1.1, 1, 0.85])))).toBe(same);
    expect(inLight(black, scene(squares(0.65, 0.85)))).toBe(black);
  });

  it('is lighter toward the light, only when asked', () => {
    const fromLeft = scene((x, y) => { const gray = 0.3 * Math.exp(-0.2 * (x - 200) / 60) * (isOdd(x, y) ? 1 : 0.8); return [gray, gray, gray]; }), plain = thing(() => [0.3, 0.3, 0.3]);
    const lit = inLight(plain, fromLeft, { side: true }), even = inLight(plain, fromLeft);
    expect(mean(lit, 1, 0, 10) / mean(lit, 1, 110, 120)).toBeGreaterThan(1.2);
    expect(mean(even, 1, 0, 10) / mean(even, 1, 110, 120)).toBeCloseTo(1, 5);
  });

  it('dims a thing in a dim room, but not its glints', () => {
    const shiny = thing((x, y) => (x < 20 && y < 20 ? [0.95, 0.95, 0.95] : [0.4, 0.4, 0.4])), lit = inLight(shiny, scene(squares(0.05, 0.1)));
    expect(lit.data[(100 * 120 + 60) * 4]!).toBeLessThan(shiny.data[(100 * 120 + 60) * 4]! - 30);
    expect(lit.data[(10 * 120 + 10) * 4]!).toBeGreaterThan(225);
  });
});
