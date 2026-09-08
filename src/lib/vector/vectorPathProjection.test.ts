import { describe, expect, it } from 'vitest';

import { tryDocumentToSourcePoint, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { createRasterLayer } from '@/model/Layer';
import { createVectorFill, createVectorStroke, type VectorContent } from '@/model/VectorContent';

import { anchorAt, moveVectorAnchor } from './vectorPathEdit';
import { hitTestProjectedVectorAnchors, projectVectorAnchors, projectVectorPolylines } from './vectorPathProjection';

function content(anchors: VectorContent['shapes'][number]['path']['subpaths'][number]['anchors'], closed = false): VectorContent {
  return {
    shapes: [{
      id: 'shape',
      path: { subpaths: [{ anchors, closed }] },
      fill: createVectorFill(),
      stroke: createVectorStroke(),
    }],
  };
}

describe('projected vector editing geometry', () => {
  const scaled = createRasterLayer({ name: 'Scaled', width: 100, height: 20, sourceSize: { w: 10, h: 10 } });

  it('hits the visible 7px anisotropic-scale boundary and rejects the epsilon outside it', () => {
    const anchors = projectVectorAnchors(scaled, content([{ x: 5, y: 5 }]));
    expect(anchors[0]?.documentPoint).toEqual({ x: 50, y: 10 });
    expect(hitTestProjectedVectorAnchors(anchors, { x: 50, y: 17 }, 7)?.kind).toBe('anchor');
    expect(hitTestProjectedVectorAnchors(anchors, { x: 50, y: 17.001 }, 7)).toBeNull();
  });

  it('keeps document distance zoom-normalized and follows rotation', () => {
    const rotated = createRasterLayer({ name: 'Rotated', width: 20, height: 10, sourceSize: { w: 20, h: 10 }, rotation: Math.PI / 2 });
    const anchors = projectVectorAnchors(rotated, content([{ x: 10, y: 5 }]));
    const point = anchors[0]?.documentPoint;
    expect(point).toEqual({ x: 10, y: 5 });

    for (const zoom of [0.5, 1, 2]) {
      const radius = 7 / zoom;
      expect(hitTestProjectedVectorAnchors(anchors, { x: 10, y: 5 + radius }, radius)?.kind).toBe('anchor');
      expect(hitTestProjectedVectorAnchors(anchors, { x: 10, y: 5 + radius + 0.001 }, radius)).toBeNull();
    }
  });

  it('chooses the nearest visible candidate and gives a coincident handle precedence', () => {
    const nearest = projectVectorAnchors(scaled, content([{ x: 1, y: 1 }, { x: 2, y: 2 }]));
    expect(hitTestProjectedVectorAnchors(nearest, { x: 19, y: 4 }, 20)?.ref.anchorIndex).toBe(1);

    const coincident = projectVectorAnchors(scaled, content([{ x: 5, y: 5, hOut: { x: 5, y: 5 } }]));
    expect(hitTestProjectedVectorAnchors(coincident, { x: 50, y: 10 }, 7)?.kind).toBe('hOut');
  });

  it('preserves an off-centre grab through a one-pixel move under anisotropic scale', () => {
    const vector = content([{ x: 5, y: 5 }]);
    const projected = projectVectorAnchors(scaled, vector);
    const pointerDown = { x: 56, y: 10 };
    const hit = hitTestProjectedVectorAnchors(projected, pointerDown, 7);
    const pointerSource = tryDocumentToSourcePoint(scaled, pointerDown);
    const currentSource = tryDocumentToSourcePoint(scaled, { x: 57, y: 10 });

    expect(hit?.sourcePoint).toEqual({ x: 5, y: 5 });
    expect(pointerSource).toEqual({ x: 5.6, y: 5 });
    expect(currentSource).toEqual({ x: 5.7, y: 5 });
    if (!hit || !pointerSource || !currentSource) throw new Error('Expected an invertible affine drag.');

    const moved = moveVectorAnchor(vector, hit.ref, {
      x: currentSource.x + hit.sourcePoint.x - pointerSource.x,
      y: currentSource.y + hit.sourcePoint.y - pointerSource.y,
    });
    const movedAnchor = anchorAt(moved, hit.ref);
    if (!movedAnchor) throw new Error('Expected the affine anchor after its drag.');
    const movedDocument = trySourceToDocumentPoint(scaled, movedAnchor);

    expect(movedAnchor.x).toBeCloseTo(5.1, 12);
    expect(movedAnchor.y).toBe(5);
    expect(movedDocument?.x).toBeCloseTo(51, 12);
    expect(movedDocument?.y).toBe(10);
  });

  it('preserves an off-centre grab through a one-pixel move under perspective', () => {
    const perspective = {
      ...createRasterLayer({ name: 'Perspective', width: 100, height: 40, sourceSize: { w: 100, h: 40 } }),
      quad: { corners: [{ x: 25, y: 0 }, { x: 75, y: 0 }, { x: 100, y: 40 }, { x: 0, y: 40 }] as const },
    };
    const vector = content([{ x: 50, y: 20 }]);
    const projected = projectVectorAnchors(perspective, vector);
    const anchorDocument = projected[0]?.documentPoint;
    if (!anchorDocument) throw new Error('Expected a projectable perspective anchor.');

    const pointerDown = { x: anchorDocument.x + 6, y: anchorDocument.y };
    const hit = hitTestProjectedVectorAnchors(projected, pointerDown, 7);
    const pointerSource = tryDocumentToSourcePoint(perspective, pointerDown);
    const currentSource = tryDocumentToSourcePoint(perspective, { x: pointerDown.x + 1, y: pointerDown.y });
    if (!hit || !pointerSource || !currentSource) throw new Error('Expected an invertible perspective drag.');

    const moved = moveVectorAnchor(vector, hit.ref, {
      x: currentSource.x + hit.sourcePoint.x - pointerSource.x,
      y: currentSource.y + hit.sourcePoint.y - pointerSource.y,
    });
    const movedAnchor = anchorAt(moved, hit.ref);
    const movedDocument = movedAnchor ? trySourceToDocumentPoint(perspective, movedAnchor) : null;

    expect(movedAnchor?.x).toBeCloseTo(51.5, 12);
    expect(movedAnchor?.y).toBeCloseTo(20, 12);
    expect(movedDocument?.x).toBeCloseTo(anchorDocument.x + 1, 12);
    expect(movedDocument?.y).toBeCloseTo(anchorDocument.y, 12);
  });

  it('omits an unprojectable anchor while retaining a valid anchor with an unprojectable handle', () => {
    const layer = {
      ...createRasterLayer({ name: 'Horizon', width: 100, height: 100, sourceSize: { w: 100, h: 100 } }),
      quad: { corners: [{ x: 400, y: 0 }, { x: 600, y: 0 }, { x: 1000, y: 500 }, { x: 0, y: 500 }] as const },
    };
    const horizon = { x: 50, y: 125 };
    expect(trySourceToDocumentPoint(layer, horizon)).toBeNull();

    const anchors = projectVectorAnchors(layer, content([
      { x: 50, y: 50, hOut: horizon },
      { x: horizon.x, y: horizon.y },
    ]));
    expect(anchors).toHaveLength(1);
    expect(anchors[0]?.hOut).toBeNull();
  });

  it('splits failed projected runs and never retains false closure', () => {
    const layer = {
      ...createRasterLayer({ name: 'Split', width: 100, height: 100, sourceSize: { w: 100, h: 100 } }),
      quad: { corners: [{ x: 400, y: 0 }, { x: 600, y: 0 }, { x: 1000, y: 500 }, { x: 0, y: 500 }] as const },
    };
    const polylines = projectVectorPolylines(layer, content([
      { x: 10, y: 10 }, { x: 50, y: 125 }, { x: 90, y: 10 },
    ], true));
    expect(polylines).toEqual([
      { closed: false, points: [trySourceToDocumentPoint(layer, { x: 10, y: 10 })] },
      { closed: false, points: [trySourceToDocumentPoint(layer, { x: 90, y: 10 })] },
    ]);
  });
});
