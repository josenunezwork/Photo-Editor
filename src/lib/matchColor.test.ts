import { describe, expect, it } from 'vitest';

import { createColorTransfer, createMatchColorCube, labStats, type ColorImage } from './matchColor';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { sampleLut3d } from '@/lib/pixelOps/lut3d';
import type { LutAsset } from '@/model/LutAsset';

function makeImage(width: number, height: number, fill: (x: number, y: number) => [number, number, number, number]): ColorImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.set(fill(x, y), (y * width + x) * 4);
  }
  return { width, height, data };
}

/** `target` as the adjustment shows it. */
function matched(target: ColorImage, reference: ColorImage): ColorImage {
  const cube = createMatchColorCube(target, reference, 'Matched') as unknown as LutAsset;
  const data = new Uint8ClampedArray(target.data);
  for (let at = 0; at < data.length; at += 4) {
    const seen = sampleLut3d(cube, [data[at]!, data[at + 1]!, data[at + 2]!].map(value => srgbToLinearChannel(value / 255)) as [number, number, number]);
    seen.forEach((value, channel) => { data[at + channel] = Math.round(linearToSrgbChannel(value) * 255); });
  }
  return { ...target, data };
}

function mean({ data }: ColorImage, channel: number): number {
  let sum = 0;
  for (let at = channel; at < data.length; at += 4) sum += data[at]!;
  return sum / (data.length / 4);
}

/** The largest step of a channel between the two pictures. */
const furthest = (a: ColorImage, b: ColorImage) => a.data.reduce((most, value, at) => Math.max(most, Math.abs(value - b.data[at]!)), 0);

describe('Match Color', () => {
  it('leaves a photo matched to itself as it is', () => {
    const photo = makeImage(24, 24, (x, y) => [(x * 9 + 40) % 256, (y * 7 + 30) % 256, ((x + y) * 5 + 20) % 256, 255]);
    expect(furthest(matched(photo, photo), photo)).toBeLessThanOrEqual(4);
  });

  it('gives a flat color the color of the reference', () => {
    const reference = makeImage(16, 16, () => [200, 120, 60, 255]);
    const seen = matched(makeImage(16, 16, () => [100, 100, 100, 255]), reference);
    for (const channel of [0, 1, 2]) expect(Math.abs(mean(seen, channel) - mean(reference, channel))).toBeLessThanOrEqual(6);
  });

  it('takes the contrast of the reference', () => {
    const flat = makeImage(32, 32, (x) => { const v = 110 + (x % 4); return [v, v, v, 255]; });
    const strong = makeImage(32, 32, (x) => { const v = (x * 8) % 256; return [v, v, v, 255]; });
    const seen = matched(flat, strong);
    expect(seen.data[12]! - seen.data[0]!).toBeGreaterThan((flat.data[12]! - flat.data[0]!) * 4);
  });

  it('does not count what is see-through', () => {
    // The lower half is hidden cyan; counted, it would push the red away from itself.
    const target = makeImage(16, 16, (_, y) => (y < 8 ? [210, 40, 40, 255] : [0, 255, 255, 0]));
    const seen = matched(target, makeImage(8, 8, () => [210, 40, 40, 255]));
    expect(seen.data[0]).toBeGreaterThan(150);
    expect(seen.data[2]).toBeLessThan(110);
    const hidden = makeImage(4, 4, () => [0, 255, 255, 0]);
    expect(() => createMatchColorCube(hidden, target, 'Matched')).toThrow('visible pixels');
  });

  it('keeps dark hair and dark leaves the color the transfer gives them', () => {
    // The table is coarse in the dark: read from its corners alone, both turn red here.
    const target = makeImage(64, 64, (x, y) => {
      const step = (x * 7 + y * 3) % 17;
      if (y < 24) return [34 + step, 24 + step, 17 + step, 255];
      return y < 44 ? [26 + step, 38 + step, 20 + step, 255] : [176 + step, 110 + step, 84 + step, 255];
    });
    const reference = makeImage(64, 64, (x, y) => y < 40 ? [214 + x % 9, 216 + x % 9, 214 + x % 9, 255] : [120 + x, 100 + x, 90 + x, 255]);
    const wanted = { ...target, data: new Uint8ClampedArray(target.data) };
    const transfer = createColorTransfer(labStats(target.data, 64, 64), labStats(reference.data, 64, 64));
    const color = new Float32Array(3);
    for (let at = 0; at < wanted.data.length; at += 4) {
      transfer(wanted.data[at]! / 255, wanted.data[at + 1]! / 255, wanted.data[at + 2]! / 255, color, 0);
      color.forEach((value, channel) => { wanted.data[at + channel] = Math.round(linearToSrgbChannel(value) * 255); });
    }
    expect(furthest(matched(target, reference), wanted)).toBeLessThanOrEqual(9);
  });
});
