import { describe, expect, it } from 'vitest';

import { trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { createRasterLayer } from '@/model/Layer';
import { createVectorFill, createVectorStroke, type VectorContent } from '@/model/VectorContent';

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
