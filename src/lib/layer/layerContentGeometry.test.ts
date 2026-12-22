import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer, createTextContent, type Layer } from '@/model/Layer';
import { createVectorFill, createVectorStroke, shapePathFromRect, type VectorPath, type VectorStroke } from '@/model/VectorContent';
import { documentGuideSnapTargets, moveSnapLines, moveTargetVisibleBounds } from '@/ui/canvas/hooks/gestureGeometry';

import { arrangeLayers } from './layerArrange';
import { layerContentBounds, layerContentCorners, setLayerPixelBoundsReader } from './layerContentBounds';
import {
  layerContentFittedTo, layerContentFrame, layerContentMovedTo, layerContentPosition, layerContentRotatedTo,
  layerContentSize, layerContentSizedTo, layerWithContentCorners, layerWithContentFrame,
} from './layerContentGeometry';
import { layerMovedToPosition, layerRotatedTo, layerSizedTo, layerTransformPosition } from './layerQuad';
import { layerDocumentBounds, layerDocumentCorners } from './layerTransform';

const ink = vi.hoisted(() => ({ box: null as null | { left: number; top: number; right: number; bottom: number } }));
vi.mock('@/lib/text/text', async (load) => ({ ...await load<object>(), measureTextInkBounds: () => ink.box }));

afterEach(() => { ink.box = null; setLayerPixelBoundsReader(null); });

const W = 1600, H = 1000;
const blank = (id: string): Layer => createRasterLayer({ id, name: id, width: W, height: H });
const drawn = (id: string, path: VectorPath, stroke: Partial<VectorStroke> | null = null, fill = true): Layer => ({
  ...blank(id),
  vector: { shapes: [{ id, path, fill: createVectorFill({ enabled: fill }), stroke: createVectorStroke({ enabled: stroke !== null, ...stroke }) }] },
});
const rect = (id: string, x: number, y: number, w: number, h: number, stroke: Partial<VectorStroke> | null = null) =>
  drawn(id, shapePathFromRect('rect', { x, y, w, h }), stroke);
const close = (box: { x: number; y: number; w: number; h: number }, x: number, y: number, w: number, h: number, digits = 6) => {
  expect(box.x).toBeCloseTo(x, digits); expect(box.y).toBeCloseTo(y, digits);
  expect(box.w).toBeCloseTo(w, digits); expect(box.h).toBeCloseTo(h, digits);
};

