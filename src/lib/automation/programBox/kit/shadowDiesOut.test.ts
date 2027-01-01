import { expect, it } from 'vitest';

import { shadow } from './castShadow';
import { makeCommands } from './commands';
import type { KitFolder } from './folder';
import type { Picture } from './pictures';
import { diesOut } from './shadowDiesOut';
import type { Named } from './setting';

const H = 300;
/** A jar that stands on the line 240, lit from the left. */
const jar = (left: number): Named => { const width = 100, height = 180, data = new Uint8ClampedArray(width * height * 4); for (let p = 0; p < width * height; p += 1) data.set([180 - (p % width), 120, 90, 255], p * 4); return { width, height, left, top: 60, data, name: 'jar' }; };
const at = ({ data, height, left, top, width }: Picture, x: number, y: number): number => (x < left || y < top || x >= left + width || y >= top + height ? 0 : data[((y - top) * width + x - left) * 4 + 3]!);
const darkest = (one: Picture, x: number): number => Math.max(...Array.from({ length: H }, (_, y) => at(one, x, y)));

it('ends no shadow in a straight line at the side of its picture, and not in a narrow ramp either', () => {
  for (const toRight of [1, -1]) {
    const thing = jar(100), size = { width: 300, height: H }, cast = shadow(thing, { toRight }), made = diesOut(cast, thing, size), from = (n: number): number => (toRight > 0 ? 299 - n : n);
    expect(darkest(cast, from(0))).toBeGreaterThan(12);
    expect(darkest(made, from(0))).toBeLessThan(2);
    for (let n = 0; n < 30; n += 1) expect(darkest(made, from(n + 1)) - darkest(made, from(n))).toBeLessThan(5);
    // Under the jar itself it is as dark as it was.
    expect([110, 150, 190].map((x) => at(made, x, 239))).toEqual([110, 150, 190].map((x) => at(cast, x, 239)));
  }
});

it('leaves a shadow as it is that ends in its picture by itself, and one that has no room beside its thing', () => {
  const thing = jar(600), cast = shadow(thing, { toRight: 1 });
  expect(diesOut(cast, thing, { width: 1400, height: 700 })).toBe(cast);
  const near = jar(200), close = shadow(near, { toRight: 1 }), made = diesOut(close, near, { width: 300, height: 700 });
  expect(at(made, 298, 239)).toBe(at(close, 298, 239));
});

it('lets it die out on a new ground behind a thing, and under each thing of a set', () => {
  const { newGround, stand } = makeCommands({ names: [], open: null, results: [], letters: () => null, print: () => undefined, read: () => Promise.resolve(null), readLayer: () => Promise.reject(new Error('none')) } as KitFolder).names as unknown as { newGround: (photo: Picture, thing: Picture, color: string) => Picture; stand: (things: readonly Picture[], how: object) => Picture[] };
  const one = jar(185), photo = { width: 300, height: H, left: 0, top: 0, data: new Uint8ClampedArray(300 * H * 4).fill(150) };
  for (let p = 3; p < photo.data.length; p += 4) photo.data[p] = 255;
  // A neck, so that it is seen to be cut out.
  for (let y = 0; y < 50; y += 1) for (let x = 0; x < 100; x += 1) if (x < 25 || x > 74) one.data[(y * 100 + x) * 4 + 3] = 0;
  for (const made of [newGround(photo, one, '#ffffff'), ...stand([one], { size: [300, 300], ground: '#ffffff', margin: 0.02 })]) {
    const sides = Array.from({ length: made.height }, (_, y) => Math.min(...[0, made.width - 1].map((x) => made.data[(y * made.width + x) * 4]!)));
    expect(Math.min(...sides)).toBeGreaterThan(252);
  }
});
