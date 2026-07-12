import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import {
  documentToLayerPoint,
  documentSelectionToSource,
  documentToSourcePoint,
  layerContainsDocumentPoint,
  layerDocumentBounds,
  layerHasVisibleAncestry,
  layerRectToSourceRect,
  layerSelectionToDocument,
  layerToSourcePoint,
  layerToDocumentPoint,
  nearestLayerGroup,
  sourceSelectionToDocument,
  sourceToDocumentPoint,
  sourceToLayerPoint,
} from './layerTransform';

describe('layer coordinate transforms', () => {
  const layer = createRasterLayer({
    id: 'rotated',
    name: 'Rotated',
    width: 100,
    height: 40,
    offset: { x: 20, y: 30 },
    rotation: Math.PI / 2,
  });

  it('round-trips local points through a rotation around the layer center', () => {
    const documentPoint = layerToDocumentPoint(layer, { x: 0, y: 0 });

    expect(documentPoint.x).toBeCloseTo(90);
    expect(documentPoint.y).toBeCloseTo(0);
    const restoredOrigin = documentToLayerPoint(layer, documentPoint);
    expect(restoredOrigin.x).toBeCloseTo(0);
    expect(restoredOrigin.y).toBeCloseTo(0);

    const arbitrary = { x: 33.25, y: 14.75 };
    const restored = documentToLayerPoint(layer, layerToDocumentPoint(layer, arbitrary));
    expect(restored.x).toBeCloseTo(arbitrary.x);
    expect(restored.y).toBeCloseTo(arbitrary.y);
  });

  it('hit-tests the displayed rotated rectangle rather than its unrotated box', () => {
    expect(layerContainsDocumentPoint(layer, { x: 70, y: 50 })).toBe(true);
    expect(layerContainsDocumentPoint(layer, { x: 25, y: 35 })).toBe(false);
    expect(layerContainsDocumentPoint(layer, { x: 25, y: 35 }, 50)).toBe(true);
  });

  it('returns the displayed axis-aligned bounds', () => {
    const bounds = layerDocumentBounds(layer);
    expect(bounds.x).toBeCloseTo(50);
    expect(bounds.y).toBeCloseTo(0);
    expect(bounds.w).toBeCloseTo(40);
    expect(bounds.h).toBeCloseTo(100);
  });

  it('maps layer-local selection alpha through offset and rotation', () => {
    const local = createSelectionFromMask(2, 2, new Float32Array([
      1, 0,
      0, 0,
    ]));
    const transformed = layerSelectionToDocument(local, {
      offset: { x: 1, y: 1 },
      rotation: Math.PI / 2,
      size: { w: 2, h: 2 },
    }, { width: 5, height: 5 });

    expect(transformed.data[1 * 5 + 2]).toBeCloseTo(1);
    expect(transformed.data[1 * 5 + 1]).toBeCloseTo(0);
    expect(transformed.bounds).toEqual({ x: 2, y: 1, w: 1, h: 1 });
  });

  it('round-trips canonical source points without changing display-point APIs', () => {
    const scaled = createRasterLayer({
      name: 'Scaled source',
      width: 100,
      height: 40,
      sourceSize: { w: 200, h: 80 },
      offset: { x: 20, y: 30 },
      rotation: Math.PI / 2,
    });
    const sourcePoint = { x: 66.5, y: 29.5 };
    const displayPoint = sourceToLayerPoint(scaled, sourcePoint);

    expect(displayPoint).toEqual({ x: 33.25, y: 14.75 });
    expect(layerToSourcePoint(scaled, displayPoint)).toEqual(sourcePoint);
    const documentPoint = sourceToDocumentPoint(scaled, sourcePoint);
    const restored = documentToSourcePoint(scaled, documentPoint);
    expect(restored.x).toBeCloseTo(sourcePoint.x);
    expect(restored.y).toBeCloseTo(sourcePoint.y);
    expect(layerToDocumentPoint(scaled, displayPoint)).toEqual(documentPoint);
  });

  it('converts displayed crop geometry to the canonical source grid', () => {
    const scaled = createRasterLayer({
      name: 'Scaled source',
      width: 100,
      height: 40,
      sourceSize: { w: 200, h: 80 },
    });

    expect(layerRectToSourceRect(scaled, { x: 10, y: 5, w: 50, h: 20 })).toEqual({
      x: 20,
      y: 10,
      w: 100,
      h: 40,
    });
  });

  it('maps selections between document and source-pixel grids', () => {
    const scaled = createRasterLayer({
      name: 'Selection source',
      width: 2,
      height: 2,
      sourceSize: { w: 2, h: 2 },
      offset: { x: 1, y: 1 },
    });
    const local = createSelectionFromMask(2, 2, new Float32Array([
      1, 0,
      0, 0,
    ]));
    const documentSelection = sourceSelectionToDocument(local, scaled, { width: 5, height: 5 });

    expect(documentSelection.bounds).toEqual({ x: 1, y: 1, w: 1, h: 1 });
    const restored = documentSelectionToSource(documentSelection, scaled);
    expect(Array.from(restored.data)).toEqual([1, 0, 0, 0]);
  });
});

describe('layer ancestry helpers', () => {
  it('requires visible group ancestry and resolves the nearest group', () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 100, height: 100 });
    const nested = createGroupLayer({ id: 'nested', name: 'Nested', width: 100, height: 100, parentId: group.id });
    const layer = createRasterLayer({ id: 'layer', name: 'Layer', width: 20, height: 20, parentId: nested.id });
    const document = createDocument({ name: 'Doc', width: 100, height: 100, layers: [group, nested, layer] });

    expect(layerHasVisibleAncestry(document, layer)).toBe(true);
    expect(nearestLayerGroup(document, layer)?.id).toBe(nested.id);

    nested.visible = false;
    expect(layerHasVisibleAncestry(document, layer)).toBe(false);
  });
});
