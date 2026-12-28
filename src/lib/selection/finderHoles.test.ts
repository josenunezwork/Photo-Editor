import { expect, it } from 'vitest';
import { closeFinderHoles } from './finderHoles';

const W = 160, H = 120, GROUND = [150, 110, 80], RED = [200, 60, 50], WHITE = [240, 240, 235];
const box = (x0: number, y0: number, x1: number, y1: number) => (x: number, y: number) => x >= x0 && x < x1 && y >= y0 && y < y1;
const mask = (inside: (x: number, y: number) => boolean) => Uint8Array.from({ length: W * H }, (_, i) => (inside(i % W, Math.floor(i / W)) ? 255 : 0));
const cup = box(50, 30, 100, 90), strap = box(100, 40, 140, 80), loop = box(112, 52, 128, 68);
const colorAt = (x: number, y: number) => (cup(x, y) ? RED : loop(x, y) ? GROUND : strap(x, y) ? WHITE : GROUND);
const photo = { width: W, height: H, data: Uint8Array.from(Array.from({ length: W * H }, (_, i) => [...colorAt(i % W, Math.floor(i / W)), 255]).flat()) };
const at = (result: Uint8Array, x: number, y: number) => result[y * W + x];

it('closes a hole in the finder\'s answer unless it shows the ground', () => {
  const alpha = mask((x, y) => (cup(x, y) && !box(65, 50, 85, 70)(x, y)) || (strap(x, y) && !loop(x, y)));
  const closed = closeFinderHoles({ alpha, width: W, height: H }, photo).alpha;
  expect([at(closed, 75, 60), at(closed, 120, 60)]).toEqual([255, 0]);
});

it('leaves what stands on a ground out of the ground that was clicked', () => {
  const alpha = mask((x, y) => !cup(x, y));
  expect(at(closeFinderHoles({ alpha, width: W, height: H }, photo).alpha, 75, 60)).toBe(0);
});
