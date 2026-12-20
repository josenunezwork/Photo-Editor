import { describe, expect, it } from 'vitest';

import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { layerMovedToOffset } from './layerQuad';
import { layerDocumentBounds } from './layerTransform';

import { alignedLayerOffset, anchoredLayerOffset, centeredLayerOffset, croppedLayerRect, filledLayerRect, fittedLayerRect, croppedLayerRefusal, LAYER_STACK_END_REASON, layerSetMoveEndRefusal, type LayerAnchor } from './layerAlign';

const BOUNDS = { x: 0, y: 0, w: 100, h: 100 };

describe('placement keeps the axis it does not name', () => {
  const layer = createRasterLayer({ name: 'Box', width: 20, height: 20, offset: { x: 7.5, y: 10.5 } });

  it('align left leaves a fractional y offset alone', () => {
    expect(alignedLayerOffset(layer, BOUNDS, 'left')).toEqual({ x: 0, y: 10.5 });
  });

  it('align top leaves a fractional x offset alone', () => {
    expect(alignedLayerOffset(layer, BOUNDS, 'top')).toEqual({ x: 7.5, y: 0 });
  });

  it('center and anchor still round both axes they place', () => {
    expect(centeredLayerOffset(layer, BOUNDS)).toEqual({ x: 40, y: 40 });
    expect(anchoredLayerOffset(layer, BOUNDS, 'top-center')).toEqual({ x: 40, y: 0 });
  });
});

