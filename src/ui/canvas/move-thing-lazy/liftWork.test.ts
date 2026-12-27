import { expect, it } from 'vitest';

import { linearToSrgb, srgbToLinear } from '@/lib/color/color';
import type { CutThing, PhotoPixels } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto.worker';

import { liftFrom, type LiftedThing, type PlaceToFill } from './liftWork';
import { darkBeside, shadowIn } from './thingShadow';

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
    step = work.next(new Uint8ClampedArray(step.value.pixels).map((_, i) => (i % 4 === 3 ? 255 : GROUND[i % 4]!)));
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
});

it('captures a soft drop shadow on a smooth gradient wall without flooding the wall or leaving a pale contact seam', () => {
  const width = 420, height = 300, data = new Uint8Array(width * height * 4);
  const w = 64, h = 64, left = 140, top = 96;
  const wallAt = (x: number): [number, number, number] => [
    Math.round(220 - (x / width) * 60),
    Math.round(210 - (x / width) * 54),
    Math.round(196 - (x / width) * 48),
  ];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const isThing = x >= left && x < left + w && y >= top && y < top + h;
    const dx = Math.max(0, left + 10 - x, x - (left + w + 10));
    const dy = Math.max(0, top + 12 - y, y - (top + h + 12));
    const shade = 1 - 0.34 * Math.exp(-(dx * dx + dy * dy) / 72);
    const rgb = isThing ? [185, 92, 60] : wallAt(x).map((v) => Math.round(v * shade));
    data.set([...rgb, 255], (y * width + x) * 4);
  }
  const own = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i += 1) own.set([185, 92, 60, 255], i * 4);
  const photo: PhotoPixels = { width, height, data };
  const cut: CutThing = { width: w, height: h, data: own, mask: new Float32Array(w * h).fill(1), box: { x: 0, y: 0, w, h }, at: { x: left, y: top } };
  const step = liftFrom(photo, photo, cut).next(null);
  // The wall is even, so nothing of it is filled, and what is drawn anew stays close to the thing and its shadow.
  expect(step.done).toBe(true);
  const { ground, thing } = step.value as LiftedThing;
  expect(ground.box.w * ground.box.h).toBeLessThan(w * h * 4);
  // Shadow extends beyond the object box and keeps dark alpha right at the bottom-right contact edge (no pale gap).
  expect(thing.box.w).toBeGreaterThan(w + 6);
  expect(thing.box.h).toBeGreaterThan(h + 6);
  const seamX = left + w + 1 - thing.box.x, seamY = top + h - 4 - thing.box.y;
  expect(thing.data[(seamY * thing.box.w + seamX) * 4 + 3]!).toBeGreaterThan(25);
  // Old shadow place is completely covered by the reconstructed wall (no dark ghost left behind).
  const ghostX = left + w + 4 - ground.box.x, ghostY = top + h + 4 - ground.box.y;
  const wall = wallAt(left + w + 4);
  expect(Math.abs(ground.data[(ghostY * ground.box.w + ghostX) * 4]! - wall[0])).toBeLessThanOrEqual(3);
});

it('does not hallucinate shadows near a bright crop border on a multi-surface textured ground', () => {
  const width = 260, height = 200, data = new Uint8Array(width * height * 4);
  const w = 48, h = 48, left = 96, top = 76;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const isThing = x >= left && x < left + w && y >= top && y < top + h;
    // Bright band along the top border (forces multi-surface fallback) over a textured zero-shadow floor.
    const band = y < 14 ? [250, 248, 244] : ((x + y * 2) % 7 < 3 ? [155, 130, 108] : [132, 110, 92]);
    data.set([...(isThing ? [42, 72, 118] : band), 255], (y * width + x) * 4);
  }
  const own = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i += 1) own.set([42, 72, 118, 255], i * 4);
  const cut: CutThing = { width: w, height: h, data: own, mask: new Float32Array(w * h).fill(1), box: { x: 0, y: 0, w, h }, at: { x: left, y: top } };
  expect(darkBeside({ width, height, data }, cut, width)).toBeNull();
});

