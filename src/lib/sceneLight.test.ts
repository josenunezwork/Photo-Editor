import { expect, it } from 'vitest';

import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { sampleLut3d } from '@/lib/pixelOps/lut3d';
import { createLutAsset } from '@/model/LutAsset';
import type { ColorImage } from '@/lib/matchColor';
import { createSceneLightCube, isCutOut, sceneLight } from './sceneLight';

type Rgb = readonly [number, number, number];

/** A room of `wall`, a strip of white trim and a dark floor, all under `light` (linear). */
function room(wall: Rgb, light: Rgb, trim = true): ColorImage {
  const data = new Uint8ClampedArray(40 * 40 * 4);
  for (let y = 0; y < 40; y += 1) for (let x = 0; x < 40; x += 1) {
    const paint: Rgb = trim && y < 3 ? [0.9, 0.9, 0.9] : y < 25 ? wall : [0.1, 0.07, 0.05];
    data.set([...paint.map((value, channel) => Math.round(linearToSrgbChannel(value * light[channel]!) * 255)), 255], (y * 40 + x) * 4);
  }
  return { width: 40, height: 40, data };
}

it('gives a placed thing the warmth and the level of the light, and takes no color from the walls', async () => {
  const warm = sceneLight(room([0.7, 0.7, 0.7], [0.75, 0.56, 0.36]));
  expect(warm[0]).toBeGreaterThan(warm[1]);
  expect(warm[1]).toBeGreaterThan(warm[2]);
  // Warm white, never orange: red over blue stays under what a lamp does to white.
  expect(warm[0] / warm[2]).toBeLessThanOrEqual(1.91);

  const day: Rgb = [0.9, 0.9, 0.9];
  const brown: Rgb = [0.26, 0.11, 0.045];
  // With white trim the walls are known for paint; without anything pale the thing is left nearly as it was.
  for (const trim of [true, false]) for (const gain of sceneLight(room(brown, day, trim))) expect(gain).toBeGreaterThan(0.85);
  expect(Math.max(...sceneLight(room([0.7, 0.7, 0.7], [0.2, 0.2, 0.2])))).toBeLessThan(0.55);

  const lut = await createLutAsset('light', createSceneLightCube(room([0.7, 0.7, 0.7], [0.75, 0.56, 0.36]), 'light'));
  const blue = [0.02, 0.09, 0.39].map(srgbToLinearChannel) as [number, number, number];
  sampleLut3d(lut, blue).forEach((value, channel) => expect(value).toBeCloseTo(blue[channel]! * warm[channel]!, 5));
});

it('tells a cut-out from a photo', () => {
  const photo = room([0.5, 0.5, 0.5], [1, 1, 1]);
  expect(isCutOut(photo)).toBe(false);
  const data = photo.data.slice();
  for (let at = 3; at < data.length / 2; at += 4) data[at] = 0;
  expect(isCutOut({ ...photo, data })).toBe(true);
});