describe('align, center, and anchor use visible bounds on rotated and perspective layers', () => {
  const TARGET = { x: 40, y: 20, w: 400, h: 300 };

  it('places a 45-degree rotated layer flush with target edges and stays idempotent', () => {
    const rotated = createRasterLayer({ name: 'Turned', width: 100, height: 60, offset: { x: 20, y: 30 }, rotation: Math.PI / 4 });
    const initial = layerDocumentBounds(rotated);

    const leftOffset = alignedLayerOffset(rotated, TARGET, 'left');
    expect(leftOffset.y).toBe(rotated.offset.y);
    const leftLayer = layerMovedToOffset(rotated, leftOffset);
    expect(layerDocumentBounds(leftLayer).x).toBeCloseTo(TARGET.x, 9);
    expect(alignedLayerOffset(leftLayer, TARGET, 'left')).toEqual(leftLayer.offset);

    const rightOffset = alignedLayerOffset(rotated, TARGET, 'right');
    expect(rightOffset.y).toBe(rotated.offset.y);
    const rightLayer = layerMovedToOffset(rotated, rightOffset);
    const rightBounds = layerDocumentBounds(rightLayer);
    expect(rightBounds.x + rightBounds.w).toBeCloseTo(TARGET.x + TARGET.w, 9);
    expect(alignedLayerOffset(rightLayer, TARGET, 'right')).toEqual(rightLayer.offset);

    const topOffset = alignedLayerOffset(rotated, TARGET, 'top');
    expect(topOffset.x).toBe(rotated.offset.x);
    const topLayer = layerMovedToOffset(rotated, topOffset);
    expect(layerDocumentBounds(topLayer).y).toBeCloseTo(TARGET.y, 9);

    const bottomOffset = alignedLayerOffset(rotated, TARGET, 'bottom');
    expect(bottomOffset.x).toBe(rotated.offset.x);
    const bottomLayer = layerMovedToOffset(rotated, bottomOffset);
    const bottomBounds = layerDocumentBounds(bottomLayer);
    expect(bottomBounds.y + bottomBounds.h).toBeCloseTo(TARGET.y + TARGET.h, 9);

    const centered = layerMovedToOffset(rotated, centeredLayerOffset(rotated, TARGET));
    const centeredBounds = layerDocumentBounds(centered);
    expect(centeredBounds.x + centeredBounds.w / 2).toBeCloseTo(TARGET.x + TARGET.w / 2, 9);
    expect(centeredBounds.y + centeredBounds.h / 2).toBeCloseTo(TARGET.y + TARGET.h / 2, 9);
    expect(centeredBounds.w).toBeCloseTo(initial.w, 9);
    expect(centeredBounds.h).toBeCloseTo(initial.h, 9);
    expect(centeredLayerOffset(centered, TARGET)).toEqual(centered.offset);

    const anchors: Array<[LayerAnchor, number, number]> = [
      ['top-left', TARGET.x, TARGET.y],
      ['top-right', TARGET.x + TARGET.w - initial.w, TARGET.y],
      ['bottom-left', TARGET.x, TARGET.y + TARGET.h - initial.h],
      ['bottom-right', TARGET.x + TARGET.w - initial.w, TARGET.y + TARGET.h - initial.h],
    ];
    for (const [anchor, expectedX, expectedY] of anchors) {
      const anchored = layerMovedToOffset(rotated, anchoredLayerOffset(rotated, TARGET, anchor));
      const anchoredBounds = layerDocumentBounds(anchored);
      expect(anchoredBounds.x).toBeCloseTo(expectedX, 9);
      expect(anchoredBounds.y).toBeCloseTo(expectedY, 9);
      expect(anchoredLayerOffset(anchored, TARGET, anchor)).toEqual(anchored.offset);
    }
  });

  it('places a perspective-quad layer by its visible corners even when raw offset matches target', () => {
    // Raw offset already equals TARGET's top-left, but the visible quad sits far inside.
    const base = createRasterLayer({ name: 'Quad', width: 100, height: 80, offset: { x: TARGET.x, y: TARGET.y } });
    const bent = {
      ...base,
      quad: {
        corners: [
          { x: 110, y: 80 },
          { x: 240, y: 65 },
          { x: 225, y: 175 },
          { x: 95, y: 160 },
        ] as NonNullable<typeof base.quad>['corners'],
      },
    };
    const initial = layerDocumentBounds(bent);

    const leftLayer = layerMovedToOffset(bent, alignedLayerOffset(bent, TARGET, 'left'));
    expect(layerDocumentBounds(leftLayer).x).toBeCloseTo(TARGET.x, 9);
    expect(leftLayer.offset.y).toBe(bent.offset.y);
    expect(alignedLayerOffset(leftLayer, TARGET, 'left')).toEqual(leftLayer.offset);

    const rightLayer = layerMovedToOffset(bent, alignedLayerOffset(bent, TARGET, 'right'));
    const rightBounds = layerDocumentBounds(rightLayer);
    expect(rightBounds.x + rightBounds.w).toBeCloseTo(TARGET.x + TARGET.w, 9);

    const topLayer = layerMovedToOffset(bent, alignedLayerOffset(bent, TARGET, 'top'));
    expect(layerDocumentBounds(topLayer).y).toBeCloseTo(TARGET.y, 9);
    expect(topLayer.offset.x).toBe(bent.offset.x);

    const bottomLayer = layerMovedToOffset(bent, alignedLayerOffset(bent, TARGET, 'bottom'));
    const bottomBounds = layerDocumentBounds(bottomLayer);
    expect(bottomBounds.y + bottomBounds.h).toBeCloseTo(TARGET.y + TARGET.h, 9);

    const centered = layerMovedToOffset(bent, centeredLayerOffset(bent, TARGET));
    const centeredBounds = layerDocumentBounds(centered);
    expect(centeredBounds.x + centeredBounds.w / 2).toBeCloseTo(TARGET.x + TARGET.w / 2, 9);
    expect(centeredBounds.y + centeredBounds.h / 2).toBeCloseTo(TARGET.y + TARGET.h / 2, 9);
    expect(centeredBounds.w).toBeCloseTo(initial.w, 9);
    expect(centeredBounds.h).toBeCloseTo(initial.h, 9);
    expect(centeredLayerOffset(centered, TARGET)).toEqual(centered.offset);

    const bottomRight = layerMovedToOffset(bent, anchoredLayerOffset(bent, TARGET, 'bottom-right'));
    const brBounds = layerDocumentBounds(bottomRight);
    expect(brBounds.x + brBounds.w).toBeCloseTo(TARGET.x + TARGET.w, 9);
    expect(brBounds.y + brBounds.h).toBeCloseTo(TARGET.y + TARGET.h, 9);
    expect(anchoredLayerOffset(bottomRight, TARGET, 'bottom-right')).toEqual(bottomRight.offset);
  });
});

