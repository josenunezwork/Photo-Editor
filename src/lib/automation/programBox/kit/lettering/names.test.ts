/** Names of parts under front 4: each on the side nearest to its part, off the thing and off each other. */
import { expect, it } from 'vitest';

import { fill, type Picture } from '@/lib/automation/programBox/kit/pictures';

import type { Letters } from './lettering';
import type { Solid } from './names';
import { pointAt } from './ways';

const W = 800, H = 1000;
/** Letters as blocks. Where they stand is read off what changed in the photo. */
const letters: Letters = (text, { size }) => { const width = Math.ceil(text.length * size * 0.55 + size * 2), height = Math.ceil(size * 2.25), data = new Uint8ClampedArray(width * height * 4); for (let y = Math.round(size * 0.5); y < size * 1.25; y += 1) for (let x = Math.round(size); x < width - size; x += 1) if (text.trim()) data[(y * width + x) * 4 + 3] = 255; return { width, height, left: 0, top: 0, data }; };
/** A cup in the middle with a handle at its right, close to the edge of the photo: beside the handle is no room for a word. */
const isBody = (x: number, y: number): boolean => x >= 230 && x < 590 && y >= 300 && y < 800, isHandle = (x: number, y: number): boolean => { const far = Math.hypot(x - 590, y - 550); return x >= 590 && far >= 90 && far < 130; };
const cup: Solid = { box: { left: 230, top: 300, right: 720, bottom: 800 }, at: (x, y) => isBody(x, y) || isHandle(x, y) };
const photo = (): Picture => { const all = fill(W, H, '#a0b8cc'); for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (cup.at(x, y)) all.data.set([210, 200, 180], (y * W + x) * 4); return { ...all, left: 0, top: 0 }; };
const ink = (from: Picture, made: Picture): ((isIn: (x: number, y: number) => boolean) => number) => (isIn) => { let many = 0; for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (isIn(x, y) && Math.abs(from.data[(y * W + x) * 4]! - made.data[(y * W + x) * 4]!) > 40) many += 1; return many; };
const HANDLE = { to: [705, 550] as const, say: 'Handle' }, GLAZE = { to: [300, 500] as const, say: 'Glaze' }, FOOT = { to: [410, 790] as const, say: 'Raw clay' };

it('the name of a handle stands beside the handle, and its line does not cross the thing', () => {
  const from = photo(), many = ink(from, pointAt(letters, from, [HANDLE, GLAZE, FOOT], { as: 'names', keep: [cup.box], thing: cup }));
  // The line of the handle would run through here to the other side.
  expect(many((x, y) => x > 330 && x < 590 && y > 310 && y < 740)).toBe(0);
  const nearHandle = many((x, y) => x > 600 && (y < 425 || y > 690)), left = many((x) => x < 225), below = many((x, y) => y > 805 && x < 600);
  expect([nearHandle > 200, left > 200, below > 200]).toEqual([true, true, true]);
});

it('a photo with room on both sides has its names in the columns beside the thing', () => {
  const mid: Solid = { box: { left: 300, top: 300, right: 500, bottom: 800 }, at: (x, y) => x >= 300 && x < 500 && y >= 300 && y < 800 }, from = fill(W, H, '#a0b8cc'), many = ink({ ...from, left: 0, top: 0 }, pointAt(letters, { ...from, left: 0, top: 0 }, [{ to: [320, 500], say: 'Glaze' }, { to: [480, 600], say: 'Print' }], { as: 'names', keep: [mid.box], thing: mid }));
  expect([many((x) => x < 295) > 200, many((x) => x > 505) > 200, many((_, y) => y < 300 || y > 800)]).toEqual([true, true, 0]);
});

it('without the outline of the thing, as front 3 calls it, the names stand where they stood', () => {
  const from = photo(), many = ink(from, pointAt(letters, from, [HANDLE, GLAZE, FOOT], { as: 'names', keep: [cup.box] }));
  expect([many((x) => x < 225) > 600, many((x) => x > 725), many((x, y) => x > 330 && x < 590 && y > 310 && y < 740) > 100]).toEqual([true, 0, true]);
});
