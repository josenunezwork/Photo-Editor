import { expect, it } from 'vitest';
import { outlineFaults } from './outlineFault';

// A brown block on a carpet of coarse grain. Its foot is drawn along the block, or wavering through the carpet below it.
const width = 700, height = 700, rgba = new Uint8Array(width * height * 4);
const foot = 560, wavering = (x: number) => foot + Math.round(14 * Math.sin(x / 17) + 9 * Math.sin(x / 7));
let seed = 7;
const grain = Array.from({ length: 200 * 200 }, () => { seed = seed * 48271 % 2147483647; return seed % 120; });
for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
  const isBlock = x >= 150 && x < 550 && y >= 100 && y < foot, shade = 60 + grain[Math.floor(y / 5) * 200 + Math.floor(x / 5)]!;
  rgba.set(isBlock ? [120, 60, 20, 255] : [shade, shade, shade, 255], (y * width + x) * 4);
}
const outline = (bottom: (x: number) => number, also: (x: number, y: number) => boolean = () => false) => Uint8Array.from({ length: width * height }, (_, i) => {
  const x = i % width, y = Math.floor(i / width);
  return x >= 150 && x < 550 && y >= 100 && y < bottom(x) || also(x, y) ? 255 : 0;
});
const photo = { width, height, rgba };

it('names a foot that wavers where the photo shows no edge, until the person was told of it', () => {
  expect(outlineFaults(photo, outline(() => foot), [])).toEqual([]);
  const wrong = outline(wavering), faults = outlineFaults(photo, wrong, []);
  expect(new Set(faults.map(({ reason }) => reason))).toEqual(new Set(['outline-ragged']));
  expect(Math.min(...faults.map(({ place }) => place.top))).toBeGreaterThan(0.6);
  // A place they looked at for another reason is no answer to this.
  expect(outlineFaults(photo, wrong, [{ left: 0, top: 0, right: 1, bottom: 1 }])).toEqual(faults);
  expect(outlineFaults(photo, wrong, faults.map(({ seen }) => seen))).toEqual([]);
});

it('names a jagged part that stands apart, and not a round one', () => {
  const disk = (x: number, y: number) => (x - 625) ** 2 + (y - 200) ** 2 < 45 ** 2;
  const star = (x: number, y: number) => Math.hypot(x - 625, y - 200) < 32 + 22 * Math.sin(Math.atan2(y - 200, x - 625) * 11);
  expect(outlineFaults(photo, outline(() => foot, disk), [])).toEqual([]);
  expect(outlineFaults(photo, outline(() => foot, star), []).map(({ reason }) => reason)).toEqual(['part-torn']);
});

it('finds nothing on the clean edge of a small product that stands at the frame', () => {
  const side = 200, small = new Uint8Array(side * side * 4).fill(255), mask = new Uint8Array(side * side);
  for (let y = 0; y < 120; y += 1) for (let x = 40; x < 160; x += 1) { small.set([75, 95, 125, 255], (y * side + x) * 4); mask[y * side + x] = 255; }
  expect(outlineFaults({ width: side, height: side, rgba: small }, mask, [])).toEqual([]);
});
