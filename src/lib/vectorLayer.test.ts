import { describe, expect, it } from 'vitest';

import { primaryVectorShape, vectorContentSummary, vectorLayerKind, vectorLayerKindLabel } from './vectorLayer';
import {
  createVectorFill,
  createVectorStroke,
  shapePathFromRect,
  type VectorContent,
  type VectorPath,
} from '@/model/VectorContent';

function contentFromPath(path: VectorPath): VectorContent {
  return {
    shapes: [{ id: 'shape-1', path, fill: createVectorFill(), stroke: createVectorStroke() }],
  };
}

describe('vectorLayerKind', () => {
  it('reads a closed primitive as a shape layer', () => {
    for (const kind of ['rect', 'ellipse', 'polygon'] as const) {
      const content = contentFromPath(shapePathFromRect(kind, { x: 0, y: 0, w: 40, h: 20 }, 6));

      expect(vectorLayerKind(content), kind).toBe('shape');
      expect(vectorLayerKindLabel(content), kind).toBe('Shape layer');
    }
  });

  it('reads an open subpath as a path layer', () => {
    const content = contentFromPath(shapePathFromRect('line', { x: 0, y: 0, w: 40, h: 20 }));

    expect(vectorLayerKind(content)).toBe('path');
    expect(vectorLayerKindLabel(content)).toBe('Path layer');
  });

  it('reads a mixed layer as a shape layer, because a closed subpath is present', () => {
    const content: VectorContent = {
      shapes: [
        contentFromPath(shapePathFromRect('line', { x: 0, y: 0, w: 10, h: 10 })).shapes[0]!,
        contentFromPath(shapePathFromRect('rect', { x: 0, y: 0, w: 10, h: 10 })).shapes[0]!,
      ],
    };

    expect(vectorLayerKind(content)).toBe('shape');
  });
});

describe('vectorContentSummary', () => {
  it('counts shapes and anchors with singular and plural forms', () => {
    const line = contentFromPath(shapePathFromRect('line', { x: 0, y: 0, w: 10, h: 10 }));
    expect(vectorContentSummary(line)).toBe('1 shape · 2 anchors');

    const rect = contentFromPath(shapePathFromRect('rect', { x: 0, y: 0, w: 10, h: 10 }));
    expect(vectorContentSummary(rect)).toBe('1 shape · 4 anchors');

    const pentagon = contentFromPath(shapePathFromRect('polygon', { x: 0, y: 0, w: 10, h: 10 }, 5));
    expect(vectorContentSummary(pentagon)).toBe('1 shape · 5 anchors');

    const two: VectorContent = { shapes: [...rect.shapes, ...pentagon.shapes] };
    expect(vectorContentSummary(two)).toBe('2 shapes · 9 anchors');
  });

  it('reports a single anchor in the singular', () => {
    const content: VectorContent = {
      shapes: [{
        id: 'dot',
        path: { subpaths: [{ closed: false, anchors: [{ x: 1, y: 1 }] }] },
        fill: createVectorFill(),
        stroke: createVectorStroke(),
      }],
    };

    expect(vectorContentSummary(content)).toBe('1 shape · 1 anchor');
  });
});

describe('primaryVectorShape', () => {
  it('returns the first shape, which is the one the Inspector edits in v1', () => {
    const rect = contentFromPath(shapePathFromRect('rect', { x: 0, y: 0, w: 4, h: 4 }));
    const ellipse = contentFromPath(shapePathFromRect('ellipse', { x: 0, y: 0, w: 4, h: 4 }));
    const content: VectorContent = { shapes: [{ ...rect.shapes[0]!, id: 'first' }, { ...ellipse.shapes[0]!, id: 'second' }] };

    expect(primaryVectorShape(content)?.id).toBe('first');
  });

  it('returns null for empty content', () => {
    expect(primaryVectorShape({ shapes: [] })).toBeNull();
  });
});
