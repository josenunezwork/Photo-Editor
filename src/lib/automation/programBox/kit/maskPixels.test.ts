import { expect, it } from 'vitest';

import { grown, nearestSet, nearestWithin, softened } from './maskPixels';

const size = { width: 200, height: 160 };
const coverOf = (at: (x: number, y: number) => number): Uint8Array => Uint8Array.from({ length: size.width * size.height }, (_, p) => at(p % size.width, Math.floor(p / size.width)));

it('lays one closed rim around fur, with no half-clear clouds and no ground between the strands', () => {
  // A body, and strands of half-clear hair that hang from it.
  const fur = coverOf((x, y) => (x < 40 || x > 160 || y < 30 ? 0 : y < 80 ? 255 : y < 100 + (x * 7) % 13 && x % 9 < 2 ? 140 + (x * 5) % 40 : 0)), wide = grown(fur, size, 12);
  for (let x = 50; x < 150; x += 1) for (let y = 80; y < 102; y += 1) expect(wide[y * size.width + x]).toBe(255);
  // One edge a column, not cloud behind cloud.
  for (let x = 50; x < 150; x += 1) { let last = 255; for (let y = 80; y < size.height; y += 1) { const now = wide[y * size.width + x]!; expect(now).toBeLessThanOrEqual(last); last = now; } expect(last).toBe(0); }
});

it('moves a soft, even rim outward as soft as it was', () => {
  const soft = softened(coverOf((x, y) => (x >= 60 && x < 140 && y >= 40 && y < 120 ? 255 : 0)), size, 12), wide = grown(soft, size, 10);
  for (let x = 40; x < 60; x += 1) expect(Math.abs(wide[80 * size.width + x]! - soft[80 * size.width + x + 10]!)).toBeLessThanOrEqual(6);
});

it('finds the same nearest pixel as the walk through everything, up to the distance asked for, and tells of nothing nearer where it did not look', () => {
  let now = 41;
  const next = (to: number): number => (now = (now * 48271) % 0x7fffffff) % to;
  for (const [width, height] of [[1, 1], [1, 90], [90, 1], [37, 120], [121, 64]] as const) for (const many of [0, 1, 2, 9, 200]) for (const most of [0.7, 4, 12.3]) {
    const is = new Uint8Array(width * height), at = { width, height };
    for (let n = 0; n < many; n += 1) is[next(is.length)] = 1;
    const all = nearestSet(is, at, most), some = nearestWithin(is, at, most), facts = ({ dx, dy, far }: typeof all): number[][] => [...is.keys()].map((p) => (far(p) > most ** 2 ? [] : [dx[p]!, dy[p]!]));
    expect(facts(some)).toEqual(facts(all));
    for (let p = 0; p < is.length; p += 1) if (some.isFar[p]) expect(all.far(p)).toBeGreaterThan(most ** 2);
  }
});
