import { expect, it } from 'vitest';
import { sharperStretches, thingFromCloseLook } from './thingFromCloseLook';

const W = 160, H = 120, GROUND = [150, 110, 80], RED = [200, 60, 50], SHADE = [126, 92, 67];
const box = (x0: number, y0: number, x1: number, y1: number) => (x: number, y: number) => x >= x0 && x < x1 && y >= y0 && y < y1;
const mask = (inside: (x: number, y: number) => boolean) => Uint8Array.from({ length: W * H }, (_, i) => (inside(i % W, Math.floor(i / W)) ? 255 : 0));
const cup = box(50, 30, 100, 90), ear = box(100, 40, 130, 80), loop = box(108, 50, 122, 70), foot = box(50, 90, 100, 100), corner = box(50, 30, 60, 40);
const whole = (x: number, y: number) => cup(x, y) || (ear(x, y) && !loop(x, y));
const photo = { width: W, height: H, data: Uint8Array.from(Array.from({ length: W * H }, (_, i) => [...(whole(i % W, Math.floor(i / W)) ? RED : foot(i % W, Math.floor(i / W)) ? SHADE : GROUND), 255]).flat()) };

it('gives the close look back what it let go of, but neither the shade at the foot nor the hole in the handle', () => {
  const close = mask((x, y) => whole(x, y) && !corner(x, y)), drawn = mask((x, y) => cup(x, y) || ear(x, y)), own = mask((x, y) => whole(x, y) || foot(x, y));
  expect(thingFromCloseLook(close, drawn, own, W, H, photo)).toEqual(mask(whole));
});

it('opens the hole the close look filled, where color and edge show the ground in it', () => {
  const filled = mask((x, y) => cup(x, y) || ear(x, y));
  expect(thingFromCloseLook(filled, filled, mask(whole), W, H, photo)).toEqual(mask(whole));
});

it('takes the redrawn line only where it is the sharper one', () => {
  const thing = mask((x, y) => whole(x, y) && !corner(x, y)), redrawn = mask((x, y) => whole(x, y) && !box(90, 80, 100, 90)(x, y));
  expect(sharperStretches(thing, redrawn, photo)).toEqual(mask(whole));
});
