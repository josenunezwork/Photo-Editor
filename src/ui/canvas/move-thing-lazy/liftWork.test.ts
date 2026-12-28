import { expect, it } from 'vitest';

import type { CutThing, PhotoPixels } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto.worker';

import { liftFrom, type PlaceToFill } from './liftWork';

const GROUND = [174, 125, 82], THING = [238, 238, 236];

/** A thing on grained wood (on plain ground a shadow is followed over all of so small a picture) with a soft shadow below and to the right of it, `size` times as large as in the small copy. */
function scene(size: number): { readonly photo: PhotoPixels; readonly cut: CutThing } {
  const width = 300 * size, height = 200 * size, data = new Uint8Array(width * height * 4);
  const w = 60 * size, h = 70 * size, left = 90 * size, top = 60 * size;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const isThing = x >= left && x < left + w && y >= top && y < top + h, away = Math.max(x - left - w + 1, y - top - h + 1) / size;
    const shade = x < left + 4 * size || y < top + 4 * size || away > 12 ? 1 : 0.5 + (0.5 * Math.max(0, away)) / 12;
    data.set([...(isThing ? THING : GROUND.map((tone) => Math.round(tone * shade * ((Math.floor(x / size) + 2 * Math.floor(y / size)) % 9 < 4 ? 0.96 : 1.04)))), 255], (y * width + x) * 4);
  }
  const own = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i += 1) own.set([...THING, 255], i * 4);
  return { photo: { width, height, data }, cut: { width: w, height: h, data: own, mask: new Float32Array(w * h).fill(1), box: { x: 0, y: 0, w, h }, at: { x: left, y: top } } };
}

/** Fills every place with the wood's own color. */
function lift(size: number) {
  const { cut, photo } = scene(size), asked: PlaceToFill[] = [], work = liftFrom(photo, scene(1).photo, cut);
  let step = work.next(null);
  while (!step.done) {
    asked.push(step.value);
    const pixels = new Uint8ClampedArray(step.value.pixels).map((_, i) => (i % 4 === 3 ? 255 : GROUND[i % 4]!));
    step = work.next({ pixels, other: pixels.map((tone, i) => (i % 4 === 3 ? tone : 255 - tone)) });
  }
  return { asked, lifted: step.value!, photo };
}

it('looks for the shadow on a small ground on a large photo, and draws the ground that is kept at full size', () => {
  const plain = lift(1), large = lift(4);
  expect(plain.asked[0]!.onlyToLook).toBe(false);
  expect(large.asked.map(({ onlyToLook }) => onlyToLook)).toEqual([true, false]);
  const [look, kept] = large.asked.map(({ fill }) => fill.w * fill.h) as [number, number];
  expect(look).toBeLessThan(kept / 8);

  // The shadow goes along with the thing, as wide as on the small photo.
  for (const [size, { lifted: { thing } }] of [[1, plain], [4, large]] as const) expect(thing.box.w).toBeGreaterThan(64 * size);
  expect(Math.abs(large.lifted.thing.box.w / 4 - plain.lifted.thing.box.w)).toBeLessThan(4);
  // What lies on the photo afterwards is ground of its own color.
  const { box, data } = large.lifted.ground, middle = (Math.floor(box.h / 2) * box.w + Math.floor(box.w / 2)) * 4;
  expect([...data.subarray(middle, middle + 4)]).toEqual([...GROUND, 255]);
  // The other fill lies in the same place.
  const other = large.lifted.otherGround!;
  expect(other.box).toEqual(box);
  expect([...other.data.subarray(middle, middle + 4)]).toEqual([...GROUND.map((tone) => 255 - tone), 255]);
});
