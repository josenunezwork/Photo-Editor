import { describe, expect, it } from 'vitest';

import {
  applyHomography,
  homographyFromRect,
  homographyFromUnitSquare,
  homographyToColumnMajor,
  invertHomography,
  isRenderableQuad,
  quadSignedArea,
  type Homography,
  type QuadCorners,
} from './homography';

function quad(...points: [number, number][]): QuadCorners {
  return points.map(([x, y]) => ({ x, y })) as unknown as QuadCorners;
}

/** The document rect corners in the model's TL, TR, BR, BL order. */
function rectQuad(x: number, y: number, w: number, h: number): QuadCorners {
  return quad([x, y], [x + w, y], [x + w, y + h], [x, y + h]);
}

function expectPointClose(actual: { x: number; y: number } | null, x: number, y: number, precision = 9): void {
  expect(actual).not.toBeNull();
  expect(actual?.x).toBeCloseTo(x, precision);
  expect(actual?.y).toBeCloseTo(y, precision);
}

describe('isRenderableQuad', () => {
  it('accepts an axis-aligned rect and a strongly foreshortened convex quad', () => {
    expect(isRenderableQuad(rectQuad(0, 0, 100, 50))).toBe(true);
    expect(isRenderableQuad(quad([100, 10], [900, 140], [820, 700], [180, 520]))).toBe(true);
    // A keystone with one edge four times the other is still single-valued.
    expect(isRenderableQuad(quad([200, 0], [300, 0], [500, 400], [0, 400]))).toBe(true);
  });

  it('rejects collinear corners', () => {
    expect(isRenderableQuad(quad([0, 0], [10, 0], [20, 0], [30, 0]))).toBe(false);
    // Three collinear points with a fourth off the line: one corner cross is zero.
    expect(isRenderableQuad(quad([0, 0], [50, 0], [100, 0], [50, 40]))).toBe(false);
  });

  it('rejects a self-intersecting bowtie even though its corners are distinct', () => {
    expect(isRenderableQuad(quad([0, 0], [100, 0], [0, 100], [100, 100]))).toBe(false);
  });

  it('rejects a concave quad, whose horizon would cross the source rect', () => {
    expect(isRenderableQuad(quad([0, 0], [100, 0], [50, 40], [0, 100]))).toBe(false);
  });

  it('rejects zero-area, non-finite, and absurdly distant corners', () => {
    expect(isRenderableQuad(rectQuad(0, 0, 0, 0))).toBe(false);
    expect(isRenderableQuad(quad([0, 0], [0.4, 0], [0.4, 0.4], [0, 0.4]))).toBe(false);
    expect(isRenderableQuad(quad([0, 0], [Number.NaN, 0], [10, 10], [0, 10]))).toBe(false);
    expect(isRenderableQuad(quad([0, 0], [Number.POSITIVE_INFINITY, 0], [10, 10], [0, 10]))).toBe(false);
    expect(isRenderableQuad(quad([0, 0], [1e9, 0], [1e9, 1e9], [0, 1e9]))).toBe(false);
  });

  it('rejects anything that is not a four-point array', () => {
    expect(isRenderableQuad(null)).toBe(false);
    expect(isRenderableQuad(undefined)).toBe(false);
    expect(isRenderableQuad([])).toBe(false);
    expect(isRenderableQuad([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }])).toBe(false);
    expect(isRenderableQuad([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 5, y: 5 }])).toBe(false);
    expect(isRenderableQuad([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { y: 10 }])).toBe(false);
  });

  it('accepts both windings', () => {
    const clockwise = rectQuad(0, 0, 100, 50);
    const counterClockwise = quad([0, 0], [0, 50], [100, 50], [100, 0]);
    expect(quadSignedArea(clockwise)).toBeCloseTo(5000, 9);
    expect(quadSignedArea(counterClockwise)).toBeCloseTo(-5000, 9);
    expect(isRenderableQuad(counterClockwise)).toBe(true);
  });
});

describe('homographyFromUnitSquare', () => {
  it('maps the unit square corners onto the quad corners exactly', () => {
    const corners = quad([100, 10], [900, 140], [820, 700], [180, 520]);
    const matrix = homographyFromUnitSquare(corners);
    expect(matrix).not.toBeNull();
    const unitCorners: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];

    unitCorners.forEach(([u, v], index) => {
      const target = corners[index] as { x: number; y: number };
      expectPointClose(applyHomography(matrix as Homography, { x: u, y: v }), target.x, target.y);
    });
  });

  it('degrades to the affine solve for a parallelogram (no projective terms)', () => {
    const matrix = homographyFromUnitSquare(quad([10, 20], [110, 20], [140, 90], [40, 90]));
    expect(matrix).not.toBeNull();
    expect((matrix as Homography)[6]).toBe(0);
    expect((matrix as Homography)[7]).toBe(0);
    expect((matrix as Homography)[8]).toBe(1);
  });

  it('refuses a degenerate quad rather than emitting a matrix', () => {
    expect(homographyFromUnitSquare(quad([0, 0], [100, 0], [0, 100], [100, 100]))).toBeNull();
    expect(homographyFromUnitSquare(quad([0, 0], [10, 0], [20, 0], [30, 0]))).toBeNull();
  });
});

