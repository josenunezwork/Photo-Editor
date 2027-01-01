import { describe, expect, it } from 'vitest';
import { LIMIT_MS, target, nothing, below, drawn } from './geminiImageService.hardMask.testkit';

describe('the mask sent for a photo too large for a soft-zone picture', () => {
  it.each([
    [0.4, 60, 10, 0], [0.4, 75, 10, 0], [0.4, 90, 10, 0], [0.5, 120, 10, 0], [0.35, 120, 10, 0.5],
    [0.1, 25, 10, 0], [0.1, 40, 10, 0], [0.1, 60, 10, 0], [0.1, 40, 30, 0], [0.15, 10, 40, 0],
  ])('covers a cast shadow the app measured with the target: %f dark, %i px long, %i px rim, slant %f', async (strength, length, soft, slant) => {
    const { shadowLeft } = drawn([], nothing, target, below(strength, length, soft, slant));
    const { shadow, out, asToday } = await shadowLeft();
    expect(shadow).toBeGreaterThan(2000);
    expect({ out, asToday }).toEqual({ out: 0, asToday: false });
  }, LIMIT_MS);
});
