import { describe, expect, it } from 'vitest';
import { askMarkedAreaBoundsV1 } from './askMarkedAreaBounds';

describe('askMarkedAreaBoundsV1', () => {
  it('bounds the half-covered pixels, so a soft feather does not widen the crop', () => {
    const mask = new Float32Array(10 * 8);
    for (let y = 2; y <= 5; y += 1) for (let x = 3; x <= 7; x += 1) mask[y * 10 + x] = 1;
    mask[1 * 10 + 3] = 0.49; mask[6 * 10 + 8] = 0.3; // feather fade outside the mark
    expect(askMarkedAreaBoundsV1(mask, 10, 8)).toEqual({ x: 3, y: 2, width: 5, height: 4 });
  });
  it('is null for an empty or wrongly sized mask', () => {
    expect(askMarkedAreaBoundsV1(new Float32Array(80), 10, 8)).toBeNull();
    expect(askMarkedAreaBoundsV1(new Float32Array(81).fill(1), 10, 8)).toBeNull();
  });
});
