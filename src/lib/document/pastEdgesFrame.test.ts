import { describe, expect, it } from 'vitest';

import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { layerDocumentCorners } from '@/lib/layer/layerTransform';
import { createDocument, type Document } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';

import { revealAllOperation, turnCanvasOperation, turnedCanvasSize } from './pastEdgesFrame';

const raster = (id: string, more: Partial<Layer> = {}): Layer => ({ ...createRasterLayer({ height: 60, id, name: id, width: 100 }), ...more });
const doc = (...layers: Layer[]): Document => createDocument({ height: 60, id: 'doc', layers, name: 'Doc', width: 100 });
const planned = (document: Document, operation: Parameters<typeof planDocumentGeometry>[1]) => {
  const plan = planDocumentGeometry(document, operation);
  if (plan.kind !== 'planned') throw new Error(plan.kind);
  return plan;
};

describe('turning the whole image', () => {
  it('moves whole pixels for quarter turns and does nothing for a full one', () => {
    const size = { height: 60, width: 100 };
    expect([90, -90, 180, -180, 270, 360, 0].map((degrees) => turnCanvasOperation(size, degrees)?.kind))
      .toEqual(['rotate-90-cw', 'rotate-90-ccw', 'rotate-180', 'rotate-180', 'rotate-90-ccw', undefined, undefined]);
    expect(turnedCanvasSize(size, 90)).toEqual({ height: 100, width: 60 });
  });

  it.each([1, 30, 45, 120, -30, 179])('holds every corner of the photo after %d°, about the same middle', (degrees) => {
    const document = doc(raster('photo'));
    const { after, outputSize } = planned(document, turnCanvasOperation(document, degrees)!);
    const corners = layerDocumentCorners(after.layers[0]!);
    const [xs, ys] = [corners.map((corner) => corner.x), corners.map((corner) => corner.y)];
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(-1e-3);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(-1e-3);
    // Under two pixels to spare: one to reach a whole pixel, one to keep the middle on the grid.
    expect(outputSize.w - Math.max(...xs) + Math.min(...xs)).toBeLessThan(2);
    expect(outputSize.h - Math.max(...ys) + Math.min(...ys)).toBeLessThan(2);
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(outputSize.w / 2, 6);
    // Clockwise: the top-left corner leaves toward the top right.
    if (degrees === 30) expect(corners[1]!.y).toBeGreaterThan(corners[0]!.y);
  });

  it('turns shadows with the photo, as a quarter turn does', () => {
    const shadow = { enabled: true, id: 's', params: { angle: 100, distance: 4 }, type: 'drop-shadow' } as Layer['styles'][number];
    const document = doc(raster('photo', { styles: [shadow] }));
    expect(planned(document, turnCanvasOperation(document, 30)!).after.layers[0]!.styles[0]!.params).toMatchObject({ angle: 130, distance: 4 });
  });

  it('keeps the crop tool to the photo and to 45°', () => {
    const document = doc(raster('photo'));
    expect(planDocumentGeometry(document, { height: 60, kind: 'crop', width: 100, x: -1, y: 0 }).kind).toBe('refused');
    expect(planDocumentGeometry(document, { angle: 1, height: 10, kind: 'crop', width: 10, x: 40, y: 20 }).kind).toBe('refused');
  });
});

describe('Reveal All', () => {
  it('grows the canvas on every side to hold what sticks out, and only that', () => {
    const document = doc(raster('photo'), raster('left', { offset: { x: -30.5, y: 10 } }));
    const operation = revealAllOperation(document)!;
    expect(operation).toEqual({ height: 70, kind: 'crop', pastEdges: true, width: 131, x: -31, y: 0 });
    const { after } = planned(document, operation);
    expect([after.width, after.height]).toEqual([131, 70]);
    expect(after.layers.map((layer) => layer.offset)).toEqual([{ x: 31, y: 0 }, { x: 0.5, y: 10 }]);
    expect(revealAllOperation(after)).toBeNull();
  });

  it('brings back what a crop hid', () => {
    const cropped = planned(doc(raster('photo')), { height: 20, kind: 'crop', width: 30, x: 40, y: 15 }).after;
    const { after } = planned(cropped, revealAllOperation(cropped)!);
    expect([after.width, after.height, after.layers[0]!.offset]).toEqual([100, 60, { x: 0, y: 0 }]);
  });

  it('leaves hidden layers, and layers in a hidden group, out of it', () => {
    const far = { offset: { x: 500, y: 0 } };
    const group = { ...createGroupLayer({ height: 60, id: 'g', name: 'g', width: 100 }), visible: false };
    expect(revealAllOperation(doc(raster('photo'), raster('off', { ...far, visible: false }), group, raster('in', { ...far, parentId: 'g' })))).toBeNull();
  });
});
