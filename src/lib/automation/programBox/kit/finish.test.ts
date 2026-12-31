import { expect, it } from 'vitest';

import { change, fill } from './pictures';
import { recolor } from './recolor';

it('matte makes a gleam weaker and gloss makes it stronger, while print and the color itself stay', () => {
  // A green tin with a gleam down its middle and a cream print.
  const tin = change(fill(240, 240, '#2f6b46'), (r, g, b, a, x, y) => { if (y > 180 && y < 210 && x > 40 && x < 90) return [246, 238, 220, a]; const by = 0.75 * Math.exp(-(((x - 150) / 16) ** 2)); return [r + (255 - r) * by, g + (255 - g) * by, b + (255 - b) * by, a]; });
  const at = (finish: 'matte' | 'gloss' | undefined, x: number, y: number): number[] => [...recolor(tin, '#1f2a52', finish && { finish }).data.subarray((y * 240 + x) * 4, (y * 240 + x) * 4 + 3)], light = (one: number[]): number => one.reduce((sum, value) => sum + value, 0);
  expect(light(at('matte', 150, 90))).toBeLessThan(light(at(undefined, 150, 90)) * 0.8);
  expect(light(at('gloss', 135, 90)) + light(at('gloss', 150, 90))).toBeGreaterThan(light(at('matte', 135, 90)) + light(at('matte', 150, 90)) + 60);
  for (const finish of ['matte', 'gloss'] as const) { at(finish, 60, 195).forEach((one, c) => { expect(Math.abs(one - [246, 238, 220][c]!)).toBeLessThan(4); }); at(finish, 20, 90).forEach((one, c) => { expect(Math.abs(one - at(undefined, 20, 90)[c]!)).toBeLessThan(6); }); }
  expect(() => recolor(tin, '#1f2a52', { finish: 'shiny' as 'gloss' })).toThrow(/'matte', 'satin' or 'gloss'/u);
});
