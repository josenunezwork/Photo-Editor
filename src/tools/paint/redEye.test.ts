import { describe, expect, it } from 'vitest';

import { removeRedEyeRegion } from './redEye';

describe('removeRedEyeRegion', () => {
  it('neutralizes only red-dominant selected pixels and preserves alpha', () => {
    const image = { width: 3, height: 1, data: new Uint8ClampedArray([
      240, 40, 35, 190,
      120, 100, 90, 255,
      220, 30, 25, 128,
    ]) };
    const output = Array.from(removeRedEyeRegion(image, new Uint8Array([1, 1, 0])));
    expect(output.slice(0, 4)).toEqual([33, 33, 33, 190]);
    expect(output.slice(4, 8)).toEqual(Array.from(image.data.slice(4, 8)));
    expect(output.slice(8, 12)).toEqual(Array.from(image.data.slice(8, 12)));
  });
});

it('blends feathered coverage exactly in its bounded region', () => {
  const image = { width: 1, height: 1, data: Uint8Array.from([200, 40, 20, 77]) };
  expect(Array.from(removeRedEyeRegion(image, Float32Array.of(0.5)))).toEqual([113, 33, 23, 77]);
});

it('leaves warm skin tones and fully transparent pixels in the selection byte-identical', () => {
  const data = Uint8Array.from([
    210, 150, 125, 255,
    165, 115, 95, 255,
    130, 85, 65, 255,
    240, 20, 20, 0,
  ]);
  const output = removeRedEyeRegion({ width: 4, height: 1, data }, Float32Array.of(1, 1, 1, 1));
  expect(Array.from(output)).toEqual(Array.from(data));
});

it('corrects a borderline pupil edge partially rather than all at once', () => {
  const data = Uint8Array.from([190, 100, 95, 255]);
  const [r, g, b, a] = Array.from(removeRedEyeRegion({ width: 1, height: 1, data }, Float32Array.of(1)));
  const neutral = Math.round((100 + 95) * 0.5 * 0.88);
  expect(a).toBe(255);
  expect(r).toBeLessThan(190);
  expect(r).toBeGreaterThan(neutral);
  expect(g).toBeLessThanOrEqual(100);
  expect(b).toBeLessThanOrEqual(95);
});
