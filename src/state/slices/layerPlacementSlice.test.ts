import { layerTransformSize } from '@/lib/layer/layerQuad';
import { layerDocumentBounds } from '@/lib/layer/layerTransform';
import { describe, expect, it, vi } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';

import { createLayerPlacementSlice } from './layerPlacementSlice';

function placementDocument(): Document {
  const layer = createRasterLayer({ id: 'active', name: 'Raster', width: 40, height: 30 });

  return createDocument({ name: 'Placement', width: 100, height: 80, layers: [layer], activeLayerId: 'active' });
}

describe('layerPlacementSlice', () => {
  it('commits nothing at all for an unusable offset or rotation, before any document is read', () => {
    // These guards sit ahead of the commit, not inside the document map, so a rejected value costs
    // no history entry and no revision bump. NaN arrives here from a cleared numeric field.
    const commitDocumentChange = vi.fn();
    const document = placementDocument();
    const slice = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange });

    slice.setLayerOffset('active', { x: Number.NaN, y: 4 });
    slice.setLayerOffset('active', { x: 4, y: Number.POSITIVE_INFINITY });
    slice.rotateLayerByDegrees('active', Number.NaN);
    slice.rotateLayerByDegrees('active', 1e-9);
    slice.setLayerRotation('active', Number.NaN);

    expect(commitDocumentChange).not.toHaveBeenCalled();
  });

  it('rounds a fractional offset once, on the way in, rather than per document map', () => {
    let document = placementDocument();
    const commitDocumentChange = (label: string, buildNext: (current: Document) => Document) => {
      document = buildNext(document);
      expect(label).toBe('Move layer');
    };
    const slice = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange });

    slice.setLayerOffset('active', { x: 12.6, y: -3.2 });

    expect(document.layers[0]?.offset).toEqual({ x: 13, y: -3 });
  });

  it('reads the document through the get port before fitting, and stays silent without one', () => {
    // Fitting resolves geometry before committing so an already-fitted layer costs no history.
    const commitDocumentChange = vi.fn();
    const empty = createLayerPlacementSlice({ get: () => ({ document: null }), commitDocumentChange });

    empty.fitLayerToBounds('active');
    empty.fillLayerToBounds('active');

    expect(commitDocumentChange).not.toHaveBeenCalled();

    const document = placementDocument();
    const present = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange });

    present.fitLayerToBounds('active');

    expect(commitDocumentChange).toHaveBeenCalledWith('Fit layer to canvas', expect.any(Function));
  });
});

it('rotates a perspective quad about its centre and skips repeated numeric edits', () => {
  let document = placementDocument();
  document.layers[0]!.quad = { corners: [{ x: 5, y: 2 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }] };
  const before = document;
  const entries: Document[] = [];
  const slice = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange: (_label, map) => {
    const next = map(document);
    if (next !== document) entries.push(document);
    document = next;
  } });
  slice.setLayerRotation('active', Math.PI / 6);
  const rotated = document;
  expect(rotated.layers[0]!.quad).not.toEqual(before.layers[0]!.quad);
  const center = (doc: Document) => doc.layers[0]!.quad!.corners.reduce((sum, p) => ({ x: sum.x + p.x / 4, y: sum.y + p.y / 4 }), { x: 0, y: 0 });
  expect(center(rotated).x).toBeCloseTo(center(before).x);
  expect(center(rotated).y).toBeCloseTo(center(before).y);
  slice.setLayerRotation('active', Math.PI / 6);
  slice.setLayerCorner('active', 0, rotated.layers[0]!.quad!.corners[0]);
  slice.setLayerOffset('active', rotated.layers[0]!.offset);
  expect(document).toBe(rotated);
  expect(entries).toEqual([before]);
  slice.rotateLayerByDegrees('active', 90);
  expect(document.layers[0]!.quad).not.toEqual(rotated.layers[0]!.quad);
});

it('resizes perspective geometry, rejects invalid corners, and makes repeated sizes a no-op', () => {
  let document = placementDocument();
  const slice = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange: (_label, map) => { document = map(document); } });
  slice.setLayerCorner('active', 0, { x: 5, y: 2 });
  const warped = document;
  const old = layerTransformSize(document.layers[0]!);
  slice.setLayerSize('active', { w: old.w * 2, h: old.h * 2 });
  expect(layerTransformSize(document.layers[0]!).w).toBeCloseTo(old.w * 2);
  expect(document.layers[0]!.quad).not.toEqual(warped.layers[0]!.quad);
  const sized = document;
  slice.setLayerSize('active', layerTransformSize(document.layers[0]!));
  slice.setLayerCorner('active', 0, document.layers[0]!.quad!.corners[1]);
  expect(document).toBe(sized);
  slice.fitLayerToBounds('active');
  expect(document.layers[0]!.quad).not.toEqual(sized.layers[0]!.quad);
  const fitted = document;
  const corners = document.layers[0]!.quad!.corners;
  expect(Math.min(...corners.map((p) => p.x))).toBeCloseTo(0);
  expect(Math.max(...corners.map((p) => p.x))).toBeCloseTo(100);
  slice.fitLayerToBounds('active');
  expect(document).toBe(fitted);
  slice.fillLayerToBounds('active');
  expect(Math.min(...document.layers[0]!.quad!.corners.map((p) => p.y))).toBeCloseTo(0);
  expect(Math.max(...document.layers[0]!.quad!.corners.map((p) => p.y))).toBeCloseTo(80);
});

