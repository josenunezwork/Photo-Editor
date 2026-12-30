import { expect, it } from 'vitest';

import { clear, clearDrawn } from './clear';
import type { Picture } from './pictures';

const WIDE = 300, HIGH = 240, BOX = [90, 60, 170, 180];
/** Light that falls off to the right, with grain; `paint` lays things on it. */
function ground(paint: (x: number, y: number) => readonly number[] | null, grain = 3): Picture {
  const data = new Uint8ClampedArray(WIDE * HIGH * 4);
  let seed = 5;
  for (let y = 0; y < HIGH; y += 1) for (let x = 0; x < WIDE; x += 1) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const at = (y * WIDE + x) * 4, by = ((seed >> 8) % 1000 / 500 - 1) * grain, own = paint(x, y);
    for (let c = 0; c < 3; c += 1) data[at + c] = own ? own[c]! : 210 - x * 0.12 + by - c * 6;
    data[at + 3] = 255;
  }
  return { width: WIDE, height: HIGH, left: 0, top: 0, data };
}
const isIn = (x: number, y: number, [left, top, right, bottom]: readonly number[]): boolean => x >= left! && x < right! && y >= top! && y < bottom!;
const bottle = (x: number, y: number): readonly number[] | null => (isIn(x, y, [105, 75, 150, 160]) ? [40, 60, 80] : isIn(x, y, [150, 150, 162, 162]) ? [150, 146, 140] : null);

it('lets the light and the grain go on where the thing and its shadow were', () => {
  const bare = ground(() => null), now = clear(ground(bottle), BOX);
  let off = 0, grain = 0, count = 0;
  for (let y = 80; y < 155; y += 1) for (let x = 110; x < 145; x += 1) { const at = (y * WIDE + x) * 4; off += now.data[at]! - bare.data[at]!; grain += (now.data[at]! - (210 - x * 0.12)) ** 2; count += 1; }
  expect(Math.abs(off / count)).toBeLessThan(1);
  expect(Math.sqrt(grain / count)).toBeGreaterThan(1.2);
  expect(Math.sqrt(grain / count)).toBeLessThan(2.4);
});

it('changes nothing of a neighbor that only reaches into the box, nor anything far from it', () => {
  const hook = (x: number, y: number): boolean => isIn(x, y, [20, 100, 96, 112]), photo = ground((x, y) => (hook(x, y) ? [180, 90, 60] : bottle(x, y))), now = clear(photo, BOX);
  for (let y = 0; y < HIGH; y += 1) for (let x = 0; x < WIDE; x += 1) if (hook(x, y) || !isIn(x, y, [80, 50, 180, 190])) { const at = (y * WIDE + x) * 4; if (now.data[at] !== photo.data[at]) throw new Error(`changed at ${x.toString()}, ${y.toString()}`); }
  expect(now.data[(120 * WIDE + 120) * 4]).toBeGreaterThan(180);
});

it.each([
  ['a thing that goes on past the box', (x: number, y: number) => (isIn(x, y, [105, 75, 280, 160]) ? [40, 60, 80] : null)],
  ['a thing that touches one that stays', (x: number, y: number) => (isIn(x, y, [150, 90, 290, 110]) ? [180, 90, 60] : bottle(x, y))],
  ['two surfaces', (x: number, y: number) => bottle(x, y) ?? (y > 120 ? [120, 90, 60] : null)],
  ['a pattern', (x: number, y: number) => bottle(x, y) ?? ((x >> 3) % 2 ? [150, 120, 90] : null)],
  ['nothing in the box', () => null],
] as const)('refuses %s', (_, paint) => { expect(() => clear(ground(paint), BOX)).toThrow(/^clear: /u); });

it('finds the thing in a piece that was cut out of a larger photo', () => {
  const photo = ground(bottle), now = clear({ ...photo, left: 400, top: 250 }, BOX);
  expect([now.left, now.top]).toEqual([400, 250]);
  expect(now.data).toEqual(clear(photo, BOX).data);
});

const OUTLINE = [103, 73, 152, 73, 152, 148, 164, 148, 164, 164, 103, 164];
it('takes what was drawn off an even ground', () => {
  const now = clearDrawn(ground(bottle), [OUTLINE]), at = (x: number, y: number): number => now.data[(y * WIDE + x) * 4]!;
  expect([at(120, 120) > 180, at(156, 156) > 180]).toEqual([true, true]);
});
it('takes no small thing along that stands beside the outline', () => {
  expect(() => clearDrawn(ground((x, y) => (isIn(x, y, [158, 76, 164, 84]) ? [180, 90, 60] : bottle(x, y))), [OUTLINE])).toThrow(/imagine/u);
});
it('leaves it to the app where another thing hangs together with what was drawn', () => {
  expect(() => clearDrawn(ground((x, y) => (isIn(x, y, [150, 90, 190, 130]) ? [180, 90, 60] : bottle(x, y))), [OUTLINE])).toThrow(/imagine/u);
});
it('leaves it to the app where a line of the ground runs behind what was drawn', () => {
  const table = (x: number, y: number): readonly number[] | null => (isIn(x, y, [30, 30, 270, 205]) ? [40, 60, 80] : y >= 110 && y < 116 ? [140, 134, 128] : null);
  expect(() => clearDrawn(ground(table), [[28, 28, 272, 28, 272, 207, 28, 207]])).toThrow(/imagine/u);
});

it('lays no block of a shade beside the place into it: letters on a round glaze leave only its light', () => {
  // The light lies flat in the middle and falls off fast at the sides, as on a mug.
  const light = (x: number): number => 230 - 30 * Math.abs((x - 150) / 78) ** 6, bare = (x: number, y: number): readonly number[] => { const one = light(x) + (x * 7 + y * 13) % 3 - 1; return [one, one, one]; };
  const { data } = clear(ground((x, y) => (x > 118 && x < 182 && y > 80 && y < 160 && y % 16 < 9 && x % 10 < 6 ? [60, 60, 60] : bare(x, y))), [112, 74, 188, 166]), means: number[][] = [];
  // Means of four by four, for grain is none of it.
  for (let y = 80; y < 160; y += 4) means.push(Array.from({ length: 16 }, (_, n) => { let sum = 0; for (let v = 0; v < 4; v += 1) for (let u = 0; u < 4; u += 1) sum += data[((y + v) * WIDE + 118 + n * 4 + u) * 4]! / 16; return sum; }));
  const steps = means.flatMap((row, j) => row.flatMap((one, i) => [Math.abs(one - (row[i + 1] ?? one)), Math.abs(one - (means[j + 1]?.[i] ?? one))]));
  expect(Math.max(...steps)).toBeLessThan(1.15);
});
