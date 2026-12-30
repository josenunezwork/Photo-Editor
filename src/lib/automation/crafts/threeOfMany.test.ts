import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { spreadOver, threeOfMany } from './threeOfMany';

type Color = readonly [number, number, number, number?];

/** A block in the middle third of an even ground. */
function photo(width: number, height: number, ground: Color, thing: Color): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const isIn = x > width / 3 && x < width * 2 / 3 && y > height / 3 && y < height * 2 / 3, [r, g, b, a = 255] = isIn ? thing : ground;
    data.set([r, g, b, a], (y * width + x) * 4);
  }
  return { width, height, data };
}
const many = (count: number, make: (n: number) => Pixels): Pixels[] => Array.from({ length: count }, (_, n) => make(n));
const bright = (n: number): Pixels => photo(48, 48, [236, 236, 236], [60 + n, 60, 120]);
const darkTall = (n: number): Pixels => photo(32, 64, [28, 28, 30], [100 + n, 90, 80]);
const warmClose = (n: number): Pixels => photo(64, 64, [205, 120 + n, 60], [205, 120 + n, 60]);

describe('three of very many photos', () => {
  it('takes one of each kind where the first three are all of one kind', () => {
    const folder = [...many(20, bright), ...many(5, darkTall), ...many(5, warmClose)], kindOf = (at: number): string => (at < 20 ? 'bright' : at < 25 ? 'dark' : 'warm');
    expect([0, 1, 2].map(kindOf)).toEqual(['bright', 'bright', 'bright']);
    expect(threeOfMany(folder).map(kindOf)).toEqual(['bright', 'dark', 'warm']);
  });

  it('keeps the first three of a folder that is all alike, and writes into no picture', () => {
    const folder = many(12, () => bright(0)), before = folder[0]!.data.slice();
    expect(threeOfMany(folder)).toEqual([0, 1, 2]);
    expect(folder[0]!.data).toEqual(before);
  });

  it('has a file without a small picture among the three, and does without any', () => {
    expect(threeOfMany([...many(6, bright), null, ...many(3, darkTall)])).toContain(6);
    expect(threeOfMany([null, null, null, null])).toEqual([0, 1, 2]);
    expect(threeOfMany([bright(0), darkTall(0)])).toEqual([0, 1]);
  });

  it('takes a clear ground for white, not for black', () => {
    const white = photo(48, 48, [255, 255, 255], [60, 60, 120]), clear = photo(48, 48, [0, 0, 0, 0], [60, 60, 120]);
    expect(threeOfMany([...many(10, () => white), darkTall(0), warmClose(0), clear])).toEqual([0, 10, 11]);
  });

  it('looks at 48 of 800 files, and at every angle where each product was shot in eight', () => {
    const files = Array.from({ length: 800 }, (_, n) => n), some = spreadOver(files);
    expect(some).toHaveLength(48);
    expect(new Set(some.map((n) => n % 8)).size).toBe(8);
    expect(spreadOver(files.slice(0, 20))).toEqual(files.slice(0, 20));
  });
});