describe('homographyFromRect', () => {
  it('maps the layer-local rect corners onto the quad corners', () => {
    const corners = quad([100, 10], [900, 140], [820, 700], [180, 520]);
    const matrix = homographyFromRect(400, 300, corners);
    expect(matrix).not.toBeNull();
    const rectCorners: [number, number][] = [[0, 0], [400, 0], [400, 300], [0, 300]];

    rectCorners.forEach(([x, y], index) => {
      const target = corners[index] as { x: number; y: number };
      expectPointClose(applyHomography(matrix as Homography, { x, y }), target.x, target.y);
    });
  });

  it('reproduces a pure translation + scale when the quad IS the rect', () => {
    const matrix = homographyFromRect(200, 100, rectQuad(40, 25, 400, 300));
    expect(matrix).not.toBeNull();
    // Half-way across the source rect lands half-way across the document rect.
    expectPointClose(applyHomography(matrix as Homography, { x: 100, y: 50 }), 240, 175);
    expectPointClose(applyHomography(matrix as Homography, { x: 0, y: 100 }), 40, 325);
  });

  it('refuses non-positive or non-finite source dimensions', () => {
    const corners = rectQuad(0, 0, 100, 100);
    expect(homographyFromRect(0, 100, corners)).toBeNull();
    expect(homographyFromRect(100, -1, corners)).toBeNull();
    expect(homographyFromRect(Number.NaN, 100, corners)).toBeNull();
  });
});

describe('invertHomography', () => {
  it('round-trips points through forward and inverse maps', () => {
    const forward = homographyFromRect(640, 480, quad([100, 10], [900, 140], [820, 700], [180, 520]));
    const inverse = invertHomography(forward as Homography);
    expect(inverse).not.toBeNull();

    for (const point of [{ x: 0, y: 0 }, { x: 640, y: 480 }, { x: 123.5, y: 401.25 }, { x: 320, y: 240 }]) {
      const projected = applyHomography(forward as Homography, point);
      expect(projected).not.toBeNull();
      expectPointClose(applyHomography(inverse as Homography, projected as { x: number; y: number }), point.x, point.y, 6);
    }
  });

  it('round-trips a near-affine quad, where the projective terms are tiny but non-zero', () => {
    const forward = homographyFromRect(300, 200, quad([10, 10], [310, 10.5], [310.25, 210], [10, 210]));
    const inverse = invertHomography(forward as Homography);
    expect(inverse).not.toBeNull();
    const projected = applyHomography(forward as Homography, { x: 150, y: 100 });
    expectPointClose(applyHomography(inverse as Homography, projected as { x: number; y: number }), 150, 100, 6);
  });

  it('round-trips an extreme keystone whose far edge is a twentieth of the near edge', () => {
    const forward = homographyFromRect(512, 512, quad([480, 0], [520, 0], [1000, 800], [0, 800]));
    const inverse = invertHomography(forward as Homography);
    expect(inverse).not.toBeNull();
    const projected = applyHomography(forward as Homography, { x: 256, y: 8 });
    expect(projected).not.toBeNull();
    expectPointClose(applyHomography(inverse as Homography, projected as { x: number; y: number }), 256, 8, 4);
  });

  it('keeps the inverse w positive on the layer, so the shader horizon test stays meaningful', () => {
    for (const corners of [
      quad([100, 10], [900, 140], [820, 700], [180, 520]),
      // Counter-clockwise winding: the determinant flips sign, the convention must not.
      quad([100, 10], [180, 520], [820, 700], [900, 140]),
    ]) {
      const inverse = invertHomography(homographyFromRect(400, 300, corners) as Homography);
      expect(inverse).not.toBeNull();
      const matrix = inverse as Homography;

      for (const corner of corners) {
        expect(matrix[6] * corner.x + matrix[7] * corner.y + matrix[8]).toBeGreaterThan(0);
      }
    }
  });

  it('returns null for a singular matrix', () => {
    expect(invertHomography([1, 2, 3, 2, 4, 6, 3, 6, 9])).toBeNull();
    expect(invertHomography([0, 0, 0, 0, 0, 0, 0, 0, 0])).toBeNull();
  });
});

describe('applyHomography', () => {
  it('returns null at and beyond the horizon instead of a signed infinity', () => {
    // w = 1 - x: the horizon sits at x = 1.
    const matrix: Homography = [1, 0, 0, 0, 1, 0, -1, 0, 1];
    expectPointClose(applyHomography(matrix, { x: 0, y: 0 }), 0, 0);
    expectPointClose(applyHomography(matrix, { x: 0.5, y: 0.25 }), 1, 0.5);
    expect(applyHomography(matrix, { x: 1, y: 0 })).toBeNull();
    expect(applyHomography(matrix, { x: 2, y: 0 })).toBeNull();
  });

  it('returns null for non-finite inputs rather than propagating NaN', () => {
    const matrix: Homography = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    expect(applyHomography(matrix, { x: Number.NaN, y: 0 })).toBeNull();
    expect(applyHomography(matrix, { x: Number.POSITIVE_INFINITY, y: 0 })).toBeNull();
  });
});

describe('homographyToColumnMajor', () => {
  it('transposes into the column-major order uniformMatrix3fv expects', () => {
    expect(Array.from(homographyToColumnMajor([1, 2, 3, 4, 5, 6, 7, 8, 9]))).toEqual([1, 4, 7, 2, 5, 8, 3, 6, 9]);
  });

  it('writes into a reused buffer without allocating', () => {
    const buffer = new Float32Array(9);
    expect(homographyToColumnMajor([1, 2, 3, 4, 5, 6, 7, 8, 9], buffer)).toBe(buffer);
    expect(Array.from(buffer)).toEqual([1, 4, 7, 2, 5, 8, 3, 6, 9]);
  });
});
