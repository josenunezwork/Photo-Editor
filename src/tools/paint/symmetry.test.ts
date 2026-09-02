import { describe, expect, it } from 'vitest';

import type { RasterLayerGeometry } from '@/lib/layer/layerTransform';

import type { BrushSample } from './brush';
import {
  MAX_RADIAL_SYMMETRY_SEGMENTS,
  mirrorImageCount,
  mirrorPoints,
  mirrorSourceSamples,
  normalizeRadialSymmetrySegments,
  type SymmetryMode,
} from './symmetry';

const identityLayer = (w: number, h: number): RasterLayerGeometry => ({
  offset: { x: 0, y: 0 },
  rotation: 0,
  size: { w, h },
  sourceSize: { w, h },
});

function expectPointClose(actual: { x: number; y: number } | undefined, expected: { x: number; y: number }): void {
  expect(actual).toBeDefined();
  expect(actual?.x).toBeCloseTo(expected.x, 8);
  expect(actual?.y).toBeCloseTo(expected.y, 8);
}

describe('mirrorPoints', () => {
  it('returns nothing when symmetry is off', () => {
    expect(mirrorPoints({ x: 10, y: 20 }, 'off', { cx: 50, cy: 50 })).toEqual([]);
  });

  it('reflects across the vertical centre line for an even-width document', () => {
    // width 4 → centre x = 2. x=0.5 → 3.5, x=3 → 1, centre pixel maps to itself.
    const axis = { cx: 2, cy: 2 };
    expect(mirrorPoints({ x: 0.5, y: 1 }, 'vertical', axis)).toEqual([{ x: 3.5, y: 1 }]);
    expect(mirrorPoints({ x: 3, y: 1 }, 'vertical', axis)).toEqual([{ x: 1, y: 1 }]);
    expect(mirrorPoints({ x: 2, y: 1 }, 'vertical', axis)).toEqual([{ x: 2, y: 1 }]);
  });

  it('reflects across the vertical centre line for an odd-width document', () => {
    // width 5 → centre x = 2.5. x=1 → 4, x=2.5 (centre) → 2.5 stays put.
    const axis = { cx: 2.5, cy: 2.5 };
    expect(mirrorPoints({ x: 1, y: 0 }, 'vertical', axis)).toEqual([{ x: 4, y: 0 }]);
    expect(mirrorPoints({ x: 2.5, y: 0 }, 'vertical', axis)).toEqual([{ x: 2.5, y: 0 }]);
  });

  it('reflects across the horizontal centre line (even and odd heights)', () => {
    expect(mirrorPoints({ x: 7, y: 1 }, 'horizontal', { cx: 5, cy: 2 })).toEqual([{ x: 7, y: 3 }]);
    expect(mirrorPoints({ x: 7, y: 1 }, 'horizontal', { cx: 5, cy: 2.5 })).toEqual([{ x: 7, y: 4 }]);
  });

  it('produces the three mirror images for both-axis (4-way) symmetry', () => {
    const axis = { cx: 4, cy: 3 };
    expect(mirrorPoints({ x: 1, y: 1 }, 'both', axis)).toEqual([
      { x: 7, y: 1 },
      { x: 1, y: 5 },
      { x: 7, y: 5 },
    ]);
  });

  it('is an involution: mirroring a mirror image returns the original point', () => {
    const axis = { cx: 3.5, cy: 6 };
    const point = { x: 1.25, y: 9 };
    for (const mode of ['vertical', 'horizontal'] as SymmetryMode[]) {
      const [image] = mirrorPoints(point, mode, axis);
      expect(image).toBeDefined();
      expect(mirrorPoints(image!, mode, axis)[0]).toEqual(point);
    }
  });

  it('rotates through an even N while excluding the original', () => {
    const images = mirrorPoints(
      { x: 10, y: 0 },
      'radial',
      { cx: 0, cy: 0 },
      { mirror: false, segments: 4 },
    );
    expect(images).toHaveLength(3);
    expectPointClose(images[0], { x: 0, y: 10 });
    expectPointClose(images[1], { x: -10, y: 0 });
    expectPointClose(images[2], { x: 0, y: -10 });
  });

  it('rotates through an odd N with equal angular spacing', () => {
    const images = mirrorPoints(
      { x: 10, y: 0 },
      'radial',
      { cx: 0, cy: 0 },
      { mirror: false, segments: 3 },
    );
    expect(images).toHaveLength(2);
    expectPointClose(images[0], { x: -5, y: Math.sqrt(75) });
    expectPointClose(images[1], { x: -5, y: -Math.sqrt(75) });
  });

  it('makes N=2 the existing 180-degree both-axis image', () => {
    const point = { x: 2, y: 3 };
    const axis = { cx: 10, cy: 8 };
    const radial = mirrorPoints(point, 'radial', axis, { mirror: false, segments: 2 });
    const both = mirrorPoints(point, 'both', axis);

    expect(radial).toHaveLength(1);
    expectPointClose(radial[0], both[2]!);
  });

  it('keeps stable transform slots at the centre pixel of an odd-sized document', () => {
    const images = mirrorPoints(
      { x: 2.5, y: 2.5 },
      'radial',
      { cx: 2.5, cy: 2.5 },
      { mirror: true, segments: 5 },
    );

    expect(images).toHaveLength(9);
    for (const image of images) {
      expectPointClose(image, { x: 2.5, y: 2.5 });
    }
  });

  it('keeps radial slot cardinality stable when a stroke leaves the centre', () => {
    const axis = { cx: 2.5, cy: 2.5 };
    const radial = { mirror: true, segments: 5 };
    const centreImages = mirrorPoints({ x: 2.5, y: 2.5 }, 'radial', axis, radial);
    const movedImages = mirrorPoints({ x: 3.5, y: 2.5 }, 'radial', axis, radial);

    expect(centreImages).toHaveLength(9);
    expect(movedImages).toHaveLength(9);
  });

  it('adds the reflected rotational orbit in deterministic mandala order', () => {
    const point = { x: 3, y: 1 };
    const images = mirrorPoints(point, 'radial', { cx: 0, cy: 0 }, { mirror: true, segments: 4 });

    expect(images).toHaveLength(7);
    expectPointClose(images[0], { x: -1, y: 3 });
    expectPointClose(images[1], { x: -3, y: -1 });
    expectPointClose(images[2], { x: 1, y: -3 });
    expectPointClose(images[3], { x: -3, y: 1 });
    expectPointClose(images[4], { x: -1, y: -3 });
    expectPointClose(images[5], { x: 3, y: -1 });
    expectPointClose(images[6], { x: 1, y: 3 });
  });

  it('preserves spacing because each radial transform is an isometry', () => {
    const axis = { cx: 11, cy: 7 };
    const start = { x: 4, y: 3 };
    const end = { x: 9, y: 15 };
    const startImages = mirrorPoints(start, 'radial', axis, { mirror: true, segments: 7 });
    const endImages = mirrorPoints(end, 'radial', axis, { mirror: true, segments: 7 });
    const primaryDistance = Math.hypot(end.x - start.x, end.y - start.y);

    expect(startImages).toHaveLength(endImages.length);
    for (let index = 0; index < startImages.length; index += 1) {
      const a = startImages[index]!;
      const b = endImages[index]!;
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(primaryDistance, 8);
    }
  });
});

