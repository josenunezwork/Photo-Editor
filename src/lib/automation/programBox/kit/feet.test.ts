import { createHash } from 'node:crypto';

import { expect, it } from 'vitest';

import { legsOf } from './feet';
import { withoutRoomLight } from './like';
import type { Picture } from './pictures';
import { shadow } from './setting';

type Rgb = readonly [number, number, number];
const painted = (width: number, height: number, at: (x: number, y: number) => Rgb | null): Picture => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const rgb = at(x, y); if (rgb) data.set([...rgb, 255], (y * width + x) * 4); }
  return { width, height, left: 0, top: 0, data };
};
const CLAY: Rgb = [150, 120, 100], within = (x: number, from: number, to: number): boolean => x >= from && x < to;
const legs = (thing: Picture): number[] => { const { data, height, width } = thing; return legsOf(data, width, height, Array.from({ length: width }, (_, x) => { let y = height; while (y > 0 && !data[((y - 1) * width + x) * 4 + 3]) y -= 1; return y; })).map(({ at }) => at); };
const darkAt = (shade: Picture, x: number, y: number): number => shade.data[((y - shade.top) * shade.width + x - shade.left) * 4 + 3] ?? 0;

it('lays a shadow under each foot of a table, also under the ones farther back', () => {
  // Two legs in front; behind them one between the two, and one beside them that ends far up.
  const feet = [[20, 400], [90, 330], [250, 400], [360, 290]] as const, table = painted(400, 400, (x, y) => (y < 120 || feet.some(([from, to]) => within(x, from, from + 24) && y < to) ? CLAY : null)), shade = shadow(table);
  expect(legs(table)).toEqual([400, 400, 330, 290]);
  for (const [from, to] of feet) expect([from, darkAt(shade, from + 12, to + 2) > 60]).toEqual([from, true]);
  // And none in the air, far below the one beside them.
  expect(darkAt(shade, 372, 398)).toBeLessThan(12);
});

it('gives none to what hangs, and leaves what stands on one base as it was, to the pixel', () => {
  const body = (x: number, y: number): boolean => within(x, 100, 260) && y >= 60, hanging: Readonly<Record<string, (x: number, y: number) => boolean>> = {
    strap: (x, y) => within(x, 40, 52) && y < 220 || within(x, 40, 110) && within(y, 80, 100),
    leaf: (x, y) => within(y, 80, 300) && Math.abs(x - 40) < (300 - y) / 6 || within(x, 40, 110) && within(y, 80, 100),
    handle: (x, y) => { const far = Math.hypot(x - 270, y - 200); return far > 50 && far < 66; },
  };
  for (const [name, hangs] of Object.entries(hanging)) expect([name, legs(painted(350, 400, (x, y) => (body(x, y) || hangs(x, y) ? CLAY : null))).length <= 1]).toEqual([name, true]);
  // Two legs, and hands that end far above them.
  expect(legs(painted(200, 400, (x, y) => (y < 100 || within(y, 100, 200) && within(x, 60, 140) || y >= 200 && (within(x, 66, 90) || within(x, 110, 134)) || y < 230 && (within(x, 10, 34) || within(x, 166, 190)) ? CLAY : null)))).toEqual([400, 400]);
  const jar = shadow(painted(60, 90, (x, y) => (within(x, 5, 55) && y > 8 || within(x, 15, 45) ? CLAY : null)));
  expect([jar.width, jar.height, createHash('sha256').update(jar.data).digest('hex').slice(0, 16)]).toEqual([89, 56, 'c3bc737dffb244fe']);
});

it('takes the violet light of a room off a clay pot, and leaves a violet pot in white light violet', () => {
  const isPot = (x: number, y: number): boolean => within(x, 70, 130) && within(y, 30, 180), lamp = (y: number, strong: number): Rgb => { const by = Math.max(0, 1 - y / 160) * strong; return [1 + by * 0.1, 1, 1 + by * 0.3]; };
  const room = (own: Rgb, strong: number): Picture => painted(200, 200, (x, y) => (isPot(x, y) ? own : [190, 190, 190]).map((one, c) => one * lamp(y, isPot(x, y) ? strong * 2 : strong)[c]!) as unknown as Rgb), pot = (photo: Picture): Picture => painted(200, 200, (x, y) => (isPot(x, y) ? [...photo.data.subarray((y * 200 + x) * 4, (y * 200 + x) * 4 + 3)] as unknown as Rgb : null));
  const blue = ({ data }: Picture, y: number): number => data[(y * 200 + 100) * 4 + 2]! / data[(y * 200 + 100) * 4 + 1]!, lit = room([110, 105, 95], 0.8), was = pot(lit), now = withoutRoomLight(lit, was)!;
  expect(blue(was, 35) - blue(was, 170)).toBeGreaterThan(0.25);
  expect(Math.abs(blue(now, 35) - blue(now, 170))).toBeLessThan(0.12);
  const white = room([120, 80, 170], 0);
  expect(withoutRoomLight(white, pot(white))).toBeNull();
});
