import { describe, expect, it } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { shapePathFromRect } from '@/model/VectorContent';
import { createSelectionFromMask } from '@/model/Selection';

import { arrangeLayers, arrangeRefusal, arrangeUnits, type LayerArrangeKind, type LayerArrangeReference } from './layerArrange';

const raster = (id: string, x: number, y: number, w = 20, h = 20, extra: Partial<Layer> = {}): Layer => ({
  ...createRasterLayer({ id, name: id, width: w, height: h, offset: { x, y } }), ...extra,
});
const documentOf = (...layers: Layer[]): Document => createDocument({ name: 'arrange', width: 200, height: 100, layers });
const offsets = (document: Document) => Object.fromEntries(document.layers.map((layer) => [layer.id, [layer.offset.x, layer.offset.y]]));
const refusal = (document: Document, ids: string[], kind: LayerArrangeKind, reference: LayerArrangeReference) => (
  arrangeRefusal(document, ids, arrangeUnits(document, ids), kind, reference)
);

describe('arrangeLayers', () => {
  it('puts a logo dead centre on the canvas in two presses, and a third changes nothing', () => {
    const start = documentOf(raster('photo', 0, 0, 200, 100), raster('logo', 13, 7, 40, 20));
    const across = arrangeLayers(start, ['logo'], 'horizontal-center', 'canvas');
    const centred = arrangeLayers(across, ['logo'], 'vertical-center', 'canvas');

    expect(offsets(centred)).toEqual({ photo: [0, 0], logo: [80, 40] });
    expect(arrangeLayers(centred, ['logo'], 'vertical-center', 'canvas')).toBe(centred);
  });

  it('lines three layers up with each other by the box around them all', () => {
    const start = documentOf(raster('a', 10, 5), raster('b', 60, 30, 20, 40), raster('c', 120, 50));

    expect(offsets(arrangeLayers(start, ['a', 'b', 'c'], 'top', 'layers'))).toEqual({ a: [10, 5], b: [60, 5], c: [120, 5] });
    expect(offsets(arrangeLayers(start, ['a', 'b', 'c'], 'right', 'layers'))).toEqual({ a: [120, 5], b: [120, 30], c: [120, 50] });
  });

  it('leaves equal gaps between layers of different sizes and keeps the outer two still', () => {
    const start = documentOf(raster('a', 0, 0, 20), raster('c', 160, 0, 40), raster('b', 30, 0, 60));

    // 200 wide, 120 of layers: two gaps of 40.
    expect(offsets(arrangeLayers(start, ['a', 'b', 'c'], 'distribute-horizontal', 'layers'))).toEqual({ a: [0, 0], b: [60, 0], c: [160, 0] });
  });

  it('spreads layers across the canvas and aligns them to a selection', () => {
    const mask = new Float32Array(200 * 100);
    for (let y = 10; y < 50; y += 1) mask.fill(1, y * 200 + 100, y * 200 + 160);
    const start = { ...documentOf(raster('a', 40, 0), raster('b', 70, 0)), selection: createSelectionFromMask(200, 100, mask) };

    expect(offsets(arrangeLayers(start, ['a', 'b'], 'distribute-horizontal', 'canvas'))).toEqual({ a: [0, 0], b: [180, 0] });
    expect(offsets(arrangeLayers(start, ['a'], 'right', 'selection')).a).toEqual([140, 0]);
  });

  it('moves a group as one piece and counts a layer inside it once', () => {
    const start = documentOf(
      createGroupLayer({ id: 'group', name: 'Group', width: 200, height: 100 }),
      raster('a', 10, 10, 20, 20, { parentId: 'group' }), raster('b', 50, 30, 20, 20, { parentId: 'group' }),
    );
    const next = arrangeLayers(start, ['group', 'a'], 'left', 'canvas');

    expect(offsets(next)).toEqual({ group: [0, 0], a: [0, 10], b: [40, 30] });
  });

  it('aligns a shape by the shape, not by its document-sized layer', () => {
    const shape = raster('shape', 0, 0, 200, 100, { vector: { shapes: [{
      id: 's', path: shapePathFromRect('rect', { x: 10, y: 20, w: 40, h: 20 }, 4),
      fill: { color: '#000000', alpha: 1, enabled: true }, stroke: { color: '#000000', alpha: 1, width: 0, enabled: false },
    }] } });

    expect(offsets(arrangeLayers(documentOf(shape), ['shape'], 'horizontal-center', 'canvas')).shape).toEqual([70, 0]);
  });

  it('refuses the whole press, with the reason, when a layer is locked or too few are selected', () => {
    const locked = documentOf(raster('a', 10, 5), raster('b', 60, 30, 20, 20, { locked: true }));

    expect(refusal(locked, ['a', 'b'], 'left', 'canvas')).toBe('locked');
    expect(arrangeLayers(locked, ['a', 'b'], 'left', 'canvas')).toBe(locked);
    const free = documentOf(raster('a', 10, 5), raster('b', 60, 30), createAdjustmentLayer({ id: 'adjust', name: 'Adjust', width: 200, height: 100, effects: [] }));
    expect(refusal(free, ['a'], 'left', 'layers')).toBe('needs-two');
    expect(refusal(free, ['a', 'b'], 'distribute-vertical', 'layers')).toBe('needs-three');
    expect(refusal(free, ['a'], 'left', 'selection')).toBe('no-selection');
    expect(refusal(free, ['adjust'], 'left', 'canvas')).toBe('no-layer');
  });
});
