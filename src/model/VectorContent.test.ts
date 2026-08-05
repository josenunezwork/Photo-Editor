import { describe, expect, it } from 'vitest';

import {
  cloneVectorContent,
  createVectorFill,
  createVectorStroke,
  shapePathFromRect,
  validateVectorContent,
  VECTOR_ELLIPSE_KAPPA,
  VECTOR_POLYGON_DEFAULT_SIDES,
  type VectorContent,
} from './VectorContent';

function content(overrides: Partial<VectorContent['shapes'][number]> = {}): VectorContent {
  return {
    shapes: [{
      id: 'shape-1',
      path: shapePathFromRect('rect', { x: 1, y: 2, w: 10, h: 6 }),
      fill: createVectorFill(),
      stroke: createVectorStroke(),
      ...overrides,
    }],
  };
}

describe('validateVectorContent', () => {
  it('accepts well-formed content and returns a fresh normalized copy', () => {
    const source = content();
    const parsed = validateVectorContent(source);

    expect(parsed).toEqual(source);
    expect(parsed).not.toBe(source);
    expect(parsed?.shapes[0]).not.toBe(source.shapes[0]);
    expect(parsed?.shapes[0]?.path.subpaths[0]?.anchors[0]).toEqual({ x: 1, y: 2 });
  });

  it('rejects anything that is not a shapes-bearing record', () => {
    for (const hostile of [null, undefined, 42, 'shapes', [], { shapes: null }, { shapes: {} }]) {
      expect(validateVectorContent(hostile)).toBeNull();
    }
  });

  it('treats empty shape, subpath, and anchor arrays as legal editing states', () => {
    expect(validateVectorContent({ shapes: [] })).toEqual({ shapes: [] });
    expect(validateVectorContent(content({ path: { subpaths: [] } }))?.shapes[0]?.path.subpaths).toEqual([]);
    expect(validateVectorContent(content({ path: { subpaths: [{ closed: false, anchors: [] }] } }))
      ?.shapes[0]?.path.subpaths[0]?.anchors).toEqual([]);
  });

  it('rejects NaN and Infinity in anchors, handles, alpha, and stroke width rather than clamping them', () => {
    const anchorPath = (anchor: unknown) => ({ subpaths: [{ closed: false, anchors: [anchor] }] });

    expect(validateVectorContent(content({ path: anchorPath({ x: Number.NaN, y: 0 }) as never }))).toBeNull();
    expect(validateVectorContent(content({ path: anchorPath({ x: 0, y: Number.POSITIVE_INFINITY }) as never }))).toBeNull();
    expect(validateVectorContent(content({ path: anchorPath({ x: 0, y: 0, hOut: { x: Number.NaN, y: 1 } }) as never }))).toBeNull();
    expect(validateVectorContent(content({ fill: { color: '#ffffff', alpha: Number.NaN, enabled: true } }))).toBeNull();
    expect(validateVectorContent(content({ stroke: { color: '#ffffff', alpha: 1, width: Number.NaN, enabled: true } }))).toBeNull();
  });

  it('rejects a whole content when any single shape is malformed', () => {
    const mixed = { shapes: [content().shapes[0], { id: '', path: { subpaths: [] }, fill: createVectorFill(), stroke: createVectorStroke() }] };

    expect(validateVectorContent(mixed)).toBeNull();
  });

  it('rejects structural type errors without repairing them', () => {
    expect(validateVectorContent(content({ id: 7 as never }))).toBeNull();
    expect(validateVectorContent(content({ path: { subpaths: [{ closed: 'yes', anchors: [] }] } as never }))).toBeNull();
    expect(validateVectorContent(content({ fill: { color: '#fff', alpha: 1, enabled: 'on' } as never }))).toBeNull();
    expect(validateVectorContent(content({ fill: { color: 'rebeccapurple', alpha: 1, enabled: true } }))).toBeNull();
  });

  it('normalizes hex colors, clamps alpha and width, and collapses null handles', () => {
    const parsed = validateVectorContent({
      shapes: [{
        id: 'shape-1',
        path: { subpaths: [{ closed: false, anchors: [{ x: 0, y: 0, hIn: null, hOut: undefined }] }] },
        fill: { color: '#ABC', alpha: 4, enabled: true },
        stroke: { color: 'FFEE00', alpha: -2, width: -5, enabled: false },
      }],
    });

    expect(parsed?.shapes[0]?.fill).toEqual({ color: '#aabbcc', alpha: 1, enabled: true });
    expect(parsed?.shapes[0]?.stroke).toEqual({ color: '#ffee00', alpha: 0, width: 0, enabled: false });
    expect(parsed?.shapes[0]?.path.subpaths[0]?.anchors[0]).toEqual({ x: 0, y: 0 });
    expect('hIn' in (parsed?.shapes[0]?.path.subpaths[0]?.anchors[0] as object)).toBe(false);
  });

  it('round-trips through JSON to the same structure a clone produces', () => {
    const source = content({ path: shapePathFromRect('ellipse', { x: 0, y: 0, w: 20, h: 10 }) });

    expect(validateVectorContent(JSON.parse(JSON.stringify(source)))).toEqual(cloneVectorContent(source));
  });
});