describe('crop layer refuses rotated and perspective layers', () => {
  const CANVAS = { x: 0, y: 0, w: 200, h: 200 };

  it('refuses a rotated layer instead of keeping the wrong half', () => {
    const rotated = createRasterLayer({ name: 'Turned', width: 100, height: 100, offset: { x: -50, y: 0 }, rotation: Math.PI / 2 });
    expect(croppedLayerRect(rotated, CANVAS)).toBeNull();
    expect(croppedLayerRefusal(rotated, CANVAS, 'canvas')).toEqual({ reason: "Rotated layers can't be cropped; reset the rotation first", alreadySatisfied: false });
  });

  it('refuses a layer with a perspective quad', () => {
    const base = createRasterLayer({ name: 'Bent', width: 100, height: 100, offset: { x: -50, y: 0 } });
    const quad = { corners: [{ x: -50, y: 0 }, { x: 60, y: 10 }, { x: 50, y: 100 }, { x: -40, y: 90 }] } as NonNullable<typeof base.quad>;
    const bent = { ...base, quad };
    expect(croppedLayerRect(bent, CANVAS)).toBeNull();
    // A perspective layer can have no rotation at all, so its reason must not send the person to reset one.
    expect(croppedLayerRefusal(bent, CANVAS, 'canvas')).toEqual({ reason: "Layers with perspective can't be cropped; reset the layer transform first", alreadySatisfied: false });
  });

  it('crops a layer turned all the way round, and still refuses a half turn', () => {
    const turned = (rotation: number) => createRasterLayer({ name: 'Turned', width: 100, height: 100, offset: { x: -50, y: 0 }, rotation });
    expect(croppedLayerRefusal(turned(Math.PI * 2), CANVAS, 'canvas')).toBeNull();
    expect(croppedLayerRect(turned(Math.PI * 2), CANVAS)?.size).toEqual({ w: 50, h: 100 });
    expect(croppedLayerRefusal(turned(Math.PI), CANVAS, 'canvas')).not.toBeNull();
  });

  it('crops an axis-aligned layer exactly as before', () => {
    const flat = createRasterLayer({ name: 'Flat', width: 100, height: 100, offset: { x: -50, y: 0 }, rotation: 1e-12 });
    expect(croppedLayerRefusal(flat, CANVAS, 'canvas')).toBeNull();
    expect(croppedLayerRect(flat, CANVAS)).toEqual({
      offset: { x: 0, y: 0 },
      size: { w: 50, h: 100 },
      sourceSize: { w: 50, h: 100 },
      sourceRect: { x: 50, y: 0, w: 50, h: 100 },
    });
  });
});

describe('layerSetMoveEndRefusal', () => {
  it('allows moving when any normalized structural root has an unselected sibling in that direction', () => {
    const a = createRasterLayer({ id: 'a', name: 'A', width: 10, height: 10 });
    const b = createRasterLayer({ id: 'b', name: 'B', width: 10, height: 10 });
    const c = createRasterLayer({ id: 'c', name: 'C', width: 10, height: 10 });
    const layers = [a, b, c];

    // Packed at top -> cannot move up, can move down.
    expect(layerSetMoveEndRefusal(layers, [b, c], 1)).toEqual({ reason: LAYER_STACK_END_REASON.top, alreadySatisfied: true });
    expect(layerSetMoveEndRefusal(layers, [b, c], -1)).toBeNull();

    // Non-contiguous with top selected -> bottom sibling can still step up.
    expect(layerSetMoveEndRefusal(layers, [a, c], 1)).toBeNull();
    expect(layerSetMoveEndRefusal(layers, [a, c], -1)).toBeNull();

    // Packed at bottom -> cannot move down, can move up.
    expect(layerSetMoveEndRefusal(layers, [a, b], -1)).toEqual({ reason: LAYER_STACK_END_REASON.bottom, alreadySatisfied: true });
    expect(layerSetMoveEndRefusal(layers, [a, b], 1)).toBeNull();
  });

  it('normalizes descendants out when their ancestor group is also selected', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 10, height: 10 });
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 10, height: 10 });
    const childA = createRasterLayer({ id: 'child-a', name: 'Child A', parentId: group.id, width: 10, height: 10 });
    const childB = createRasterLayer({ id: 'child-b', name: 'Child B', parentId: group.id, width: 10, height: 10 });
    const layers = [base, group, childA, childB];

    // Group is at the top of root; childA is only a descendant so the selection cannot move up.
    expect(layerSetMoveEndRefusal(layers, [group, childA], 1)).toEqual({ reason: LAYER_STACK_END_REASON.top, alreadySatisfied: true });
    expect(layerSetMoveEndRefusal(layers, [group, childA], -1)).toBeNull();
  });
});

