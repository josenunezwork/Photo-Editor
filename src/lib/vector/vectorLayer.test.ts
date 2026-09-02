import { describe, expect, it } from 'vitest';

import {
  primaryVectorShape,
  vectorContentSummary,
  vectorGradientKindOptions,
  vectorLayerKind,
  vectorLayerKindLabel,
  vectorStrokeAlignOptions,
  vectorStrokeCapOptions,
  vectorStrokeDashFor,
  vectorStrokeDashLength,
  vectorStrokeJoinOptions,
} from './vectorLayer';
import {
  createVectorFill,
  createVectorStroke,
  shapePathFromRect,
  validateVectorContent,
  VECTOR_STROKE_DEFAULT_ALIGN,
  VECTOR_STROKE_DEFAULT_CAP,
  VECTOR_STROKE_DEFAULT_JOIN,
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

describe('vector style option lists', () => {
  it('leads every list with the model default, so the panel and the parser agree on "unset"', () => {
    expect(vectorStrokeAlignOptions()[0]?.value).toBe(VECTOR_STROKE_DEFAULT_ALIGN);
    expect(vectorStrokeCapOptions()[0]?.value).toBe(VECTOR_STROKE_DEFAULT_CAP);
    expect(vectorStrokeJoinOptions()[0]?.value).toBe(VECTOR_STROKE_DEFAULT_JOIN);
  });

  it('offers exactly the values the parser admits, and no others', () => {
    expect(vectorStrokeAlignOptions().map((option) => option.value).sort()).toEqual(['center', 'inside', 'outside']);
    expect(vectorStrokeCapOptions().map((option) => option.value).sort()).toEqual(['butt', 'round', 'square']);
    expect(vectorStrokeJoinOptions().map((option) => option.value).sort()).toEqual(['bevel', 'miter', 'round']);
    expect(vectorGradientKindOptions().map((option) => option.value).sort()).toEqual(['linear', 'radial']);
  });

  it('gives every option a non-empty label', () => {
    for (const option of [...vectorStrokeAlignOptions(), ...vectorStrokeCapOptions(), ...vectorStrokeJoinOptions(), ...vectorGradientKindOptions()]) {
      expect(option.label.length, option.value).toBeGreaterThan(0);
    }
  });

  it('round-trips every offered value through the parser rather than being refused', () => {
    const shape = contentFromPath(shapePathFromRect('rect', { x: 0, y: 0, w: 10, h: 10 })).shapes[0]!;

    for (const align of vectorStrokeAlignOptions()) {
      for (const cap of vectorStrokeCapOptions()) {
        for (const join of vectorStrokeJoinOptions()) {
          const parsed = validateVectorContent({
            shapes: [{ ...shape, stroke: { ...shape.stroke, align: align.value, cap: cap.value, join: join.value } }],
          });

          expect(parsed?.shapes[0]?.stroke.align, align.value + '/' + cap.value + '/' + join.value).toBe(align.value);
        }
      }
    }
  });
});

describe('vector stroke dash field', () => {
  it('reads the head of the pattern, and zero for a solid stroke', () => {
    expect(vectorStrokeDashLength({})).toBe(0);
    expect(vectorStrokeDashLength({ dash: { pattern: [12, 4], offset: 0 } })).toBe(12);
    // A multi-entry pattern reports the dash it is about to edit, not a summary
    // that would claim the pattern is simpler than it is.
    expect(vectorStrokeDashLength({ dash: { pattern: [8, 3, 1, 3], offset: 0 } })).toBe(8);
  });

  it('writes an even on/off pair and clears the dash at zero', () => {
    expect(vectorStrokeDashFor(6)).toEqual({ pattern: [6, 6], offset: 0 });
    expect(vectorStrokeDashFor(0)).toBeUndefined();
    expect(vectorStrokeDashFor(-4)).toBeUndefined();
    expect(vectorStrokeDashFor(Number.NaN)).toBeUndefined();
  });

  it('round-trips through the field it feeds, and through the parser', () => {
    const dash = vectorStrokeDashFor(9);
    const shape = contentFromPath(shapePathFromRect('rect', { x: 0, y: 0, w: 10, h: 10 })).shapes[0]!;

    expect(vectorStrokeDashLength({ dash })).toBe(9);
    expect(validateVectorContent({ shapes: [{ ...shape, stroke: { ...shape.stroke, dash } }] })?.shapes[0]?.stroke.dash)
      .toEqual({ pattern: [9, 9], offset: 0 });
  });
});
