import { describe, expect, it } from 'vitest';

import { groupContentBounds } from '@/lib/layer/groupContentBounds';
import { createBlankDocument } from '@/model/Document';
import { createVectorFill, createVectorStroke, shapePathFromRect } from '@/model/VectorContent';
import { transformCorners, transformRotateHandles } from '@/ui/canvas/geometry/rectTransform';
import { hoveredHandle, hoveredHandleKey } from './hoveredHandle';

const document = createBlankDocument(400, 300);
const at = (activeTool: 'transform' | 'crop' | 'move', point: { x: number; y: number }, interaction: Parameters<typeof hoveredHandle>[0]['interaction'] = null) => (
  hoveredHandle({ activeTool, document, interaction, point, zoom: 1 })
);

describe('hoveredHandle', () => {
  it('names the Free Transform handle a press would take, and nothing over the photo itself', () => {
    expect(at('transform', { x: 2, y: 3 })).toEqual({ kind: 'corner', index: 0 });
    expect(at('transform', { x: 399, y: 150 })).toEqual({ kind: 'edge', index: 1 });
    const turn = transformRotateHandles(transformCorners(document.layers[0]!), 1)[2]!;
    expect(at('transform', turn)).toEqual({ kind: 'rotate', index: 2 });
    expect(at('transform', { x: 200, y: 150 })).toBeNull();
    expect(at('move', { x: 2, y: 3 })).toBeNull();
  });

  it('reaches the handles where they are drawn, on the shape and not on its canvas-sized layer', () => {
    const shape = { ...document.layers[0]!, vector: { shapes: [{
      id: 'shape', path: shapePathFromRect('rect', { x: 100, y: 100, w: 120, h: 80 }), fill: createVectorFill(), stroke: createVectorStroke(),
    }] } };
    const withShape = { ...document, layers: [shape] };
    const over = (point: { x: number; y: number }) => hoveredHandle({ activeTool: 'transform', document: withShape, interaction: null, point, zoom: 1 });
    expect(over({ x: 100, y: 100 })).toEqual({ kind: 'corner', index: 0 });
    expect(over({ x: 220, y: 180 })).toEqual({ kind: 'corner', index: 2 });
    expect(over({ x: 2, y: 3 })).toBeNull();
    const group = { ...document.layers[0]!, id: 'group', type: 'group' as const, parentId: null };
    const grouped = { ...document, layers: [{ ...shape, parentId: 'group' }, group] };
    expect(groupContentBounds(grouped, 'group')).toEqual({ x: 100, y: 100, w: 120, h: 80 });
  });

  it('names the crop grip at rest, and goes quiet in a drag or while a horizon is drawn', () => {
    const box = { type: 'crop' as const, start: { x: 50, y: 50 }, current: { x: 250, y: 200 }, rect: { x: 50, y: 50, w: 200, h: 150 } };
    expect(at('crop', { x: 50, y: 50 }, box)).toEqual({ kind: 'crop', grip: 'nw' });
    expect(at('crop', { x: 150, y: 120 }, box)).toBeNull();
    expect(at('crop', { x: 50, y: 50 }, { ...box, drawHorizon: true })).toBeNull();
  });

  it('keys two points on one handle alike', () => {
    expect(hoveredHandleKey(at('transform', { x: 2, y: 3 }))).toBe(hoveredHandleKey(at('transform', { x: 4, y: 1 })));
    expect(hoveredHandleKey(null)).toBe('');
  });
});
