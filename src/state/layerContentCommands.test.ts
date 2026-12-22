import { afterEach, describe, expect, it } from 'vitest';

import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { createDocument } from '@/model/Document';
import { activeLayerOf, createRasterLayer, type Layer } from '@/model/Layer';
import { createVectorFill, createVectorStroke, shapePathFromRect } from '@/model/VectorContent';

import { useEditorStore } from './editorStore';
import type { LayerResourceBridge } from './layerResourceBridge';

const shape: Layer = { ...createRasterLayer({ id: 'shape', name: 'Shape', width: 400, height: 300 }), vector: { shapes: [{
  id: 's', path: shapePathFromRect('rect', { x: 40, y: 50, w: 80, h: 60 }), fill: createVectorFill(), stroke: createVectorStroke(),
}] } };
const open = (layer: Layer) => useEditorStore.getState().setDocument(createDocument({ name: 'Doc', width: 400, height: 300, layers: [layer], activeLayerId: layer.id }));
const seen = () => {
  const box = layerContentBounds(activeLayerOf(useEditorStore.getState().document)!);
  return [box.x, box.y, box.w, box.h].map((value) => Math.round(value * 1e6) / 1e6);
};

afterEach(() => {
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(null);
});

describe('layer commands act on the visible shape', () => {
  it.each([
    ['position', () => useEditorStore.getState().setLayerPosition('shape', 'x', 10), [10, 50, 80, 60]],
    ['size', () => useEditorStore.getState().setLayerSize('shape', { w: 160, h: 30 }), [40, 50, 160, 30]],
    ['rotation', () => useEditorStore.getState().rotateLayerByDegrees('shape', 90), [50, 40, 60, 80]],
    ['flip', () => useEditorStore.getState().flipLayer('shape', 'horizontal'), [40, 50, 80, 60]],
    ['align', () => useEditorStore.getState().alignLayer('shape', 'right'), [320, 50, 80, 60]],
    ['fit', () => useEditorStore.getState().fitLayerToBounds('shape'), [0, 0, 400, 300]],
  ] as const)('%s', (_, run, expected) => {
    open(shape);
    run();
    expect(seen()).toEqual(expected);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(seen()).toEqual([40, 50, 80, 60]);
  });

  it.each([
    ['upright paint in its own pixels, leaving the frame where it is', {}, true],
    ['turned paint by its frame', { rotation: Math.PI / 6 }, false],
    ['masked paint by its frame, so the mask goes with it', { hasMask: true }, false],
    ['paint with free corners by its frame', { quad: { corners: [{ x: 10, y: 0 }, { x: 400, y: 0 }, { x: 390, y: 300 }, { x: 0, y: 290 }] } }, false],
  ] as const)('flips %s', (_, change, inside) => {
    const box = { x: 40, y: 50, w: 80, h: 60 };
    const paint = { ...createRasterLayer({ id: 'paint', name: 'Paint', width: 400, height: 300 }), ...change } as Layer;
    const calls: unknown[][] = [];
    // The frame's pixels mirror whole unless a part is named, so the paint lands on the other side of the source.
    let pixels = box;
    useEditorStore.getState().setResourceBridge({
      readLayerPixelBounds: () => pixels,
      flipLayer: (...args: unknown[]) => { calls.push(args); if (!args[3]) pixels = { ...pixels, x: 400 - pixels.x - pixels.w }; },
    } as unknown as LayerResourceBridge);
    open(paint);
    const before = seen();
    useEditorStore.getState().flipLayer('paint', 'horizontal');
    expect(calls).toEqual([inside ? ['paint', true, false, box] : ['paint', true, false]]);
    const after = seen();
    // Free corners mirror with the drawing; everything else keeps its exact bounds.
    before.forEach((value, index) => expect(after[index]).toBeCloseTo(value, 4));
    if (inside) expect(activeLayerOf(useEditorStore.getState().document)!.offset).toEqual({ x: 0, y: 0 });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(calls[1]).toEqual(calls[0]);
    expect(seen()).toEqual(before);
  });

  it('selects the bounds of the shape, not the canvas', () => {
    open(shape);
    useEditorStore.getState().layerBoundsToSelection('shape');
    expect(useEditorStore.getState().document!.selection!.bounds).toEqual({ x: 40, y: 50, w: 80, h: 60 });
  });

  it('measures a painted layer through the live canvas only', () => {
    open(createRasterLayer({ id: 'paint', name: 'Paint', width: 400, height: 300 }));
    expect(seen()).toEqual([0, 0, 400, 300]);
    useEditorStore.getState().setResourceBridge({ readLayerPixelBounds: () => ({ x: 7, y: 8, w: 9, h: 10 }) } as unknown as LayerResourceBridge);
    expect(seen()).toEqual([7, 8, 9, 10]);
    useEditorStore.getState().setResourceBridge(null);
    expect(seen()).toEqual([0, 0, 400, 300]);
  });
});
