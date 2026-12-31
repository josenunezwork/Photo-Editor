import { expect, it } from 'vitest';

import { clear, clearDrawn } from './clear';
import { seen } from './photoTools';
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

it('runs the light of a round thing through where letters were', () => {
  // As on a mug, dark to both sides.
  const light = (x: number, c: number): number => 225 - ((x - 130) / 11) ** 2 - c * 2, letter = (x: number, y: number): boolean => isIn(x, y, [98, 70, 164, 172]) && x % 16 < 6 && y % 30 < 18;
  const now = clear(ground((x, y) => (letter(x, y) ? [60, 70, 80] : [0, 1, 2].map((c) => light(x, c) + ((x * 31 + y * 17) % 3) - 1))), BOX);
  let most = 0;
  for (let y = 70; y < 170; y += 5) for (let x = 100; x < 160; x += 5) { let sum = 0; for (let v = 0; v < 5; v += 1) for (let u = 0; u < 5; u += 1) sum += now.data[((y + v) * WIDE + x + u) * 4]! / 25; most = Math.max(most, Math.abs(sum - light(x + 2, 0))); }
  expect(most).toBeLessThan(6);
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
it('carries a line of the ground on behind what was drawn', () => {
  const table = (x: number, y: number): readonly number[] | null => (isIn(x, y, [30, 30, 270, 205]) ? [40, 60, 80] : y >= 110 && y < 116 ? [140, 134, 128] : null);
  const { data } = clearDrawn(ground(table), [[28, 28, 272, 28, 272, 207, 28, 207]]), at = (x: number, y: number): number => data[(y * WIDE + x) * 4]!;
  // The line, and the falling light on both sides of it.
  expect([[60, 113, 140], [150, 113, 140], [240, 113, 140], [150, 60, 192], [150, 170, 192]].every(([x, y, is]) => Math.abs(at(x!, y!) - is!) < 12)).toBe(true);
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

it('takes words off a mug though the mug ends not far from them, but no thing that goes on past the box', () => {
  const mug = (more: (x: number, y: number) => boolean) => (x: number, y: number): readonly number[] | null => (more(x, y) || (isIn(x, y, [105, 100, 155, 130]) && x % 12 < 5) ? [40, 60, 80] : isIn(x, y, [88, 70, 172, 160]) ? null : [252, 252, 252]), box = [98, 92, 162, 138];
  const now = clear(ground(mug(() => false)), box), at = (x: number, y: number): number => now.data[(y * WIDE + x) * 4]!;
  expect([at(108, 115), at(132, 115)].every((one) => Math.abs(one - 195) < 8)).toBe(true);
  expect(() => clear(ground(mug((x, y) => isIn(x, y, [120, 74, 140, 156]))), box)).toThrow(/imagine/u);
});
it('runs the light through where it changes as no curve does, and refuses where a thing runs over the edge or the photo ends', () => {
  const wall = (more: (x: number, y: number) => boolean): Picture => { const one = ground((x, y) => (more(x, y) || isIn(x, y, [105, 75, 160, 165]) ? [150, 70, 40] : null), 1); one.data.forEach((was, at) => { if (at % 4 < 3) { const x = Math.floor(at / 4) % WIDE, y = Math.floor(at / 4 / WIDE); one.data[at] = was + 38 / (1 + Math.exp((Math.hypot(x - 130, y - 215) - 45) / 7)) - 30 / (1 + Math.exp((Math.hypot(x - 230, y - 40) - 50) / 9)); } }); return one; };
  const now = clear(wall(() => false), [104, 74, 161, 166]), at = (x: number, y: number): number => now.data[(y * WIDE + x) * 4]!;
  expect([at(110, 80), at(130, 120), at(155, 100)].every((one) => one > 170)).toBe(true);
  expect(() => clear(wall((x, y) => isIn(x, y, [120, 100, 200, 110])), [104, 74, 161, 166])).toThrow(/imagine/u);
});
it('tells a place by its sides as well as by its four numbers', () => {
  const place = seen(ground(() => null), [10, 20, 30, 40]) as number[] & { left?: number; bottom?: number };
  expect([[...place], place.left, place.bottom]).toEqual([[10, 20, 30, 40], 10, 40]);
});

it('lets stand what is named as staying, though it lies in the box or the outline', () => {
  const cup = [185, 90, 215, 150], both = ground((x, y) => (isIn(x, y, cup) ? [150, 150, 152] : bottle(x, y))), stay = [181, 86, 219, 86, 219, 154, 181, 154];
  const at = (now: Picture, x: number, y: number): number[] => [...now.data.subarray((y * WIDE + x) * 4, (y * WIDE + x) * 4 + 3)];
  for (const now of [clear(both, [90, 60, 230, 180], [], [stay]), clearDrawn(both, [[95, 65, 228, 65, 228, 172, 95, 172]], [stay])]) {
    expect(at(now, 200, 120)).toEqual([150, 150, 152]);
    expect(at(now, 125, 120)[0]).toBeGreaterThan(180);
  }
});

it('takes no silver thing between two outlines for their shadow', () => {
  const three = ground((x, y) => (isIn(x, y, [60, 80, 110, 160]) || isIn(x, y, [180, 80, 230, 160]) ? [120, 80, 50] : isIn(x, y, [130, 90, 160, 150]) ? [150, 150, 152] : null));
  expect(() => clearDrawn(three, [[56, 76, 114, 76, 114, 164, 56, 164], [176, 76, 234, 76, 234, 164, 176, 164]])).toThrow('something else stands beside');
});
