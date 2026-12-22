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
