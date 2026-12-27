import { expect, it } from 'vitest';
import { closeFinderHoles, thingFromTwoLooks } from './thingFromTwoLooks';

const W = 160, H = 120, GROUND = [150, 110, 80], RED = [200, 60, 50], WHITE = [240, 240, 235], SHADE = [126, 92, 67];
const box = (x0: number, y0: number, x1: number, y1: number) => (x: number, y: number) => x >= x0 && x < x1 && y >= y0 && y < y1;
const mask = (inside: (x: number, y: number) => boolean) => Uint8Array.from({ length: W * H }, (_, i) => (inside(i % W, Math.floor(i / W)) ? 255 : 0));
const cup = box(50, 30, 100, 90), strap = box(100, 40, 140, 80), loop = box(112, 52, 128, 68), foot = box(50, 90, 100, 100);
const colorAt = (x: number, y: number) => (cup(x, y) ? RED : loop(x, y) ? GROUND : strap(x, y) ? WHITE : foot(x, y) ? SHADE : GROUND);
const photo = { width: W, height: H, data: Uint8Array.from(Array.from({ length: W * H }, (_, i) => [...colorAt(i % W, Math.floor(i / W)), 255]).flat()) };
const at = (result: Uint8Array, x: number, y: number) => result[y * W + x];

it('adds the part of another color that the finder knows, leaves its loop open, and drops the shade at the foot', () => {
  const own = mask((x, y) => cup(x, y) || foot(x, y)), marked = mask((x, y) => cup(x, y) || strap(x, y));
  const thing = thingFromTwoLooks(own, marked, W, H, photo);
  expect([at(thing, 75, 60), at(thing, 106, 60), at(thing, 120, 60), at(thing, 75, 95)]).toEqual([255, 255, 0, 0]);
});

it('leaves the opening of a handle free where the finder takes the wall behind it along, and closes a small hole', () => {
  // The wall behind is white and the table is brown, so its color does not tell that it is the ground.
  const wall = box(110, 45, 130, 75), nick = box(70, 55, 74, 59);
  const own = mask((x, y) => (cup(x, y) && !nick(x, y)) || (strap(x, y) && !wall(x, y))), marked = mask((x, y) => cup(x, y) || strap(x, y));
  const thing = thingFromTwoLooks(own, marked, W, H, photo);
  expect([at(thing, 105, 60), at(thing, 120, 72), at(thing, 72, 57)]).toEqual([255, 0, 255]);
});

it('keeps what the finder lost: a hole in the middle, and a corner that ends at a clear edge', () => {
  const own = mask(cup), marked = mask((x, y) => cup(x, y) && !box(70, 55, 78, 63)(x, y) && !box(50, 30, 56, 36)(x, y));
  expect(thingFromTwoLooks(own, marked, W, H, photo)).toEqual(own);
});

it('gives back a large piece the finder cut off where there is no edge, and nothing it left out at one', () => {
  const own = mask((x, y) => cup(x, y) || (strap(x, y) && y < 70)), marked = mask((x, y) => cup(x, y) && y < 75);
  const thing = thingFromTwoLooks(own, marked, W, H, photo);
  expect([at(thing, 75, 80), at(thing, 106, 60)]).toEqual([255, 0]);
});

it('closes a hole in the finder\'s answer unless it shows the ground', () => {
  const alpha = mask((x, y) => (cup(x, y) && !box(65, 50, 85, 70)(x, y)) || (strap(x, y) && !loop(x, y)));
  const closed = closeFinderHoles({ alpha, width: W, height: H }, photo).alpha;
  expect([at(closed, 75, 60), at(closed, 120, 60)]).toEqual([255, 0]);
});