describe('layer content bounds', () => {
  it('measures a shape by its geometry, and by how far each stroke placement paints', () => {
    const at = (stroke: Partial<VectorStroke> | null) => layerContentBounds(rect('a', 100, 200, 300, 150, stroke));
    expect(at(null)).toEqual({ x: 100, y: 200, w: 300, h: 150 });
    expect(at({ width: 10 })).toEqual({ x: 95, y: 195, w: 310, h: 160 });
    expect(at({ width: 10, align: 'outside' })).toEqual({ x: 90, y: 190, w: 320, h: 170 });
    expect(at({ width: 10, align: 'inside' })).toEqual({ x: 100, y: 200, w: 300, h: 150 });
    expect(at({ width: 10, alpha: 0 })).toEqual({ x: 100, y: 200, w: 300, h: 150 });
  });

  it('follows caps, miters and an open path that cannot be stroked inside', () => {
    const line = (stroke: Partial<VectorStroke>) => layerContentBounds(drawn('l', shapePathFromRect('line', { x: 100, y: 100, w: 200, h: 0 }), stroke));
    expect(line({ width: 20, cap: 'butt' })).toEqual({ x: 100, y: 90, w: 200, h: 20 });
    expect(line({ width: 20, cap: 'square' })).toEqual({ x: 90, y: 90, w: 220, h: 20 });
    expect(line({ width: 20, cap: 'butt', align: 'inside' })).toEqual({ x: 100, y: 90, w: 200, h: 20 });
    const corner: VectorPath = { subpaths: [{ closed: false, anchors: [{ x: 100, y: 200 }, { x: 200, y: 100 }, { x: 300, y: 200 }] }] };
    const top = (join: VectorStroke['join']) => layerContentBounds(drawn('v', corner, { width: 20, join, cap: 'butt' }, false)).y;
    // A right-angle miter reaches 10 * sqrt(2) past the point, a round join 10, a bevel 10 / sqrt(2).
    expect([top('miter'), top('round'), top('bevel')]).toEqual([85, 90, 92]);
  });

  it('keeps to the part of a shape the layer can draw, and to the pixels it touches', () => {
    expect(layerContentBounds(rect('off', -50, 900, 200, 300))).toEqual({ x: 0, y: 900, w: 150, h: 100 });
    expect(layerContentBounds(rect('soft', 10.4, 20.6, 30, 30))).toEqual({ x: 10, y: 20, w: 31, h: 31 });
  });

  it('measures a turned shape by its outline', () => {
    const turned = { ...rect('r', 700, 400, 200, 100), rotation: Math.PI / 2 };
    close(layerContentBounds(turned), 800, 400, 100, 200);
    const circle = { ...drawn('c', shapePathFromRect('ellipse', { x: 700, y: 400, w: 200, h: 200 })), rotation: Math.PI / 4 };
    close(layerContentBounds(circle), 700, 400, 200, 200, 0);
  });

  it('measures text by its laid-out words, and pixels by what is opaque', () => {
    const text: Layer = { ...blank('t'), text: createTextContent(W, H) };
    expect(layerContentBounds(text)).toEqual({ x: 0, y: 0, w: W, h: H });
    ink.box = { left: 40.2, top: 50.7, right: 239.6, bottom: 98.1 };
    expect(layerContentBounds({ ...text, text: { ...text.text! } })).toEqual({ x: 40, y: 50, w: 200, h: 49 });
    expect(layerContentBounds({ ...text, text: { ...text.text!, x: 60, y: 40, boxWidth: 100, boxHeight: 40, overflow: 'clip' } }))
      .toEqual({ x: 60, y: 50, w: 100, h: 30 });

    const painted = blank('p');
    expect(layerContentBounds(painted)).toEqual({ x: 0, y: 0, w: W, h: H });
    setLayerPixelBoundsReader(() => ({ x: 300, y: 200, w: 80, h: 60 }));
    expect(layerContentBounds({ ...painted, offset: { x: 5, y: 7 } })).toEqual({ x: 305, y: 207, w: 80, h: 60 });
  });

  it('keeps an adjustment layer, an empty layer and a full photo at their own frame', () => {
    const adjustment = createAdjustmentLayer({ name: 'Curves', width: W, height: H } as never);
    setLayerPixelBoundsReader(() => ({ x: 0, y: 0, w: W, h: H }));
    for (const layer of [adjustment, { ...blank('photo'), rotation: 0.3 }]) expect(layerContentBounds(layer)).toEqual(layerDocumentBounds(layer));
    setLayerPixelBoundsReader(() => null);
    expect(layerContentBounds(blank('empty'))).toEqual({ x: 0, y: 0, w: W, h: H });
  });
});

