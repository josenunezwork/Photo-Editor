import { beforeEach, expect, it } from 'vitest';

import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { layerContentPosition, layerContentSize } from '@/lib/layer/layerContentGeometry';
import { mapBetweenFrames, mappedLayer } from '@/lib/layer/layerSetTransform';
import { createDocument } from '@/model/Document';
import { createRasterLayer, createTextContent, layerSourceSize, type Layer } from '@/model/Layer';
import { createVectorFill, createVectorStroke, shapePathFromRect, type VectorShape } from '@/model/VectorContent';

import { useEditorStore } from './editorStore';
import { placeLayer, shapeAtScale, sizeLayer } from './sharpLayerScale';

// A 40 x 30 shape at 60, 50 in a layer as large as the 200 x 200 photo.
const shape = (more: Partial<Layer> = {}): Layer => ({
  ...createRasterLayer({ id: 'shape', name: 'shape', width: 200, height: 200 }),
  vector: { shapes: [{
    id: 's', path: shapePathFromRect('ellipse', { x: 60, y: 50, w: 40, h: 30 }), fill: createVectorFill(),
    stroke: { ...createVectorStroke(), width: 4, dash: { pattern: [6, 2], offset: 1 } },
  }] },
  ...more,
});
/** The same with one of its points moved, so that it is no ellipse any more. */
const bent = (): Layer => {
  const layer = shape(), [subpath] = layer.vector!.shapes[0]!.path.subpaths;
  const [first, ...rest] = subpath!.anchors;
  return { ...layer, vector: { shapes: [{ ...layer.vector!.shapes[0]!, path: { subpaths: [{ ...subpath!, anchors: [{ ...first!, x: first!.x + 3 }, ...rest] }] } }] } };
};
const scaledFrom = (layer: Layer, scale: number) => mappedLayer(layer, { a: scale, b: 0, c: 0, d: scale, e: 60 - 60 * scale, f: 50 - 50 * scale })!;
const live = () => useEditorStore.getState().document!.layers[0]!;
const open = (layer: Layer) => useEditorStore.getState().setDocument(createDocument({ id: 'd', name: 'd', width: 200, height: 200, layers: [layer], activeLayerId: 'shape' }));

beforeEach(() => { useEditorStore.setState({ resourceBridge: null }); });

it('scales the path, its curves, its stroke and its dashes together', () => {
  const next = shapeAtScale(bent(), scaledFrom(bent(), 2))!.shapes[0]!;
  const was = bent().vector!.shapes[0]!;
  expect([next.stroke.width, next.stroke.dash]).toEqual([8, { pattern: [12, 4], offset: 2 }]);
  next.path.subpaths[0]!.anchors.forEach((anchor, index) => {
    const from = was.path.subpaths[0]!.anchors[index]!;
    expect(anchor.x).toBeCloseTo(60 + 2 * (from.x - 60));
    expect(anchor.hOut!.y).toBeCloseTo(50 + 2 * (from.hOut!.y - 50));
  });
});

it('leaves a shape to be stretched when it would be cut off or has a mask, and gives one pulled one way a line as wide all round', () => {
  expect(shapeAtScale(shape(), scaledFrom(shape(), 6))).toBeNull();
  expect(shapeAtScale(shape({ hasMask: true }), scaledFrom(shape({ hasMask: true }), 2))).toBeNull();
  const wide = mapBetweenFrames(
    [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], [{ x: -40, y: 0 }, { x: -20, y: 0 }, { x: -20, y: 10 }, { x: -40, y: 10 }],
  )!;
  const widened = (layer: Layer, outlined: boolean) => {
    layer.vector!.shapes[0]!.stroke.enabled = outlined;
    return shapeAtScale(layer, mappedLayer(layer, wide)!)?.shapes[0];
  };
  const reachOf = ({ path }: VectorShape) => {
    const xs = path.subpaths[0]!.anchors.map(({ x }) => x);
    return [Math.min(...xs), Math.max(...xs)];
  };
  // A drawing takes its line along by the middle of the two ways, and the line still ends where the wider box does.
  const drawing = widened(bent(), true)!, [left, right] = reachOf(drawing);
  expect(drawing.stroke.width).toBeCloseTo(4 * Math.SQRT2);
  expect([left! - drawing.stroke.width / 2, right! + drawing.stroke.width / 2]).toEqual([expect.closeTo(76, 1), expect.closeTo(170, 1)]);
  // Without an outline to distort, the wider shape is drawn again rather than stretched.
  expect(reachOf(widened(bent(), false)!)).toEqual([80, 166]);
  // An ellipse is a frame: its line keeps its 4 pixels and ends where the wider box does.
  const frame = widened(shape(), true)!;
  expect([frame.stroke.width, ...reachOf(frame)]).toEqual([4, 78, 162]);
  // So is a star, and a level line made longer is no thicker.
  for (const [kind, box] of [['star', { x: 60, y: 50, w: 40, h: 30 }], ['line', { x: 60, y: 65, w: 40, h: 0 }]] as const) {
    const layer = shape(), path = shapePathFromRect(kind, box, 5);
    layer.vector!.shapes[0]!.path = path;
    const before = reachOf(layer.vector!.shapes[0]!), next = widened(layer, true)!;
    expect(next.stroke.width).toBe(4);
    expect(reachOf(next)).toEqual([expect.closeTo(-40 + 2 * (before[0]! - 2) + 2, 5), expect.closeTo(-40 + 2 * (before[1]! + 2) - 2, 5)]);
  }
});