describe('fit and fill scale a rotated layer by the box the person sees', () => {
  const placed = (layer: ReturnType<typeof createRasterLayer>, rect: NonNullable<ReturnType<typeof fittedLayerRect>>) =>
    layerDocumentBounds({ ...layer, offset: rect.offset, size: rect.size });

  it('keeps a quarter-turned landscape layer full size inside a portrait canvas', () => {
    const layer = createRasterLayer({ name: 'Turned', width: 1000, height: 500, rotation: Math.PI / 2 });
    const rect = fittedLayerRect(layer, { x: 0, y: 0, w: 500, h: 1000 })!;
    expect(rect.size.w).toBeCloseTo(1000, 6);
    expect(rect.size.h).toBeCloseTo(500, 6);
    const bounds = placed(layer, rect);
    expect(bounds.x).toBeCloseTo(0, 6);
    expect(bounds.y).toBeCloseTo(0, 6);
    expect(bounds.w).toBeCloseTo(500, 6);
    expect(bounds.h).toBeCloseTo(1000, 6);
  });

  it('shrinks a 45-degree layer until its corners sit inside the target, centred', () => {
    const layer = createRasterLayer({ name: 'Tilted', width: 100, height: 100, rotation: Math.PI / 4 });
    const bounds = placed(layer, fittedLayerRect(layer, BOUNDS)!);
    expect(bounds.w).toBeLessThanOrEqual(100 + 1e-6);
    expect(bounds.h).toBeLessThanOrEqual(100 + 1e-6);
    expect(Math.max(bounds.w, bounds.h)).toBeCloseTo(100, 6);
    expect(bounds.x + bounds.w / 2).toBeCloseTo(50, 6);
    expect(bounds.y + bounds.h / 2).toBeCloseTo(50, 6);
  });

  it('fill makes the rotated visible box cover the target', () => {
    const layer = createRasterLayer({ name: 'Tilted', width: 200, height: 50, offset: { x: 30, y: 40 }, rotation: Math.PI / 6 });
    const target = { x: 10, y: 20, w: 300, h: 200 };
    const bounds = placed(layer, filledLayerRect(layer, target)!);
    expect(bounds.x).toBeLessThanOrEqual(target.x + 1e-6);
    expect(bounds.y).toBeLessThanOrEqual(target.y + 1e-6);
    expect(bounds.x + bounds.w).toBeGreaterThanOrEqual(target.x + target.w - 1e-6);
    expect(bounds.y + bounds.h).toBeGreaterThanOrEqual(target.y + target.h - 1e-6);
    expect(Math.min(bounds.w - target.w, bounds.h - target.h)).toBeCloseTo(0, 6);
  });

  it('leaves unrotated fit and fill rounded to whole pixels', () => {
    const layer = createRasterLayer({ name: 'Flat', width: 30, height: 20 });
    expect(fittedLayerRect(layer, BOUNDS)).toEqual({ offset: { x: 0, y: 17 }, size: { w: 100, h: 67 } });
    expect(filledLayerRect(layer, BOUNDS)).toEqual({ offset: { x: -25, y: 0 }, size: { w: 150, h: 100 } });
  });
});