describe('normalizeRadialSymmetrySegments', () => {
  it('treats N <= 1 and non-finite input as off, and clamps the supported range', () => {
    expect(normalizeRadialSymmetrySegments(-4)).toBe(1);
    expect(normalizeRadialSymmetrySegments(1)).toBe(1);
    expect(normalizeRadialSymmetrySegments(Number.NaN)).toBe(1);
    expect(normalizeRadialSymmetrySegments(2.4)).toBe(2);
    expect(normalizeRadialSymmetrySegments(2.6)).toBe(3);
    expect(normalizeRadialSymmetrySegments(99)).toBe(MAX_RADIAL_SYMMETRY_SEGMENTS);
  });
});

describe('mirrorImageCount', () => {
  it('matches the length of mirrorPoints for every mode', () => {
    const axis = { cx: 10, cy: 10 };
    for (const mode of ['off', 'vertical', 'horizontal', 'both', 'radial'] as SymmetryMode[]) {
      expect(mirrorImageCount(mode)).toBe(mirrorPoints({ x: 3, y: 4 }, mode, axis).length);
    }
  });

  it('counts the optional reflected radial orbit and guards N <= 1 as off', () => {
    expect(mirrorImageCount('radial', { mirror: false, segments: 8 })).toBe(7);
    expect(mirrorImageCount('radial', { mirror: true, segments: 8 })).toBe(15);
    expect(mirrorImageCount('radial', { mirror: true, segments: 1 })).toBe(0);
  });
});

