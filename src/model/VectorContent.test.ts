import { describe, expect, it } from 'vitest';

import {
  cloneVectorContent,
  createVectorFill,
  createVectorGradient,
  createVectorStroke,
  shapePathFromRect,
  validateVectorContent,
  VECTOR_ELLIPSE_KAPPA,
  VECTOR_POLYGON_DEFAULT_SIDES,
  VECTOR_STAR_DEFAULT_INNER_RATIO,
  type VectorContent,
  type VectorFill,
  type VectorStroke,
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
    for (const kind of ['rect', 'ellipse', 'line', 'polygon', 'star'] as const) {
      expect(shapePathFromRect(kind, { x: Number.NaN, y: 0, w: 10, h: 10 }).subpaths).toEqual([]);
      expect(shapePathFromRect(kind, { x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 10 }).subpaths).toEqual([]);
    }
  });

  it('produces content the validator accepts for every kind', () => {
    for (const kind of ['rect', 'ellipse', 'line', 'polygon', 'star'] as const) {
      const parsed = validateVectorContent({
        shapes: [{ id: kind, path: shapePathFromRect(kind, { x: 0, y: 0, w: 12, h: 9 }), fill: createVectorFill(), stroke: createVectorStroke() }],
      });

      expect(parsed).not.toBeNull();
    }
  });
});

/**
 * DT6b's additive style fields. Every one is optional, and every default is the
 * behaviour that shipped before them — so the parity obligation here is two
 * sided: a document carrying all of them survives a round trip intact, and a
 * document carrying none of them comes back with none of them *present*, not
 * with defaults quietly materialized into the sidecar.
 */
const RICH_FILL: VectorFill = {
  color: '#3b82f6',
  alpha: 0.8,
  enabled: true,
  gradient: {
    kind: 'linear',
    angleDeg: 135,
    stops: [
      { offset: 0, color: '#ff0000', alpha: 1 },
      { offset: 0.5, color: '#00ff00', alpha: 0.5 },
      { offset: 0.5, color: '#0000ff', alpha: 0.5 },
      { offset: 1, color: '#ffffff', alpha: 0 },
    ],
  },
};

const RICH_STROKE: VectorStroke = {
  color: '#ececf0',
  alpha: 0.6,
  width: 7,
  enabled: true,
  align: 'outside',
  cap: 'square',
  join: 'miter',
  miterLimit: 2.5,
  dash: { pattern: [8, 3, 1, 3], offset: -4 },
  heads: 'both',
};