describe('placing a layer by its content', () => {
  const shape = rect('a', 100, 200, 300, 150, { width: 10 });

  it('reads and moves by the visible edge', () => {
    expect(layerContentPosition(shape)).toEqual({ x: 95, y: 195 });
    expect(layerContentSize(shape)).toEqual({ w: 310, h: 160 });
    const moved = layerContentMovedTo(shape, 'x', 20);
    expect(moved.offset).toEqual({ x: -75, y: 0 });
    expect(layerContentPosition(moved)).toEqual({ x: 20, y: 195 });
    expect(layerContentMovedTo(moved, 'x', 20)).toBe(moved);
  });

  it.each([0, 0.4, Math.PI / 2])('sizes the content and holds its frame corner at rotation %s', (rotation) => {
    const layer = { ...shape, rotation };
    const sized = layerContentSizedTo(layer, { w: 620, h: 80 });
    expect(layerContentSize(sized).w).toBeCloseTo(620, 6);
    expect(layerContentSize(sized).h).toBeCloseTo(80, 6);
    expect(layerContentFrame(sized).offset.x).toBeCloseTo(layerContentFrame(layer).offset.x, 6);
    expect(layerContentFrame(sized).offset.y).toBeCloseTo(layerContentFrame(layer).offset.y, 6);
  });

  it('turns a shape about its own middle', () => {
    const turned = layerContentRotatedTo(shape, Math.PI / 2);
    close(layerContentBounds(turned), 250 - 80, 275 - 155, 160, 310);
  });

  it('bends the layer so the content corners land where they were dragged', () => {
    const corners = layerContentCorners(shape);
    const target: typeof corners = [corners[0], { x: 460, y: 180 }, corners[2], corners[3]];
    const bent = layerWithContentCorners(shape, target)!;
    layerContentCorners(bent).forEach((corner, index) => {
      expect(corner.x).toBeCloseTo(target[index]!.x, 5);
      expect(corner.y).toBeCloseTo(target[index]!.y, 5);
    });
    expect(layerWithContentCorners(shape, corners)!.quad!.corners).toEqual(layerDocumentCorners(shape));
    expect(layerWithContentCorners(shape, [corners[0], corners[1], corners[0], corners[3]])).toBeNull();
    const resized = layerContentSizedTo(bent, { w: 200, h: 100 });
    expect(layerContentSize(resized).w).toBeCloseTo(200, 4);
  });

  it('fits and fills by the visible shape', () => {
    const plain = rect('f', 100, 200, 300, 150);
    close(layerContentBounds(layerContentFittedTo(plain, { x: 0, y: 0, w: W, h: H }, false)!), 0, 100, 1600, 800);
    close(layerContentBounds(layerContentFittedTo(plain, { x: 0, y: 0, w: W, h: H }, true)!), -200, 0, 2000, 1000);
    const quad = { ...plain, quad: { corners: layerDocumentCorners(plain) } };
    close(layerContentBounds(layerContentFittedTo(quad, { x: 0, y: 0, w: W, h: H }, false)!), 0, 100, 1600, 800);
  });

  it('leaves the arithmetic of a layer that fills its frame alone', () => {
    const photo = { ...blank('photo'), offset: { x: 3.5, y: 4 }, rotation: 0.2 };
    expect(layerContentPosition(photo)).toEqual(layerTransformPosition(photo));
    expect(layerContentMovedTo(photo, 'x', 12)).toEqual(layerMovedToPosition(photo, 'x', 12));
    expect(layerContentSizedTo(photo, { w: 10, h: 20 })).toEqual(layerSizedTo(photo, { w: 10, h: 20 }));
    expect(layerContentRotatedTo(photo, 1)).toEqual(layerRotatedTo(photo, 1));
    expect(layerWithContentFrame(photo, { offset: { x: 1, y: 2 }, size: { w: 3, h: 4 } })).toMatchObject({ offset: { x: 1, y: 2 }, size: { w: 3, h: 4 } });
  });
});

describe('callers', () => {
  const a = rect('a', 100, 200, 300, 150, { width: 10 });
  const b = rect('b', 640, 500, 80, 80);
  const document = createDocument({ name: 'Doc', width: W, height: H, layers: [a, b] });

  it('aligns two shapes left by their visible edges', () => {
    const [left, right] = arrangeLayers(document, ['a', 'b'], 'left', 'layers').layers.map((layer) => layerContentBounds(layer).x);
    expect([left, right]).toEqual([95, 95]);
  });

  it('snaps a drag from and to the visible edges', () => {
    expect(moveTargetVisibleBounds(document, { b: b.offset })).toEqual({ x: 640, y: 500, w: 80, h: 80 });
    expect(moveSnapLines(document, { b: b.offset }).filter(({ axis }) => axis === 'x').map(({ position }) => position))
      .toEqual(expect.arrayContaining([95, 250, 405]));
    expect(documentGuideSnapTargets(document, 'vertical').map(({ position }) => position)).toEqual(expect.arrayContaining([95, 405, 640, 720]));
  });
});
