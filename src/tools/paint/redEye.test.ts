import { describe, expect, it } from 'vitest';

import { removeRedEye, removeRedEyeRegion } from './redEye';

describe('removeRedEye', () => {
  it('neutralizes only red-dominant selected pixels and preserves alpha', () => {
    const image = { width: 3, height: 1, data: new Uint8ClampedArray([
      240, 40, 35, 190,
      120, 100, 90, 255,
      220, 30, 25, 128,
    ]) };
    const output = removeRedEye(image, new Uint8Array([1, 1, 0]));
    expect(output.slice(0, 4)).toEqual(new Uint8ClampedArray([33, 33, 33, 190]));
    expect(output.slice(4, 8)).toEqual(image.data.slice(4, 8));
    expect(output.slice(8, 12)).toEqual(image.data.slice(8, 12));
  });
});

it('blends feathered coverage exactly in its bounded region', () => {
  const image = { width: 1, height: 1, data: Uint8Array.from([200, 40, 20, 77]) };
  expect(Array.from(removeRedEyeRegion(image, Float32Array.of(0.5)))).toEqual([113, 33, 23, 77]);
});