describe('DT6b style field parity', () => {
  it('round-trips every new field through serialization without dropping one', () => {
    const source = content({ fill: RICH_FILL, stroke: RICH_STROKE });
    const parsed = validateVectorContent(JSON.parse(JSON.stringify(source)) as unknown);

    expect(parsed).toEqual(source);
    expect(parsed?.shapes[0]?.fill.gradient?.stops).toHaveLength(4);
    expect(parsed?.shapes[0]?.stroke.dash?.pattern).toEqual([8, 3, 1, 3]);
  });

  it('leaves a pre-DT6b archive with exactly the keys it was written with', () => {
    const parsed = validateVectorContent({
      shapes: [{
        id: 'legacy',
        path: shapePathFromRect('rect', { x: 0, y: 0, w: 4, h: 4 }),
        fill: { color: '#ffffff', alpha: 1, enabled: true },
        stroke: { color: '#000000', alpha: 1, width: 2, enabled: true },
      }],
    });

    // No `gradient`, no `align`/`cap`/`join`/`miterLimit`/`dash`: absent means
    // the pre-DT6b default, and the parser must not invent them.
    expect(Object.keys(parsed?.shapes[0]?.fill ?? {}).sort()).toEqual(['alpha', 'color', 'enabled']);
    expect(Object.keys(parsed?.shapes[0]?.stroke ?? {}).sort()).toEqual(['alpha', 'color', 'enabled', 'width']);
  });

  it('deep-copies the stop list and the dash pattern rather than sharing them', () => {
    const source = content({ fill: RICH_FILL, stroke: RICH_STROKE });
    const clone = cloneVectorContent(source);

    clone.shapes[0]!.fill.gradient!.stops[0]!.color = '#000000';
    clone.shapes[0]!.stroke.dash!.pattern[0] = 99;

    expect(source.shapes[0]?.fill.gradient?.stops[0]?.color).toBe('#ff0000');
    expect(source.shapes[0]?.stroke.dash?.pattern[0]).toBe(8);
    expect(clone.shapes[0]?.fill.gradient?.stops).not.toBe(source.shapes[0]?.fill.gradient?.stops);
  });

  it('leaves a clone of pre-DT6b content free of the new keys', () => {
    const clone = cloneVectorContent(content());

    expect('gradient' in (clone.shapes[0]?.fill ?? {})).toBe(false);
    expect('dash' in (clone.shapes[0]?.stroke ?? {})).toBe(false);
  });

  it.each([
    ['fewer than two stops', { stops: [{ offset: 0, color: '#ffffff', alpha: 1 }] }],
    ['more than sixteen stops', { stops: Array.from({ length: 17 }, (_, i) => ({ offset: i / 16, color: '#ffffff', alpha: 1 })) }],
    ['an offset below zero', { stops: [{ offset: -0.1, color: '#ffffff', alpha: 1 }, { offset: 1, color: '#000000', alpha: 1 }] }],
    ['an offset above one', { stops: [{ offset: 0, color: '#ffffff', alpha: 1 }, { offset: 1.1, color: '#000000', alpha: 1 }] }],
    ['decreasing offsets', { stops: [{ offset: 0.6, color: '#ffffff', alpha: 1 }, { offset: 0.4, color: '#000000', alpha: 1 }] }],
    ['a malformed stop colour', { stops: [{ offset: 0, color: 'red', alpha: 1 }, { offset: 1, color: '#000000', alpha: 1 }] }],
    ['a non-finite angle', { angleDeg: Number.NaN }],
    ['an unknown kind', { kind: 'conic' }],
  ])('refuses the whole content for a gradient with %s', (_label, override) => {
    expect(validateVectorContent(content({
      fill: { ...RICH_FILL, gradient: { ...RICH_FILL.gradient, ...override } as never },
    }))).toBeNull();
  });

  it.each([
    ['a non-finite centre', { kind: 'radial', centerX: Number.NaN, centerY: 0.5, radiusScale: 1 }],
    ['a zero radius scale', { kind: 'radial', centerX: 0.5, centerY: 0.5, radiusScale: 0 }],
    ['a negative radius scale', { kind: 'radial', centerX: 0.5, centerY: 0.5, radiusScale: -1 }],
  ])('refuses the whole content for a radial gradient with %s', (_label, override) => {
    expect(validateVectorContent(content({
      fill: { ...RICH_FILL, gradient: { ...override, stops: RICH_FILL.gradient!.stops } as never },
    }))).toBeNull();
  });

  it('accepts a well-formed radial gradient, including an origin outside the box', () => {
    const gradient = { kind: 'radial', centerX: -0.5, centerY: 1.5, radiusScale: 2, stops: RICH_FILL.gradient!.stops } as const;

    expect(validateVectorContent(content({ fill: { ...RICH_FILL, gradient } }))?.shapes[0]?.fill.gradient).toEqual(gradient);
  });

  it.each([
    ['an unknown align', { align: 'middle' }],
    ['an unknown cap', { cap: 'flat' }],
    ['an unknown join', { join: 'sharp' }],
    ['a miter limit below one', { miterLimit: 0.5 }],
    ['a non-finite miter limit', { miterLimit: Number.POSITIVE_INFINITY }],
    ['an empty dash pattern', { dash: { pattern: [], offset: 0 } }],
    ['an over-long dash pattern', { dash: { pattern: Array.from({ length: 17 }, () => 4), offset: 0 } }],
    ['a negative dash entry', { dash: { pattern: [4, -1], offset: 0 } }],
    ['a non-finite dash entry', { dash: { pattern: [4, Number.NaN], offset: 0 } }],
    ['an all-zero dash pattern', { dash: { pattern: [0, 0], offset: 0 } }],
    ['a non-finite dash offset', { dash: { pattern: [4, 4], offset: Number.NaN } }],
  ])('refuses the whole content for a stroke with %s', (_label, override) => {
    expect(validateVectorContent(content({ stroke: { ...RICH_STROKE, ...override } as never }))).toBeNull();
  });

  it('accepts a negative dash offset, which slides the pattern along the path', () => {
    expect(validateVectorContent(content({ stroke: { ...RICH_STROKE, dash: { pattern: [4, 4], offset: -12 } } }))
      ?.shapes[0]?.stroke.dash).toEqual({ pattern: [4, 4], offset: -12 });
  });

  it('accepts a zero-length entry inside an otherwise non-zero pattern, which is a dot', () => {
    expect(validateVectorContent(content({ stroke: { ...RICH_STROKE, dash: { pattern: [0, 6], offset: 0 } } }))
      ?.shapes[0]?.stroke.dash?.pattern).toEqual([0, 6]);
  });

  it('reduces a gradient angle modulo 360, which is a bijection on the rendered result', () => {
    const angleOf = (angleDeg: number) => {
      const parsed = validateVectorContent(content({ fill: { ...RICH_FILL, gradient: { ...RICH_FILL.gradient, angleDeg } as never } }));
      const gradient = parsed?.shapes[0]?.fill.gradient;

      return gradient?.kind === 'linear' ? gradient.angleDeg : null;
    };

    expect(angleOf(370)).toBe(10);
    expect(angleOf(-10)).toBe(350);
    expect(angleOf(720)).toBe(0);
  });

  it('clamps a stop alpha but refuses a stop offset, because a clamped offset would reorder the ramp', () => {
    const stops = [{ offset: 0, color: '#ffffff', alpha: 4 }, { offset: 1, color: '#000000', alpha: -2 }];

    expect(validateVectorContent(content({ fill: { ...RICH_FILL, gradient: { kind: 'linear', angleDeg: 0, stops } } }))
      ?.shapes[0]?.fill.gradient?.stops.map((stop) => stop.alpha)).toEqual([1, 0]);
    expect(validateVectorContent(content({
      fill: { ...RICH_FILL, gradient: { kind: 'linear', angleDeg: 0, stops: [{ offset: 2, color: '#fff', alpha: 1 }, { offset: 3, color: '#000', alpha: 1 }] } as never },
    }))).toBeNull();
  });

  it('treats an explicit null style field as absent rather than malformed', () => {
    const parsed = validateVectorContent(content({
      fill: { color: '#ffffff', alpha: 1, enabled: true, gradient: null } as never,
      stroke: { color: '#000000', alpha: 1, width: 2, enabled: true, align: null, dash: null } as never,
    }));

    expect(parsed).not.toBeNull();
    expect(parsed?.shapes[0]?.fill.gradient).toBeUndefined();
    expect(parsed?.shapes[0]?.stroke.align).toBeUndefined();
  });
});

