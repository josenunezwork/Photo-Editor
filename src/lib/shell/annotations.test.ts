import { describe, expect, it } from 'vitest';

import { normalizeAnnotationPoint } from './annotations';

describe('normalizeAnnotationPoint', () => {
  const document = { width: 200, height: 100 };

  it('keeps finite image coordinates and clamps a pointer just outside the image', () => {
    expect(normalizeAnnotationPoint(12.5, 90, document)).toEqual({ x: 12.5, y: 90 });
    expect(normalizeAnnotationPoint(-2, 120, document)).toEqual({ x: 0, y: 100 });
  });

  it('rejects non-finite coordinates and malformed bounds', () => {
    expect(normalizeAnnotationPoint(Number.NaN, 10, document)).toBeNull();
    expect(normalizeAnnotationPoint(10, Number.POSITIVE_INFINITY, document)).toBeNull();
    expect(normalizeAnnotationPoint(10, 10, { width: Number.NaN, height: 100 })).toBeNull();
  });
});