describe('cloneVectorContent', () => {
  it('deep copies shapes, paths, anchors, handles, fill, and stroke', () => {
    const source = content({ path: shapePathFromRect('ellipse', { x: 0, y: 0, w: 8, h: 8 }) });
    const clone = cloneVectorContent(source);

    expect(clone).toEqual(source);
    expect(clone.shapes[0]).not.toBe(source.shapes[0]);
    expect(clone.shapes[0]?.path.subpaths[0]).not.toBe(source.shapes[0]?.path.subpaths[0]);
    expect(clone.shapes[0]?.path.subpaths[0]?.anchors[0]).not.toBe(source.shapes[0]?.path.subpaths[0]?.anchors[0]);
    expect(clone.shapes[0]?.path.subpaths[0]?.anchors[0]?.hOut).not.toBe(source.shapes[0]?.path.subpaths[0]?.anchors[0]?.hOut);
    expect(clone.shapes[0]?.fill).not.toBe(source.shapes[0]?.fill);
  });

  it('leaves the source untouched when the clone is mutated', () => {
    const source = content();
    const clone = cloneVectorContent(source);
    const anchor = clone.shapes[0]?.path.subpaths[0]?.anchors[0];

    if (anchor) {
      anchor.x = 999;
    }

    expect(source.shapes[0]?.path.subpaths[0]?.anchors[0]?.x).toBe(1);
  });

  it('collapses a null handle to absent, matching the validator', () => {
    const clone = cloneVectorContent({
      shapes: [{
        id: 'a',
        path: { subpaths: [{ closed: false, anchors: [{ x: 0, y: 0, hIn: null }] }] },
        fill: createVectorFill(),
        stroke: createVectorStroke(),
      }],
    });

    expect(clone.shapes[0]?.path.subpaths[0]?.anchors[0]).toEqual({ x: 0, y: 0 });
  });
});

