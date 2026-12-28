import { expect, it } from 'vitest';
import { openingsByGround } from './openingsByGround';

const W = 360, H = 260;
type Place = (x: number, y: number) => boolean;
const disc = (cx: number, cy: number, r: number): Place => (x, y) => Math.hypot(x - cx, y - cy) < r;
const box = (x0: number, y0: number, x1: number, y1: number): Place => (x, y) => x >= x0 && x < x1 && y >= y0 && y < y1;
/** A pale wall that loses a third of its light from left to right. */
const wall = (x: number, y: number): readonly number[] => [232 - x * 0.2, 226 - x * 0.2, 214 - x * 0.18 - y * 0.05];
const cup = box(90, 60, 210, 210), ear = disc(215, 135, 52), handle = disc(215, 135, 36), hole: Place = (x, y) => handle(x, y) && !cup(x, y), whole: Place = (x, y) => cup(x, y) || ear(x, y);

/** The share of what was opened that lies in `hole`, and the share of `hole` that was opened. */
function opened(color: (x: number, y: number) => readonly number[], hole: Place, held: Place = whole): readonly [number, number] | null {
  const places = Array.from({ length: W * H }, (_, i) => [i % W, Math.floor(i / W)] as const);
  const data = Uint8Array.from(places.flatMap(([x, y]) => [...color(x, y).map(Math.round), 255])), on = Uint8Array.from(places, ([x, y]) => Number(held(x, y)));
  const cells = openingsByGround(on, { width: W, height: H, data }).flatMap(found => [...found.cells]);
  if (!cells.length) return null;
  const right = cells.filter(i => hole(i % W, Math.floor(i / W))).length;
  return [right / cells.length, right / places.filter(([x, y]) => hole(x, y)).length];
}
const RED = [170, 60, 50], WHITE = [228, 224, 214];

it('opens the hole in a handle on a wall that loses its light', () => {
  const [right, all] = opened((x, y) => (whole(x, y) && !hole(x, y) ? RED : wall(x, y)), hole)!;
  expect(right).toBeGreaterThan(0.99);
  expect(all).toBeGreaterThan(0.85);
});

it('completes a hole that is open only in part', () => {
  const upper = box(0, 0, W, 135), [right, all] = opened((x, y) => (whole(x, y) && !hole(x, y) ? RED : wall(x, y)), hole, (x, y) => whole(x, y) && !(hole(x, y) && upper(x, y)))!;
  expect(right).toBeGreaterThan(0.99);
  expect(all).toBeGreaterThan(0.85);
});

it.each<[string, (x: number, y: number) => readonly number[]]>([
  ['a print as pale as the wall', (x, y) => (!whole(x, y) || disc(150, 135, 14)(x, y) ? wall(x, y) : RED)],
  ['a blank label at the edge', (x, y) => (!whole(x, y) || box(96, 90, 160, 170)(x, y) ? wall(x, y) : RED)],
  ['a soft gloss on a white cup', (x, y) => (!whole(x, y) || disc(205, 135, 14)(x, y) ? wall(x, y) : wall(x, y).map(v => v - 9))],
  ['paper between the lines of a print', (x, y) => (!whole(x, y) ? wall(x, y) : box(192, 90, 206, 170)(x, y) && x % 7 > 1 ? wall(x, y) : RED)],
  ['a pale cup with a label hardly paler', (x, y) => (!whole(x, y) ? wall(x, y) : box(96, 90, 160, 170)(x, y) ? wall(x, y) : WHITE)],
])('leaves %s alone', (_, color) => { expect(opened(color, hole)).toBeNull(); });