it('draws a shape again when its size is typed, in one Undo step', () => {
  open(shape());
  const before = useEditorStore.getState().document;
  const box = layerContentBounds(live());
  sizeLayer('shape', { w: box.w * 1.5, h: box.h * 1.5 });
  expect(live().size).toEqual({ w: 200, h: 200 });
  expect(layerContentBounds(live()).w).toBeCloseTo(box.w * 1.5, 3);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  useEditorStore.getState().undo();
  expect(useEditorStore.getState().document).toEqual(before);
});

it('leaves a locked layer alone', () => {
  open(shape({ locked: true }));
  const before = useEditorStore.getState().document;
  sizeLayer('shape', { w: 80, h: 60 });
  expect(useEditorStore.getState().document).toBe(before);
});

it('keeps a tight sourceSize when placing and resizing a vector layer across a 24 MP photo', () => {
  const badge: Layer = {
    ...createRasterLayer({ id: 'badge', name: 'Badge', width: 384, height: 256 }),
    offset: { x: 5504, y: 3584 },
    vector: { shapes: [{
      id: 'q', path: shapePathFromRect('rect', { x: 92, y: 28, w: 200, h: 200 }),
      fill: createVectorFill(), stroke: { ...createVectorStroke(), enabled: false, width: 0 },
    }] },
  };
  useEditorStore.getState().setDocument(createDocument({
    id: 'big', name: 'big', width: 6000, height: 4000, layers: [badge], activeLayerId: 'badge',
  }));
  const before = useEditorStore.getState().document!;
  placeLayer('badge', { x: 100, y: 100 }, { w: 280, h: 280 });
  const after = live();
  expect(layerContentPosition(after)).toEqual({ x: 100, y: 100 });
  expect(layerContentSize(after).w).toBeCloseTo(280, 1);
  expect(layerContentSize(after).h).toBeCloseTo(280, 1);
  expect(layerSourceSize(after).w).toBeLessThanOrEqual(512);
  expect(layerSourceSize(after).h).toBeLessThanOrEqual(512);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  expect(useEditorStore.getState().history.undoStack[0]!.label).toBe('Place layer');
  useEditorStore.getState().undo();
  expect(useEditorStore.getState().document).toEqual(before);
});

it('records Place layer on rotated text layers and skips a repeat call with the same values', () => {
  const words: Layer = {
    ...createRasterLayer({ id: 'words', name: 'Words', width: 600, height: 120 }),
    text: { ...createTextContent(600, 120), content: 'ALPINE LAKE', fontSize: 90 },
    rotation: -12 * Math.PI / 180,
  };
  useEditorStore.getState().setDocument(createDocument({
    id: 'txt', name: 'txt', width: 1200, height: 800, layers: [words], activeLayerId: 'words',
  }));
  placeLayer('words', { x: 200, y: 150 }, { w: 400, h: 80 });
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  expect(useEditorStore.getState().history.undoStack[0]!.label).toBe('Place layer');
  const afterFirst = useEditorStore.getState().document!;
  placeLayer('words', { x: 200, y: 150 }, { w: 400, h: 80 });
  expect(useEditorStore.getState().document).toBe(afterFirst);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
});
