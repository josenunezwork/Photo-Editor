import { expect, it } from 'vitest';

import { getBlendModeDefinition } from '@/engine/blendModes';
import { blendRgbaReference, linearToSrgb, srgbToLinear } from '@/engine/blendReference';

import { layersOf, looksAs } from './layers';
import { blank, flat } from './picture';
import type { Origin, Picture, Piece, Pixels } from './types';

const filled = (width: number, height: number, color: readonly number[]): Pixels => { const out = blank(width, height); for (let p = 0; p < width * height; p += 1) out.data.set(color, p * 4); return out; };
const photo = filled(20, 10, [200, 180, 150, 255]), piece = (name: string, origin: Origin, pixels: Pixels, left = 0, top = 0): Piece => ({ name, origin, pixels, left, top, source: origin === 'photo' ? { picture: 'photo', box: { left: 0, top: 0, right: 20, bottom: 10 }, scale: 1 } : null });
const picture = (stack: Piece[], width = 20, height = 10): Picture => ({ name: 'made', width, height, stack });

it('lays what was made over the photo, says what an image model made, and leaves the photo out', () => {
  const made = layersOf(picture([piece('photo', 'photo', photo), piece('Without the spoon', 'filled', filled(4, 3, [1, 2, 3, 128]), 5, 6), piece('Rim of the jar', 'painted', filled(2, 2, [9, 9, 9, 255]))]), photo);
  expect(made.ok && [made.value.hidesPhoto, made.value.frame, made.value.layers.map(({ height, left, name, top, width }) => [name, left, top, width, height])]).toEqual([false, null, [['Without the spoon', 5, 6, 4, 3], ['Rim of the jar (painted)', 0, 0, 2, 2]]]);
});

it('brings everything and hides the photo when that is no longer the ground, or the picture has another size', () => {
  const ground = piece('Ground', 'drawn', filled(20, 10, [255, 255, 255, 255])), other = { ...photo, data: photo.data.map((value) => 255 - value) };
  const said = [picture([ground, piece('photo', 'photo', photo)]), picture([piece('photo', 'photo', photo)], 40, 10), picture([piece('photo', 'photo', other), ground])].map((one) => { const made = layersOf(one, photo); return made.ok && [made.value.hidesPhoto, made.value.frame?.width ?? null, made.value.layers.length]; });
  expect(said).toEqual([[true, null, 2], [true, 40, 1], [true, null, 2]]);
  expect(layersOf(picture([piece('photo', 'photo', photo)]), photo).ok).toBe(false);
});

it('mixes as the editor does, in linear light', () => {
  const on = (value: number): number => srgbToLinear(value / 255), mixed = flat(picture([piece('photo', 'photo', photo), piece('half', 'drawn', filled(20, 10, [20, 40, 220, 128]))])).data;
  const meant = blendRgbaReference([on(200), on(180), on(150), 1], [on(20), on(40), on(220), 128 / 255], 1, getBlendModeDefinition('normal'));
  for (let c = 0; c < 4; c += 1) expect(Math.abs(mixed[c]! - (c === 3 ? meant[c] : linearToSrgb(meant[c]!)) * 255)).toBeLessThanOrEqual(1);
  const wrong = { ...photo, data: mixed.map((value, at) => (at === 41 ? value + 9 : value)) };
  expect([looksAs(picture([piece('photo', 'photo', photo)]), photo).ok, looksAs(picture([piece('photo', 'photo', { ...photo, data: mixed })]), wrong).ok]).toEqual([true, false]);
});