it('never calls the commit port for unchanged, rejected, locked or unsupported numeric geometry', () => {
  const document = placementDocument();
  const commitDocumentChange = vi.fn();
  const slice = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange });
  slice.setLayerSize('active', { w: 40, h: 30 });
  slice.setLayerRotation('active', 0);
  slice.setLayerOffset('active', { x: 0, y: 0 });
  slice.setLayerPosition('active', 'x', 0);
  slice.setLayerPosition('active', 'y', Number.NaN);
  slice.setLayerCorner('active', 0, { x: 0, y: 0 });
  slice.setLayerCorner('active', 0, { x: 40, y: 0 });
  slice.setLayerSize('active', { w: 0, h: 30 });
  slice.setLayerSize('missing', { w: 80, h: 60 });
  document.layers[0]!.locked = true;
  slice.setLayerPosition('active', 'x', 10);
  slice.setLayerSize('active', { w: 80, h: 60 });
  slice.setLayerRotation('active', 1);
  document.layers[0]!.locked = false;
  document.layers[0]!.type = 'group';
  slice.setLayerSize('active', { w: 80, h: 60 });
  expect(commitDocumentChange).not.toHaveBeenCalled();
});

it.each(['w', 'h'] as const)('changes exact %s independently and scales both axes in one command', (axis) => {
  let document = placementDocument();
  const before = document;
  const entries: Document[] = [];
  const slice = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange: (_label, map) => {
    entries.push(document);
    document = map(document);
  } });
  slice.setLayerSize('active', { ...document.layers[0]!.size, [axis]: 60.12345 });
  expect(document.layers[0]!.size[axis]).toBe(60.12345);
  expect(document.layers[0]!.size[axis === 'w' ? 'h' : 'w']).toBe(axis === 'w' ? 30 : 40);
  expect(entries).toEqual([before]);
  const size = document.layers[0]!.size;
  slice.setLayerSize('active', { w: size.w * 1.125, h: size.h * 1.125 });
  expect(document.layers[0]!.size).toEqual({ w: size.w * 1.125, h: size.h * 1.125 });
  expect(entries).toHaveLength(2);
});

it.each([0, 1, 2, 3])('edits both coordinates of corner %i with one command per edit', (index) => {
  let document = placementDocument();
  const commitDocumentChange = vi.fn((_label: string, map: (doc: Document) => Document) => { document = map(document); });
  const slice = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange });
  const corners = [{ x: 2.12345, y: 3.12345 }, { x: 43.23456, y: 2.23456 }, { x: 42.34567, y: 33.34567 }, { x: 1.45678, y: 32.45678 }];
  slice.setLayerCorner('active', index, corners[index]!);
  expect(document.layers[0]!.quad?.corners[index]).toEqual(corners[index]);
  slice.setLayerCorner('active', index, corners[index]!);
  expect(commitDocumentChange).toHaveBeenCalledTimes(1);
});

