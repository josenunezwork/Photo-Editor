import { beforeEach, expect, it } from 'vitest';
import type { ObjectOutline } from './objectMark';
import { joinLooks } from './subjectFinish';
import { sharperStretches, takeLooks, thingIn } from './thingFromCloseLook';

const W = 160, H = 120, GROUND = [150, 110, 80], RED = [200, 60, 50], SHADE = [126, 92, 67];
const box = (x0: number, y0: number, x1: number, y1: number) => (x: number, y: number) => x >= x0 && x < x1 && y >= y0 && y < y1;
const mask = (inside: (x: number, y: number) => boolean) => Uint8Array.from({ length: W * H }, (_, i) => (inside(i % W, Math.floor(i / W)) ? 255 : 0));
const cup = box(50, 30, 100, 90), ear = box(100, 40, 130, 80), loop = box(108, 50, 122, 70), foot = box(50, 90, 100, 100), corner = box(50, 30, 60, 40);
const whole = (x: number, y: number) => cup(x, y) || (ear(x, y) && !loop(x, y));
const photo = { width: W, height: H, data: Uint8Array.from(Array.from({ length: W * H }, (_, i) => [...(whole(i % W, Math.floor(i / W)) ? RED : foot(i % W, Math.floor(i / W)) ? SHADE : GROUND), 255]).flat()) };
let seen: { readonly width: number; readonly height: number; readonly data: Uint8Array } = photo;
beforeEach(() => { seen = photo; });

/** The thing of three looks of the photo's own size. */
function thingFromCloseLook(...looks: readonly [close: Uint8Array, drawn: Uint8Array, own: Uint8Array]): Uint8Array {
  const [close, drawn, own] = looks.map(alpha => ({ alpha, width: W, height: H })) as [ObjectOutline, ObjectOutline, ObjectOutline];
  return thingIn({ x: 0, y: 0, w: W, h: H }, takeLooks(close, drawn, own, seen), seen, close, drawn, own, W, H);
}

it('gives the close look back what it let go of, but neither the shade at the foot nor the hole in the handle', () => {
  const close = mask((x, y) => whole(x, y) && !corner(x, y)), drawn = mask((x, y) => cup(x, y) || ear(x, y)), own = mask((x, y) => whole(x, y) || foot(x, y));
  expect(thingFromCloseLook(close, drawn, own)).toEqual(mask(whole));
});

it('leaves alone what only touches the thing: a wheel behind it', () => {
  const wheel = box(20, 40, 48, 80), touching = (x: number, y: number) => wheel(x, y) || box(48, 58, 50, 60)(x, y), both = (x: number, y: number) => whole(x, y) || touching(x, y);
  const data = Uint8Array.from(Array.from({ length: W * H }, (_, i) => [...(both(i % W, Math.floor(i / W)) ? RED : GROUND), 255]).flat());
  seen = { width: W, height: H, data };
  expect(thingFromCloseLook(mask(whole), mask(whole), mask(both))).toEqual(mask(whole));
});

it('adds nothing by color and edge to a clicked thing, but tells that it may be part of more', async () => {
  const beside = box(15, 32, 50, 88), both = (x: number, y: number) => whole(x, y) || beside(x, y);
  const near = { width: W, height: H, data: Uint8Array.from(Array.from({ length: W * H }, (_, i) => { const x = i % W, y = Math.floor(i / W); return [...(whole(x, y) ? RED : beside(x, y) ? [185, 70, 60] : GROUND), 255]; }).flat()) };
  const look = (alpha: Uint8Array): ObjectOutline => ({ alpha, width: W, height: H }), thing = look(mask(whole)), ports = { full: async () => near };
  const clicked = await joinLooks(look(mask(both)), thing, thing, W, H, near, ports), subject = await joinLooks(look(mask(both)), thing, thing, W, H, near, ports, true);
  const at = 60 * W + 30;
  expect(clicked).toMatchObject({ inLarger: true });
  expect([clicked!.thing[at], clicked!.thing[60 * W + 70], subject!.thing[at]]).toEqual([0, 255, 255]);
});

it('opens a large hole the close look filled, where the subject shows the ground in it', () => {
  const by = 6, wide = W * by;
  seen = { width: wide, height: H * by, data: Uint8Array.from({ length: wide * H * by * 4 }, (_, k) => { const i = k >> 2; return photo.data[(Math.floor(i / wide / by) * W + Math.floor(i % wide / by)) * 4 + (k & 3)]!; }) };
  const filled = mask((x, y) => cup(x, y) || ear(x, y));
  expect(thingFromCloseLook(filled, filled, mask(whole))).toEqual(mask(whole));
});

it('leaves a large opening open whatever light falls through it', () => {
  const lit = Uint8Array.from(photo.data);
  for (let i = 0; i < W * H; i += 1) if (loop(i % W, Math.floor(i / W))) lit.set([240, 200, 60], i * 4);
  seen = { width: W, height: H, data: lit };
  const filled = mask((x, y) => cup(x, y) || ear(x, y));
  expect(thingFromCloseLook(mask(whole), filled, filled)).toEqual(mask(whole));
});

it('takes the redrawn line only where it is the sharper one', () => {
  const thing = mask((x, y) => whole(x, y) && !corner(x, y)), redrawn = mask((x, y) => whole(x, y) && !box(90, 80, 100, 90)(x, y));
  expect(sharperStretches(thing, redrawn, photo)).toEqual(mask(whole));
});
