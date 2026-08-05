import { describe, expect, it } from 'vitest';

import { dodgeBurnChannel, spongeSaturation } from './tonal';

describe('dodgeBurnChannel', () => {
  it.each([
    ['highlights', 0.6, 0.5, 0.6 * (1 + 0.5 * 0.333333)],
    ['highlights', 0.6, -0.5, 0.6 * (1 - 0.5 * 0.333333)],
    ['midtones', 0.25, 0.5, 0.25 ** (1 / 1.5)],
    ['midtones', 0.25, -0.5, 0.25 ** (1 + 0.5 * 0.333333)],
    ['shadows', 0.25, 0.5, 0.333333 * 0.5 + 0.25 - 0.333333 * 0.5 * 0.25],
    ['shadows', 0.25, -0.5, (0.25 - 0.333333 * 0.5) / (1 - 0.333333 * 0.5)],
  ] as const)('%s with exposure %s', (range, value, exposure, expected) => {
    expect(dodgeBurnChannel(value, exposure, range)).toBeCloseTo(expected, 7);
  });

  it('clips the negative-shadow threshold and output range', () => {
    expect(dodgeBurnChannel(0.1, -1, 'shadows')).toBe(0);
    expect(dodgeBurnChannel(1, 1, 'highlights')).toBe(1);
  });
});

describe('spongeSaturation', () => {
  it('matches both saturation branches and their degenerates', () => {
    expect(spongeSaturation(0.6, 0.5, 'saturate')).toBeCloseTo(0.6 * (1 + 0.333333 * 0.5), 7);
    expect(spongeSaturation(0.6, 0.5, 'desaturate')).toBeCloseTo(0.6 * (1 - 0.333333 * 0.5), 7);
    expect(spongeSaturation(0, 1, 'saturate')).toBe(0);
    expect(spongeSaturation(1, 1, 'saturate')).toBe(1);
  });
});