it('aligns, centers, and anchors rotated and quad layers inside a group in one History step, stays idempotent, and leaves groups alone', () => {
  const group = createGroupLayer({ id: 'grp', name: 'Group', width: 200, height: 150 });
  const rotated = createRasterLayer({ id: 'rot', name: 'Rotated', parentId: group.id, width: 60, height: 40, offset: { x: 10, y: 15 }, rotation: Math.PI / 4 });
  const quad = {
    ...createRasterLayer({ id: 'quad', name: 'Quad', parentId: group.id, width: 50, height: 30, offset: { x: 0, y: 0 } }),
    quad: { corners: [{ x: 40, y: 30 }, { x: 100, y: 25 }, { x: 95, y: 80 }, { x: 35, y: 75 }] as const },
  };
  let document: Document = createDocument({ name: 'Grouped align', width: 200, height: 150, layers: [group, rotated, quad], activeLayerId: rotated.id });
  const history: Document[] = [];
  const slice = createLayerPlacementSlice({
    get: () => ({ document }),
    commitDocumentChange: (_label, map) => {
      const next = map(document);
      if (next !== document) {
        history.push(document);
        document = next;
      }
    },
  });

  // Group layer itself is never moved.
  slice.alignLayer(group.id, 'right');
  slice.centerLayer(group.id);
  slice.snapLayerToAnchor(group.id, 'bottom-right');
  expect(history).toHaveLength(0);

  // Rotated child aligns flush to right edge in one step, repeat is a no-op, undo restores exact prior document.
  const beforeRotated = document;
  slice.alignLayer(rotated.id, 'right');
  const alignedRotated = document.layers.find((layer) => layer.id === rotated.id)!;
  const alignedBounds = layerDocumentBounds(alignedRotated);
  expect(alignedBounds.x + alignedBounds.w).toBeCloseTo(200, 9);
  expect(alignedRotated.offset.y).toBe(15);
  expect(history).toHaveLength(1);
  slice.alignLayer(rotated.id, 'right');
  expect(history).toHaveLength(1);
  document = history.pop()!;
  expect(document).toBe(beforeRotated);

  // Quad child whose raw offset is already (0, 0) still aligns flush to left edge and anchors in one step each.
  const beforeQuad = document;
  slice.alignLayer(quad.id, 'left');
  const alignedQuad = document.layers.find((layer) => layer.id === quad.id)!;
  expect(layerDocumentBounds(alignedQuad).x).toBeCloseTo(0, 9);
  expect(history).toHaveLength(1);
  slice.alignLayer(quad.id, 'left');
  expect(history).toHaveLength(1);
  document = history.pop()!;
  expect(document).toBe(beforeQuad);

  slice.centerLayer(quad.id);
  const centeredQuad = layerDocumentBounds(document.layers.find((layer) => layer.id === quad.id)!);
  expect(centeredQuad.x + centeredQuad.w / 2).toBeCloseTo(100, 9);
  expect(centeredQuad.y + centeredQuad.h / 2).toBeCloseTo(75, 9);
  expect(history).toHaveLength(1);
  slice.centerLayer(quad.id);
  expect(history).toHaveLength(1);
  document = history.pop()!;
  expect(document).toBe(beforeQuad);

  slice.snapLayerToAnchor(quad.id, 'bottom-right');
  const anchoredQuad = layerDocumentBounds(document.layers.find((layer) => layer.id === quad.id)!);
  expect(anchoredQuad.x + anchoredQuad.w).toBeCloseTo(200, 9);
  expect(anchoredQuad.y + anchoredQuad.h).toBeCloseTo(150, 9);
  expect(history).toHaveLength(1);
  slice.snapLayerToAnchor(quad.id, 'bottom-right');
  expect(history).toHaveLength(1);
  document = history.pop()!;
  expect(document).toBe(beforeQuad);
});

it('fits and fills a rotated layer by its visible box once, with no second history entry', () => {
  for (const fill of [false, true]) {
    let document = placementDocument();
    document.layers[0]!.rotation = Math.PI / 4;
    const labels: string[] = [];
    const slice = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange: (label, map) => {
      const next = map(document);
      if (next !== document) labels.push(label);
      document = next;
    } });
    const run = () => (fill ? slice.fillLayerToBounds('active') : slice.fitLayerToBounds('active'));
    run();
    const bounds = layerDocumentBounds(document.layers[0]!);
    const ratio = fill ? Math.max(bounds.w / 100, bounds.h / 80) : Math.min(bounds.w / 100, bounds.h / 80);
    expect(fill ? Math.min(bounds.w / 100, bounds.h / 80) : Math.max(bounds.w / 100, bounds.h / 80)).toBeCloseTo(1, 6);
    expect(fill ? ratio >= 1 - 1e-6 : ratio <= 1 + 1e-6).toBe(true);
    expect(bounds.x + bounds.w / 2).toBeCloseTo(50, 6);
    expect(bounds.y + bounds.h / 2).toBeCloseTo(40, 6);
    expect(document.layers[0]!.rotation).toBe(Math.PI / 4);
    run();
    expect(labels).toHaveLength(1);
  }
});

describe('layerPlacementSlice and locked groups', () => {
  it('leaves a layer inside a locked group where it is, as it leaves a locked layer', () => {
    const group = createGroupLayer({ id: 'g', name: 'Group', width: 100, height: 80, locked: true });
    const child = createRasterLayer({ id: 'active', name: 'Raster', width: 40, height: 30, parentId: 'g', offset: { x: 5, y: 7 } });
    const start = createDocument({ name: 'Placement', width: 100, height: 80, layers: [group, child], activeLayerId: 'active' });
    let document = start;
    const commitDocumentChange = (_label: string, buildNext: (current: Document) => Document) => {
      document = buildNext(document);
    };
    const slice = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange });

    slice.setLayerOffset('active', { x: 20, y: 20 });
    slice.alignLayer('active', 'left');
    slice.centerLayer('active');
    slice.fitLayerToBounds('active');
    slice.fillLayerToBounds('active');
    slice.rotateLayerByDegrees('active', 90);
    slice.resetLayerTransform('active');
    slice.setLayerSize('active', { w: 10, h: 10 });
    slice.setLayerRotation('active', 0.5);

    expect(document).toBe(start);
  });
});
