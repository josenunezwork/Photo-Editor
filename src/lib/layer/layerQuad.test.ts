import { describe, expect, it } from 'vitest';

import { createAdjustmentLayer, createGroupLayer, createRasterLayer, type LayerQuad } from '@/model/Layer';

import { layerDocumentBounds } from './layerTransform';
import {
  layerMovedToPosition,
  layerTransformPosition,
  layerVisibleBoxSize,
  layerQuadFromCorners,
  layerTypeSupportsQuad,
  normalizeLayerQuad,
  normalizeLayerQuads,
  quadCorners,
  quadTransform,
  translateLayerQuad,
  withQuadCorner,
} from './layerQuad';

const SIZE = { w: 100, h: 40 };
const VALID = { corners: [{ x: 25, y: 0 }, { x: 75, y: 0 }, { x: 100, y: 40 }, { x: 0, y: 40 }] } as const;

describe('layerTypeSupportsQuad', () => {
  it('admits raster layers only', () => {
    expect(layerTypeSupportsQuad('raster')).toBe(true);
    expect(layerTypeSupportsQuad('group')).toBe(false);
    expect(layerTypeSupportsQuad('adjustment')).toBe(false);
  });
});

describe('normalizeLayerQuad', () => {
  it('accepts a well-formed quad on a raster layer and copies its corners', () => {
    const normalized = normalizeLayerQuad(VALID, 'raster', SIZE);
    expect(normalized?.corners).toEqual(VALID.corners);
    expect(normalized?.corners[0]).not.toBe(VALID.corners[0]);
  });

  it('drops a quad on a layer type the compositor cannot warp', () => {
    expect(normalizeLayerQuad(VALID, 'group', SIZE)).toBeUndefined();
    expect(normalizeLayerQuad(VALID, 'adjustment', SIZE)).toBeUndefined();
  });

  it('drops absent, malformed, and degenerate persisted values rather than repairing them', () => {
    expect(normalizeLayerQuad(undefined, 'raster', SIZE)).toBeUndefined();
    expect(normalizeLayerQuad(null, 'raster', SIZE)).toBeUndefined();
    expect(normalizeLayerQuad({}, 'raster', SIZE)).toBeUndefined();
    expect(normalizeLayerQuad({ corners: 'nope' }, 'raster', SIZE)).toBeUndefined();
    expect(normalizeLayerQuad({ corners: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }, 'raster', SIZE)).toBeUndefined();
    // Bowtie.
    expect(normalizeLayerQuad({ corners: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 40 }, { x: 100, y: 40 }] }, 'raster', SIZE)).toBeUndefined();
    // NaN corner.
    expect(normalizeLayerQuad({ corners: [{ x: Number.NaN, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 40 }, { x: 0, y: 40 }] }, 'raster', SIZE)).toBeUndefined();
  });

  it('drops an otherwise valid quad when the source rect cannot carry a homography', () => {
    expect(normalizeLayerQuad(VALID, 'raster', { w: 0, h: 40 })).toBeUndefined();
    expect(normalizeLayerQuad(VALID, 'raster', { w: Number.NaN, h: 40 })).toBeUndefined();
  });

  it('ignores inherited properties: only own corner data is read', () => {
    const hostile = Object.create({ corners: VALID.corners }) as object;
    expect(normalizeLayerQuad(hostile, 'raster', SIZE)?.corners).toEqual(VALID.corners);
  });
});

describe('normalizeLayerQuads', () => {
  it('returns the same array identity when no layer carries a quad', () => {
    const layers = [createRasterLayer({ name: 'A', width: 10, height: 10 }), createGroupLayer({ name: 'G', width: 10, height: 10 })];
    expect(normalizeLayerQuads(layers)).toBe(layers);
  });

  it('strips a quad from a group and a degenerate quad from a raster layer', () => {
    const raster = { ...createRasterLayer({ name: 'A', width: 100, height: 40 }), quad: VALID as LayerQuad };
    const bowtie = {
      ...createRasterLayer({ name: 'B', width: 100, height: 40 }),
      quad: { corners: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 40 }, { x: 100, y: 40 }] } as LayerQuad,
    };
    const group = { ...createGroupLayer({ name: 'G', width: 100, height: 40 }), quad: VALID as LayerQuad };
    const adjustment = { ...createAdjustmentLayer({ name: 'Adj', width: 100, height: 40, effects: [] }), quad: VALID as LayerQuad };

    const normalized = normalizeLayerQuads([raster, bowtie, group, adjustment]);

    expect(normalized[0]).toBe(raster);
    expect('quad' in (normalized[1] as object)).toBe(false);
    expect('quad' in (normalized[2] as object)).toBe(false);
    expect('quad' in (normalized[3] as object)).toBe(false);
  });
});

