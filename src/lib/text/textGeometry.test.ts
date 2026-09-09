import { describe, expect, it } from 'vitest';

import { applyHomography } from '@/lib/homography';
import { createRasterLayer } from '@/model/Layer';

import { projectTextSourcePoint, textCssMatrix3d, textSourceViewportProjection, tryTextViewportToSourcePoint } from './textGeometry';

describe('text source viewport projection', () => {
  it('maps a scaled, rotated source box through the shared layer transform and viewport', () => {
    const layer = createRasterLayer({
      height: 50,
      name: 'Headline',
      offset: { x: 20, y: 30 },
      rotation: Math.PI / 2,
      sourceSize: { w: 200, h: 100 },
      width: 100,
    });
    const projection = textSourceViewportProjection(layer, { panX: 7, panY: 11, zoom: 2 });

    expect(projection).not.toBeNull();
    expect(projectTextSourcePoint(projection!, { x: 0, y: 0 })).toMatchObject({ x: 197 });
    expect(projectTextSourcePoint(projection!, { x: 0, y: 0 })?.y).toBeCloseTo(21, 10);
    expect(projectTextSourcePoint(projection!, { x: 200, y: 100 })).toMatchObject({ x: 97 });
    expect(projectTextSourcePoint(projection!, { x: 200, y: 100 })?.y).toBeCloseTo(221, 10);
    const source = tryTextViewportToSourcePoint(layer, { panX: 7, panY: 11, zoom: 2 }, { x: 97, y: 221 });
    expect(source?.x).toBeCloseTo(200, 10);
    expect(source?.y).toBeCloseTo(100, 10);
    expect(projection!.transformOrigin).toBe('0 0');
    expect(projection!.transform).toMatch(/^matrix3d\(/);
  });

  it('preserves a projective quad rather than approximating it as an affine box', () => {
    const layer = createRasterLayer({
      height: 40,
      name: 'Keystone headline',
      sourceSize: { w: 100, h: 40 },
      width: 100,
    });
    const warped = {
      ...layer,
      quad: { corners: [{ x: 25, y: 0 }, { x: 75, y: 0 }, { x: 100, y: 40 }, { x: 0, y: 40 }] as const },
    };
    const projection = textSourceViewportProjection(warped, { panX: 10, panY: 20, zoom: 3 });

    expect(projection).not.toBeNull();
    expect(projectTextSourcePoint(projection!, { x: 50, y: 20 })).toEqual({ x: 160, y: 60 });
    expect(projectTextSourcePoint(projection!, { x: 0, y: 0 })).toEqual({ x: 85, y: 20 });
    expect(projectTextSourcePoint(projection!, { x: 100, y: 40 })).toEqual({ x: 310, y: 140 });
  });

  it('uses the CSS column-major matrix ordering for projective terms', () => {
    const matrix = [2, 3, 5, 7, 11, 13, 17, 19, 23] as const;
    expect(textCssMatrix3d(matrix)).toBe('matrix3d(2, 7, 0, 17, 3, 11, 0, 19, 0, 0, 1, 0, 5, 13, 0, 23)');
    expect(applyHomography(matrix, { x: 2, y: 3 })).toEqual({
      x: (2 * 2 + 3 * 3 + 5) / (17 * 2 + 19 * 3 + 23),
      y: (7 * 2 + 11 * 3 + 13) / (17 * 2 + 19 * 3 + 23),
    });
  });

  it('refuses missing source geometry and an invalid viewport, while preserving the layer-transform fallback for a malformed quad', () => {
    const layer = createRasterLayer({ height: 40, name: 'Invalid', width: 100 });

    expect(textSourceViewportProjection({ ...layer, size: { w: 0, h: 0 }, sourceSize: { w: 0, h: 0 } }, { panX: 0, panY: 0, zoom: 1 })).toBeNull();
    expect(textSourceViewportProjection(layer, { panX: 0, panY: 0, zoom: 0 })).toBeNull();
    const malformedQuad = textSourceViewportProjection({
      ...layer,
      quad: { corners: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 40 }, { x: 100, y: 40 }] as const },
    }, { panX: 0, panY: 0, zoom: 1 });
    expect(malformedQuad).not.toBeNull();
    expect(projectTextSourcePoint(malformedQuad!, { x: 100, y: 40 })).toEqual({ x: 100, y: 40 });
    expect(tryTextViewportToSourcePoint(layer, { panX: 0, panY: 0, zoom: 0 }, { x: 4, y: 5 })).toBeNull();
  });
});
