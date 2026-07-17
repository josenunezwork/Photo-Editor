import { describe, expect, it } from 'vitest';

import type { RasterLayerGeometry } from '@/lib/layerTransform';

import type { BrushSample } from './brush';
import { mirrorImageCount, mirrorPoints, mirrorSourceSamples, type SymmetryMode } from './symmetry';

const identityLayer = (w: number, h: number): RasterLayerGeometry => ({
  offset: { x: 0, y: 0 },
  rotation: 0,
  size: { w, h },
  sourceSize: { w, h },
});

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
});

describe('mirrorImageCount', () => {
  it('matches the length of mirrorPoints for every mode', () => {
    const axis = { cx: 10, cy: 10 };
    for (const mode of ['off', 'vertical', 'horizontal', 'both'] as SymmetryMode[]) {
      expect(mirrorImageCount(mode)).toBe(mirrorPoints({ x: 3, y: 4 }, mode, axis).length);
    }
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
});