describe('quadTransform', () => {
  it('memoizes on the quad object and re-solves when the source rect changes', () => {
    const quad = { corners: VALID.corners } as LayerQuad;
    const first = quadTransform({ size: SIZE, quad });
    expect(first).not.toBeNull();
    expect(quadTransform({ size: SIZE, quad })).toBe(first);
    expect(quadTransform({ size: { w: 200, h: 40 }, quad })).not.toBe(first);
  });

  it('returns null for absent, degenerate, and unusable geometry', () => {
    expect(quadTransform(null)).toBeNull();
    expect(quadTransform({ size: SIZE })).toBeNull();
    expect(quadTransform({ size: SIZE, quad: null })).toBeNull();
    expect(quadTransform({ size: { w: 0, h: 0 }, quad: VALID as LayerQuad })).toBeNull();
  });

  it('exposes the corners only when they are renderable', () => {
    expect(quadCorners({ size: SIZE, quad: VALID as LayerQuad })).toEqual(VALID.corners);
    expect(quadCorners({ size: SIZE })).toBeNull();
  });
});

describe('quad editing helpers', () => {
  it('translates every corner by the same delta', () => {
    expect(translateLayerQuad(VALID as LayerQuad, 10, -5).corners).toEqual([
      { x: 35, y: -5 }, { x: 85, y: -5 }, { x: 110, y: 35 }, { x: 10, y: 35 },
    ]);
  });

  it('replaces a single corner and refuses a move that degenerates the quad', () => {
    const moved = withQuadCorner(VALID as LayerQuad, 1, { x: 90, y: 5 });
    expect(moved?.corners[1]).toEqual({ x: 90, y: 5 });
    expect(moved?.corners[0]).toEqual({ x: 25, y: 0 });

    // Dragging TR across BL folds the quad: refuse, so the caller keeps the last valid one.
    expect(withQuadCorner(VALID as LayerQuad, 1, { x: -50, y: 60 })).toBeNull();
    expect(withQuadCorner(VALID as LayerQuad, 4, { x: 0, y: 0 })).toBeNull();
    expect(withQuadCorner(VALID as LayerQuad, -1, { x: 0, y: 0 })).toBeNull();
    expect(withQuadCorner(VALID as LayerQuad, 1.5, { x: 0, y: 0 })).toBeNull();
  });

  it('builds a quad from corners only when they are renderable', () => {
    expect(layerQuadFromCorners(VALID.corners)?.corners).toEqual(VALID.corners);
    expect(layerQuadFromCorners([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }])).toBeNull();
  });
});

describe('layerMovedToPosition', () => {
  it('moves only the named axis and leaves a fractional other axis alone', () => {
    const layer = createRasterLayer({ name: 'Box', width: 20, height: 20, offset: { x: 7.5, y: 10.5 } });

    expect(layerMovedToPosition(layer, 'x', 30).offset).toEqual({ x: 30, y: 10.5 });
    expect(layerMovedToPosition(layer, 'y', 30).offset).toEqual({ x: 7.5, y: 30 });
  });
});

describe('rotated layers report and take the position of the box the person sees', () => {
  const turned = createRasterLayer({ name: 'Turned', width: 200, height: 100, offset: { x: 100, y: 100 }, rotation: Math.PI / 2 });

  it('reads the visible top-left, not the hidden unrotated corner', () => {
    const position = layerTransformPosition(turned);
    expect(position.x).toBeCloseTo(150, 9);
    expect(position.y).toBeCloseTo(50, 9);
    const tilted = createRasterLayer({ name: 'Tilted', width: 100, height: 60, offset: { x: 20, y: 30 }, rotation: Math.PI / 5 });
    const bounds = layerDocumentBounds(tilted);
    expect(layerTransformPosition(tilted).x).toBeCloseTo(bounds.x, 9);
    expect(layerTransformPosition(tilted).y).toBeCloseTo(bounds.y, 9);
  });

  it('moves the visible edge to the typed value and keeps size, rotation and the other axis', () => {
    const left = layerMovedToPosition(turned, 'x', 0);
    expect(layerDocumentBounds(left).x).toBeCloseTo(0, 9);
    expect(left.offset.y).toBe(turned.offset.y);
    expect(left.size).toEqual(turned.size);
    expect(left.rotation).toBe(turned.rotation);
    const top = layerMovedToPosition(turned, 'y', 0);
    expect(layerDocumentBounds(top).y).toBeCloseTo(0, 9);
    expect(top.offset.x).toBe(turned.offset.x);
  });

  it('returns the same layer when the typed value is the current visible position', () => {
    const position = layerTransformPosition(turned);
    expect(layerMovedToPosition(turned, 'x', position.x)).toBe(turned);
    expect(layerMovedToPosition(turned, 'y', position.y)).toBe(turned);
  });
});

describe('layerVisibleBoxSize', () => {
  it('is the size of the box the layer covers, the box X and Y anchor', () => {
    const plain = createRasterLayer({ id: 'box-plain', name: 'Plain', width: 1000, height: 500 });
    expect(layerVisibleBoxSize(plain)).toEqual({ w: 1000, h: 500 });
    for (const rotation of [Math.PI / 2, Math.PI / 6, -Math.PI / 3]) {
      const turned = { ...plain, rotation };
      const bounds = layerDocumentBounds(turned);
      const size = layerVisibleBoxSize(turned);
      expect(size.w).toBeCloseTo(bounds.w, 6);
      expect(size.h).toBeCloseTo(bounds.h, 6);
    }
    const quad = { ...createRasterLayer({ id: 'box-quad', name: 'Quad', width: 100, height: 40 }), quad: VALID as LayerQuad };
    expect(layerVisibleBoxSize(quad)).toEqual({ w: 100, h: 40 });
  });
});
