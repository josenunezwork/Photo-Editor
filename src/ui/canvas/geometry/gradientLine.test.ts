import { describe, expect, it } from 'vitest';

import { gradientOffsetAt, gradientStopPoint } from './gradientLine';

const line = { start: { x: 100, y: 40 }, end: { x: 220, y: 200 } };

describe('color stops beside the gradient line', () => {
  it.each(['linear', 'radial', 'reflected', 'conical'] as const)('finds the offset a %s stop was drawn at', (shape) => {
    for (const offset of [0, 0.2, 0.52, 0.9]) {
      const found = gradientOffsetAt(line, shape, gradientStopPoint(line, shape, offset));
      expect(found.offset).toBeCloseTo(offset, 10);
      expect(found.distance).toBeCloseTo(0, 8);
    }
  });

  it('keeps a stop on the ramp past either end of a straight line', () => {
    expect(gradientOffsetAt(line, 'linear', { x: -400, y: -400 }).offset).toBe(0);
    expect(gradientOffsetAt(line, 'linear', { x: 900, y: 900 }).offset).toBe(1);
  });

  it('measures how far a stop was pulled away', () => {
    const flat = { start: { x: 0, y: 0 }, end: { x: 100, y: 0 } };
    expect(gradientOffsetAt(flat, 'linear', { x: 50, y: 78 })).toEqual({ offset: 0.5, distance: 60 });
  });
});