describe('mirrorSourceSamples', () => {
  it('mirrors about the document centre and carries pressure through, for an identity layer', () => {
    const layer = identityLayer(4, 4); // centre = (2, 2)
    const sample: BrushSample = { x: 0.5, y: 1, pressure: 0.42 };
    expect(mirrorSourceSamples(layer, 4, 4, sample, 'vertical')).toEqual([
      { x: 3.5, y: 1, pressure: 0.42 },
    ]);
  });

  it('returns an empty list when symmetry is off', () => {
    const layer = identityLayer(8, 8);
    expect(mirrorSourceSamples(layer, 8, 8, { x: 2, y: 2, pressure: 1 }, 'off')).toEqual([]);
  });

  it('reflects about the DOCUMENT centre even when the layer is offset', () => {
    // Layer sits at document offset (10, 0); a source point at x=0 is document x=10.
    // Document width 40 → centre x = 20 → mirrored document x = 30 → source x = 20.
    const layer: RasterLayerGeometry = {
      offset: { x: 10, y: 0 },
      rotation: 0,
      size: { w: 20, h: 20 },
      sourceSize: { w: 20, h: 20 },
    };
    const [mirror] = mirrorSourceSamples(layer, 40, 20, { x: 0, y: 5, pressure: 1 }, 'vertical');
    expect(mirror).toBeDefined();
    expect(mirror!.x).toBeCloseTo(20, 6);
    expect(mirror!.y).toBeCloseTo(5, 6);
  });

  it('rotates in document space before mapping back through an offset layer', () => {
    const layer: RasterLayerGeometry = {
      offset: { x: 10, y: 5 },
      rotation: 0,
      size: { w: 20, h: 20 },
      sourceSize: { w: 20, h: 20 },
    };
    const images = mirrorSourceSamples(
      layer,
      40,
      30,
      { x: 15, y: 10, pressure: 0.75 },
      'radial',
      { mirror: false, segments: 4 },
    );

    expect(images).toHaveLength(3);
    expectPointClose(images[0], { x: 10, y: 15 });
    expectPointClose(images[1], { x: 5, y: 10 });
    expectPointClose(images[2], { x: 10, y: 5 });
    expect(images.every((sample) => sample.pressure === 0.75)).toBe(true);
  });

  it('maps radial copies back through rotated, non-uniform layer scaling', () => {
    const layer: RasterLayerGeometry = {
      offset: { x: 10, y: 20 },
      rotation: Math.PI / 2,
      size: { w: 40, h: 20 },
      sourceSize: { w: 20, h: 20 },
    };
    const images = mirrorSourceSamples(
      layer,
      60,
      60,
      { x: 5, y: 10, pressure: 0.6 },
      'radial',
      { mirror: false, segments: 2 },
    );

    expect(images).toHaveLength(1);
    expectPointClose(images[0], { x: 15, y: 10 });
    expect(images[0]?.pressure).toBe(0.6);
  });
});