it('does not leak object luma into shadow strength two cells inside a dark object', () => {
  const w = 80, h = 80, before = new Uint8Array(w * h * 4), drawn = new Uint8Array(w * h * 4);
  const thing = new Uint8Array(w * h), dark = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = y * w + x, inThing = x >= 20 && x < 50 && y >= 20 && y < 50;
    const inShade = !inThing && x >= 50 && x < 62 && y >= 24 && y < 54;
    if (inThing) thing[i] = 1;
    if (inShade) dark[i] = 3;
    drawn.set([220, 220, 220, 255], i * 4);
    const v = inThing ? 10 : inShade ? 170 : 220;
    before.set([v, v, v, 255], i * 4);
  }
  const res = shadowIn(dark, thing, before, drawn, { columns: w, rows: h, w, h });
  expect(res).not.toBeNull();
  // Two cells deep inside the dark object (x = 48) has zero unmasked ground support under smoothR = 1: must stay 0, never jump to 0.85.
  expect(res!.strength[35 * w + 48]!).toBe(0);
  // One cell inside the edge (x = 49) carries the real shadow strength (~0.44), never boosted to 0.85 by the dark object.
  expect(res!.strength[35 * w + 49]!).toBeLessThan(0.55);
  expect(res!.strength[35 * w + 49]!).toBeGreaterThan(0.25);
});

/** What `parts` give, laid over `onto` in linear light. */
function laidOver(onto: Uint8Array, width: number, parts: readonly { readonly data: Uint8Array; readonly box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number } }[], by = 0): Uint8Array {
  const out = onto.slice(), height = onto.length / 4 / width;
  for (const { box, data } of parts) for (let y = 0; y < box.h; y += 1) for (let x = 0; x < box.w; x += 1) {
    const px = x + box.x + by, py = y + box.y, from = (y * box.w + x) * 4, alpha = data[from + 3]! / 255;
    if (px < 0 || py < 0 || px >= width || py >= height || alpha === 0) continue;
    for (let c = 0; c < 3; c += 1) {
      const to = (py * width + px) * 4 + c;
      out[to] = Math.round(255 * linearToSrgb(srgbToLinear(data[from + c]! / 255) * alpha + srgbToLinear(out[to]! / 255) * (1 - alpha)));
    }
  }
  return out;
}

it('takes a photo with even ground apart: put back it is the same photo, and of a long shade that runs out of the picture nothing stays behind', () => {
  const width = 200, height = 150, w = 34, h = 40, left = 113, top = 54, data = new Uint8Array(width * height * 4), bare = new Uint8Array(width * height * 4);
  let seed = 5;
  const grain = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * 4; };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = (y * width + x) * 4, isThing = x >= left && x < left + w && y >= top && y < top + h;
    // Brown like the thing's own color, strong at the foot and still there at the photo's right edge.
    const along = Math.max(0, x - left) / 87, dark = x < left ? 0 : 0.6 * (1 - along * 0.7) * Math.exp(-(((y - top - h + 5) / (6 + along * 17)) ** 2)), own = grain();
    [226, 214, 198].forEach((tone, c) => {
      const lit = srgbToLinear((tone - x * 0.09 + y * 0.05 + own) / 255);
      bare[i + c] = Math.round(255 * linearToSrgb(lit));
      data[i + c] = isThing ? [178, 92, 58][c]! : Math.round(255 * linearToSrgb(lit * (1 - dark) ** (0.9 + c * 0.15)));
    });
    data[i + 3] = 255; bare[i + 3] = 255;
  }
  const own = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i += 1) own.set([178, 92, 58, 255], i * 4);
  const photo: PhotoPixels = { width, height, data }, cut: CutThing = { width: w, height: h, data: own, mask: new Float32Array(w * h).fill(1), box: { x: 0, y: 0, w, h }, at: { x: left, y: top } };
  const step = liftFrom(photo, photo, cut).next(null);
  // Nothing has to be filled.
  expect(step.done).toBe(true);
  const { ground, thing } = step.value as LiftedThing, furthest = (a: Uint8Array, b: Uint8Array) => a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i]!)), 0);
  expect(furthest(laidOver(data, width, [ground, thing]), data)).toBeLessThanOrEqual(2);
  const old = laidOver(data, width, [ground]);
  let off = 0, count = 0;
  for (let y = top - 10; y < top + h + 20; y += 1) for (let x = left - 10; x < width; x += 1) { off += Math.abs(old[(y * width + x) * 4 + 1]! - bare[(y * width + x) * 4 + 1]!); count += 1; }
  expect(off / count).toBeLessThan(3);
  // The shade goes on beyond the photo's edge, so it has no straight end once it is moved.
  expect(thing.box.x + thing.box.w).toBeGreaterThan(width + 5);
});