describe('shapePathFromRect', () => {
  it('builds a closed 4-corner rect with no handles', () => {
    const path = shapePathFromRect('rect', { x: 10, y: 20, w: 30, h: 40 });

    expect(path.subpaths).toHaveLength(1);
    expect(path.subpaths[0]?.closed).toBe(true);
    expect(path.subpaths[0]?.anchors).toEqual([
      { x: 10, y: 20 },
      { x: 40, y: 20 },
      { x: 40, y: 60 },
      { x: 10, y: 60 },
    ]);
  });

  it('normalizes a negative drag rect for every kind except line', () => {
    const dragged = shapePathFromRect('rect', { x: 40, y: 60, w: -30, h: -40 });

    expect(dragged.subpaths[0]?.anchors).toEqual(shapePathFromRect('rect', { x: 10, y: 20, w: 30, h: 40 }).subpaths[0]?.anchors);
  });

  it('keeps line direction: an open 2-anchor subpath from the drag origin to its end', () => {
    const path = shapePathFromRect('line', { x: 40, y: 60, w: -30, h: -40 });

    expect(path.subpaths).toHaveLength(1);
    expect(path.subpaths[0]?.closed).toBe(false);
    expect(path.subpaths[0]?.anchors).toEqual([{ x: 40, y: 60 }, { x: 10, y: 20 }]);
  });

  it('builds an ellipse from four cubic quarter-arcs with the kappa handle length', () => {
    const path = shapePathFromRect('ellipse', { x: 0, y: 0, w: 100, h: 50 });
    const anchors = path.subpaths[0]?.anchors ?? [];

    expect(path.subpaths[0]?.closed).toBe(true);
    expect(anchors).toHaveLength(4);
    expect(anchors.map((anchor) => ({ x: anchor.x, y: anchor.y }))).toEqual([
      { x: 100, y: 25 },
      { x: 50, y: 50 },
      { x: 0, y: 25 },
      { x: 50, y: 0 },
    ]);
    // Right quadrant point: handles are vertical, kappa * ry long.
    expect(anchors[0]?.hOut).toEqual({ x: 100, y: 25 + 25 * VECTOR_ELLIPSE_KAPPA });
    expect(anchors[0]?.hIn).toEqual({ x: 100, y: 25 - 25 * VECTOR_ELLIPSE_KAPPA });
    // Bottom quadrant point: handles are horizontal, kappa * rx long.
    expect(anchors[1]?.hIn).toEqual({ x: 50 + 50 * VECTOR_ELLIPSE_KAPPA, y: 50 });
    expect(anchors[1]?.hOut).toEqual({ x: 50 - 50 * VECTOR_ELLIPSE_KAPPA, y: 50 });
  });

  it('starts a polygon at the top and walks clockwise', () => {
    const path = shapePathFromRect('polygon', { x: 0, y: 0, w: 100, h: 100 }, 4);
    const anchors = path.subpaths[0]?.anchors ?? [];

    expect(path.subpaths[0]?.closed).toBe(true);
    expect(anchors).toHaveLength(4);
    expect(anchors[0]?.x).toBeCloseTo(50, 6);
    expect(anchors[0]?.y).toBeCloseTo(0, 6);
    expect(anchors[1]?.x).toBeCloseTo(100, 6);
    expect(anchors[1]?.y).toBeCloseTo(50, 6);
    expect(anchors[2]?.y).toBeCloseTo(100, 6);
    expect(anchors.every((anchor) => anchor.hIn === undefined && anchor.hOut === undefined)).toBe(true);
  });

  it('rounds and clamps polygon sides to 3..12 and defaults when unspecified', () => {
    const sideCount = (sides?: number) => shapePathFromRect('polygon', { x: 0, y: 0, w: 10, h: 10 }, sides).subpaths[0]?.anchors.length;

    expect(sideCount(undefined)).toBe(VECTOR_POLYGON_DEFAULT_SIDES);
    expect(sideCount(0)).toBe(3);
    expect(sideCount(2.4)).toBe(3);
    expect(sideCount(6.5)).toBe(7);
    expect(sideCount(99)).toBe(12);
    expect(sideCount(Number.NaN)).toBe(VECTOR_POLYGON_DEFAULT_SIDES);
  });

  it('yields an empty path instead of NaN geometry for a non-finite rect', () => {
    for (const kind of ['rect', 'ellipse', 'line', 'polygon'] as const) {
      expect(shapePathFromRect(kind, { x: Number.NaN, y: 0, w: 10, h: 10 }).subpaths).toEqual([]);
      expect(shapePathFromRect(kind, { x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 10 }).subpaths).toEqual([]);
    }
  });

  it('produces content the validator accepts for every kind', () => {
    for (const kind of ['rect', 'ellipse', 'line', 'polygon'] as const) {
      const parsed = validateVectorContent({
        shapes: [{ id: kind, path: shapePathFromRect(kind, { x: 0, y: 0, w: 12, h: 9 }), fill: createVectorFill(), stroke: createVectorStroke() }],
      });

      expect(parsed).not.toBeNull();
    }
  });
});