describe('createVectorGradient', () => {
  it('seeds a visible two-stop shade ramp from the given solid', () => {
    expect(createVectorGradient('#ff0000')).toEqual({
      kind: 'linear',
      angleDeg: 0,
      stops: [{ offset: 0, color: '#ff0000', alpha: 1 }, { offset: 1, color: '#000000', alpha: 1 }],
    });
  });

  it('seeds a radial gradient centred and touching the edges of a square box', () => {
    expect(createVectorGradient('#ff0000', 'radial')).toMatchObject({ kind: 'radial', centerX: 0.5, centerY: 0.5, radiusScale: 1 });
  });

  it('produces a gradient the validator accepts', () => {
    for (const kind of ['linear', 'radial'] as const) {
      expect(validateVectorContent(content({ fill: { ...createVectorFill(), gradient: createVectorGradient('#123456', kind) } }))).not.toBeNull();
    }
  });
});

describe('shapePathFromRect corner radius and star', () => {
  it('builds a rounded rect as eight anchors with kappa quarter-arc handles', () => {
    const k = 10 * VECTOR_ELLIPSE_KAPPA;
    const anchors = shapePathFromRect('rect', { x: 0, y: 0, w: 100, h: 60 }, undefined, { cornerRadius: 10 }).subpaths[0]?.anchors;

    expect(anchors).toEqual([
      { x: 10, y: 0, hIn: { x: 10 - k, y: 0 } },
      { x: 90, y: 0, hOut: { x: 90 + k, y: 0 } },
      { x: 100, y: 10, hIn: { x: 100, y: 10 - k } },
      { x: 100, y: 50, hOut: { x: 100, y: 50 + k } },
      { x: 90, y: 60, hIn: { x: 90 + k, y: 60 } },
      { x: 10, y: 60, hOut: { x: 10 - k, y: 60 } },
      { x: 0, y: 50, hIn: { x: 0, y: 50 + k } },
      { x: 0, y: 10, hOut: { x: 0, y: 10 - k } },
    ]);
  });

  it('clamps the radius to half the short edge, so an over-large value gives a stadium', () => {
    const anchors = shapePathFromRect('rect', { x: 0, y: 0, w: 100, h: 60 }, undefined, { cornerRadius: 999 }).subpaths[0]?.anchors ?? [];

    // r clamps to 30, so the two right-hand anchors meet at (100, 30).
    expect(anchors.map((anchor) => ({ x: anchor.x, y: anchor.y }))).toEqual([
      { x: 30, y: 0 }, { x: 70, y: 0 }, { x: 100, y: 30 }, { x: 100, y: 30 },
      { x: 70, y: 60 }, { x: 30, y: 60 }, { x: 0, y: 30 }, { x: 0, y: 30 },
    ]);
  });

  it('reproduces the ellipse control polygon when a square is fully rounded', () => {
    const rounded = shapePathFromRect('rect', { x: 0, y: 0, w: 100, h: 100 }, undefined, { cornerRadius: 50 }).subpaths[0]?.anchors ?? [];
    const ellipse = shapePathFromRect('ellipse', { x: 0, y: 0, w: 100, h: 100 }).subpaths[0]?.anchors ?? [];

    // The rounded rect's top edge has collapsed to a point at (50, 0) — the
    // ellipse's own top anchor — carrying the same kappa handle out of it.
    expect(rounded[1]).toEqual({ x: 50, y: 0, hOut: { x: 50 + 50 * VECTOR_ELLIPSE_KAPPA, y: 0 } });
    expect(ellipse[3]?.hOut).toEqual(rounded[1]?.hOut);
    expect(rounded[2]).toEqual({ x: 100, y: 50, hIn: { x: 100, y: 50 - 50 * VECTOR_ELLIPSE_KAPPA } });
    expect(ellipse[0]?.hIn).toEqual(rounded[2]?.hIn);
  });

  it('gives square corners for a zero, negative, or non-finite radius', () => {
    const square = shapePathFromRect('rect', { x: 0, y: 0, w: 10, h: 10 }).subpaths[0]?.anchors;

    for (const cornerRadius of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(shapePathFromRect('rect', { x: 0, y: 0, w: 10, h: 10 }, undefined, { cornerRadius }).subpaths[0]?.anchors).toEqual(square);
    }
  });

  it('ignores the corner radius for every kind but rect', () => {
    for (const kind of ['ellipse', 'line', 'polygon', 'star'] as const) {
      expect(shapePathFromRect(kind, { x: 0, y: 0, w: 40, h: 40 }, 5, { cornerRadius: 12 }))
        .toEqual(shapePathFromRect(kind, { x: 0, y: 0, w: 40, h: 40 }, 5));
    }
  });

  it('builds a star as 2n alternating vertices starting at the top', () => {
    const anchors = shapePathFromRect('star', { x: 0, y: 0, w: 100, h: 100 }, 4).subpaths[0]?.anchors ?? [];
    const inner = 50 * VECTOR_STAR_DEFAULT_INNER_RATIO * Math.SQRT1_2;

    expect(anchors).toHaveLength(8);
    expect(anchors[0]?.x).toBeCloseTo(50, 6);
    expect(anchors[0]?.y).toBeCloseTo(0, 6);
    // First inner vertex: halfway round to the next outer point, at half radius.
    expect(anchors[1]?.x).toBeCloseTo(50 + inner, 6);
    expect(anchors[1]?.y).toBeCloseTo(50 - inner, 6);
    expect(anchors[2]?.x).toBeCloseTo(100, 6);
    expect(anchors[2]?.y).toBeCloseTo(50, 6);
    expect(anchors.every((anchor) => anchor.hIn === undefined && anchor.hOut === undefined)).toBe(true);
  });

  it('builds every star on the one shipped inner radius', () => {
    // There is no authored inner-radius knob: the option that used to exist had
    // no caller and repaired out-of-range values instead of refusing them, so
    // its coverage implied a capability that does not ship.
    const anchors = shapePathFromRect('star', { x: 0, y: 0, w: 100, h: 100 }, 4).subpaths[0]?.anchors ?? [];
    const secondVertexRadius = Math.hypot((anchors[1]?.x ?? 0) - 50, (anchors[1]?.y ?? 0) - 50);

    expect(secondVertexRadius).toBeCloseTo(50 * VECTOR_STAR_DEFAULT_INNER_RATIO, 6);
    // The outer vertices still reach the box.
    expect(Math.hypot((anchors[0]?.x ?? 0) - 50, (anchors[0]?.y ?? 0) - 50)).toBeCloseTo(50, 6);
  });

  it('reuses the polygon side clamp for the star point count', () => {
    const pointCount = (sides?: number) => shapePathFromRect('star', { x: 0, y: 0, w: 10, h: 10 }, sides).subpaths[0]?.anchors.length;

    expect(pointCount(undefined)).toBe(VECTOR_POLYGON_DEFAULT_SIDES * 2);
    expect(pointCount(2)).toBe(6);
    expect(pointCount(99)).toBe(24);
  });

  it('stretches a star with its box rather than clipping a circular one', () => {
    const anchors = shapePathFromRect('star', { x: 0, y: 0, w: 200, h: 100 }, 4).subpaths[0]?.anchors ?? [];

    expect(anchors[2]?.x).toBeCloseTo(200, 6);
    expect(anchors[2]?.y).toBeCloseTo(50, 6);
    expect(anchors[0]?.y).toBeCloseTo(0, 6);
  });
});
