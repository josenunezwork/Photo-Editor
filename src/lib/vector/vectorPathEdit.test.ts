/**
 * The correctness proof for IMP33.
 *
 * The surface that drives these functions — pointer capture, canvas overlay drawing — cannot be
 * exercised in this repo's node harness. So everything that can be wrong about an anchor edit is
 * decided here instead: geometry, degeneracy, immutability, and the sentinel guard.
 */
import { describe, expect, it } from 'vitest';

import { createRasterLayer } from '@/model/Layer';
import { validateVectorContent, type VectorContent } from '@/model/VectorContent';

import {
  anchorAt,
  deleteVectorAnchor,
  deleteVectorShapeOrSubpath,
  isReasonablePoint,
  moveVectorAnchor,
  moveVectorHandle,
  moveVectorShapeToAnchor,
  reconcileAnchorRef,
} from './vectorPathEdit';
import { continuedPenDraft, continuedVectorContent, insertVectorAnchor } from './penOnPath';
import { convertVectorAnchor, vectorSelectionSummary } from './vectorAnchorEdit';

function content(closed: boolean, anchors: { x: number; y: number; hIn?: { x: number; y: number }; hOut?: { x: number; y: number } }[]): VectorContent {
  return {
    shapes: [{
      id: 'shape-1',
      path: { subpaths: [{ closed, anchors }] },
      fill: { color: '#ff0000', alpha: 1, enabled: true },
      stroke: { color: '#00ff00', alpha: 1, width: 2, enabled: false },
    }],
  };
}

const SQUARE = content(true, [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
]);

const REF = { shapeIndex: 0, subpathIndex: 0, anchorIndex: 1 };

describe('moveVectorAnchor', () => {
  it('carries the handles with the anchor', () => {
    // Handles are absolute, not relative. Moving only the anchor would reshape both adjacent
    // segments — the classic "why did my curve explode".
    const smooth = content(false, [
      { x: 0, y: 0 },
      { x: 50, y: 50, hIn: { x: 40, y: 50 }, hOut: { x: 60, y: 50 } },
      { x: 100, y: 0 },
    ]);
    const moved = moveVectorAnchor(smooth, REF, { x: 55, y: 70 });
    const anchor = anchorAt(moved, REF);

    expect(anchor).toMatchObject({ x: 55, y: 70 });
    expect(anchor?.hIn).toEqual({ x: 45, y: 70 });
    expect(anchor?.hOut).toEqual({ x: 65, y: 70 });
  });

  it('refuses the off-quad sentinel rather than persisting it', () => {
    // documentToLayerPoint returns ±1e9 when the perspective inverse fails, and
    // validateVectorContent accepts it as finite. Without this the shape silently relocates.
    expect(moveVectorAnchor(SQUARE, REF, { x: -1e9, y: -1e9 })).toBe(SQUARE);
    expect(moveVectorAnchor(SQUARE, REF, { x: Number.NaN, y: 0 })).toBe(SQUARE);
    expect(isReasonablePoint({ x: -1e9, y: 0 })).toBe(false);
  });

  it('is a no-op for an unchanged position and an unknown ref', () => {
    expect(moveVectorAnchor(SQUARE, REF, { x: 100, y: 0 })).toBe(SQUARE);
    expect(moveVectorAnchor(SQUARE, { ...REF, anchorIndex: 99 }, { x: 5, y: 5 })).toBe(SQUARE);
  });
});

describe('moveVectorHandle', () => {
  const smooth = content(false, [
    { x: 0, y: 0 },
    { x: 50, y: 50, hIn: { x: 30, y: 50 }, hOut: { x: 70, y: 50 } },
    { x: 100, y: 0 },
  ]);

  it('mirrors the opposite handle through the anchor, preserving its own length', () => {
    // Direction mirrors; length does not. Shortening one side of a smooth point must not silently
    // rescale the other.
    const next = moveVectorHandle(smooth, REF, 'hOut', { x: 50, y: 90 }, false);
    const anchor = anchorAt(next, REF);

    expect(anchor?.hOut).toEqual({ x: 50, y: 90 });
    expect(anchor?.hIn?.x).toBeCloseTo(50, 6);
    expect(anchor?.hIn?.y).toBeCloseTo(30, 6); // original hIn length 20, now pointing up
  });

  it('leaves the opposite handle alone when the tangent is broken', () => {
    const next = moveVectorHandle(smooth, REF, 'hOut', { x: 50, y: 90 }, true);
    expect(anchorAt(next, REF)?.hIn).toEqual({ x: 30, y: 50 });
  });

  it('does not divide by zero when a handle is dragged onto its anchor', () => {
    const next = moveVectorHandle(smooth, REF, 'hOut', { x: 50, y: 50 }, false);
    expect(anchorAt(next, REF)?.hIn).toEqual({ x: 30, y: 50 });
  });
});

describe('convertVectorAnchor', () => {
  it('round-trips corner -> smooth -> corner', () => {
    const smooth = convertVectorAnchor(SQUARE, REF);
    expect(anchorAt(smooth, REF)?.hIn).toBeDefined();

    const corner = convertVectorAnchor(smooth, REF);
    expect(anchorAt(corner, REF)?.hIn).toBeUndefined();
    expect(anchorAt(corner, REF)?.hOut).toBeUndefined();
    expect(anchorAt(corner, REF)).toMatchObject({ x: 100, y: 0 });
  });

  it('wraps around a closed subpath to find both neighbours', () => {
    const first = { shapeIndex: 0, subpathIndex: 0, anchorIndex: 0 };
    const smooth = convertVectorAnchor(SQUARE, first);
    const anchor = anchorAt(smooth, first);
    // The neighbours of anchor 0 are (0, 100) before it and (100, 0) after it, so the tangent is (100, -100) / 3.
    expect(anchor?.hIn?.x).toBeCloseTo(-100 / 3);
    expect(anchor?.hIn?.y).toBeCloseTo(100 / 3);
    expect(anchor?.hOut?.x).toBeCloseTo(100 / 3);
    expect(anchor?.hOut?.y).toBeCloseTo(-100 / 3);
  });

  it('still converts an endpoint of an open subpath', () => {
    const open = content(false, [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }]);
    const endpoint = { shapeIndex: 0, subpathIndex: 0, anchorIndex: 0 };
    expect(anchorAt(convertVectorAnchor(open, endpoint), endpoint)?.hOut).toBeDefined();
  });
});

describe('deleteVectorAnchor', () => {
  it('removes an anchor when the subpath can spare it', () => {
    const next = deleteVectorAnchor(SQUARE, REF);
    expect(next?.shapes[0].path.subpaths[0].anchors).toHaveLength(3);
    expect(anchorAt(next as VectorContent, REF)).toMatchObject({ x: 100, y: 100 });
  });

  it('refuses below the drawable minimum rather than leaving a degenerate subpath', () => {
    // validateVectorContent would happily persist a 2-anchor closed subpath or a 1-anchor open one;
    // the layer then renders as nothing with no explanation anywhere.
    const triangle = content(true, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }]);
    expect(deleteVectorAnchor(triangle, REF)).toBeNull();

    const line = content(false, [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    expect(deleteVectorAnchor(line, REF)).toBeNull();
  });

  it('refuses an unknown ref', () => {
    expect(deleteVectorAnchor(SQUARE, { ...REF, shapeIndex: 9 })).toBeNull();
  });
});

describe('deleteVectorShapeOrSubpath and moveVectorShapeToAnchor', () => {
  const twoShapes: VectorContent = {
    shapes: [
      { ...SQUARE.shapes[0]!, id: 'line-a' },
      {
        ...SQUARE.shapes[0]!,
        id: 'line-b',
        path: { subpaths: [{ closed: false, anchors: [{ x: 20, y: 20 }, { x: 40, y: 20 }] }] },
      },
    ],
  };

  it('removes a selected shape when multiple shapes exist and refuses on the sole remaining subpath', () => {
    const afterDelete = deleteVectorShapeOrSubpath(twoShapes, { shapeIndex: 1, subpathIndex: 0, anchorIndex: 0 });
    expect(afterDelete?.shapes).toHaveLength(1);
    expect(afterDelete?.shapes[0]?.id).toBe('line-a');
    expect(validateVectorContent(afterDelete)).not.toBeNull();
    expect(deleteVectorShapeOrSubpath(afterDelete!, REF)).toBeNull();
  });

  it('moves every anchor and handle of the selected shape together', () => {
    const moved = moveVectorShapeToAnchor(twoShapes, { shapeIndex: 1, subpathIndex: 0, anchorIndex: 0 }, { x: 35, y: 50 });
    expect(moved.shapes[1]?.path.subpaths[0]?.anchors).toEqual([
      { x: 35, y: 50 },
      { x: 55, y: 50 },
    ]);
    expect(moved.shapes[0]).toBe(twoShapes.shapes[0]);
  });
});

describe('every operation produces content the store will accept', () => {
  // The store validates all-or-nothing and silently no-ops on rejection, so an edit that fails
  // validation would simply vanish with no feedback. This is the assertion that catches it.
  const cases: [string, VectorContent | null][] = [
    ['move anchor', moveVectorAnchor(SQUARE, REF, { x: 120, y: 15 })],
    ['move handle', moveVectorHandle(convertVectorAnchor(SQUARE, REF), REF, 'hOut', { x: 130, y: 20 }, false)],
    ['break tangent', moveVectorHandle(convertVectorAnchor(SQUARE, REF), REF, 'hIn', { x: 80, y: 20 }, true)],
    ['convert', convertVectorAnchor(SQUARE, REF)],
    ['delete', deleteVectorAnchor(SQUARE, REF)],
  ];

  it.each(cases)('%s survives validateVectorContent', (_name, result) => {
    expect(result).not.toBeNull();
    expect(validateVectorContent(result)).not.toBeNull();
  });
});

describe('immutability', () => {
  it('never mutates its input', () => {
    const frozen = Object.freeze({
      shapes: [Object.freeze({
        id: 'shape-1',
        path: Object.freeze({ subpaths: [Object.freeze({ closed: true, anchors: Object.freeze([
          Object.freeze({ x: 0, y: 0 }), Object.freeze({ x: 10, y: 0 }),
          Object.freeze({ x: 10, y: 10 }), Object.freeze({ x: 0, y: 10 }),
        ]) as unknown as { x: number; y: number }[] })] }),
        fill: Object.freeze({ color: '#ff0000', alpha: 1, enabled: true }),
        stroke: Object.freeze({ color: '#00ff00', alpha: 1, width: 2, enabled: false }),
      })],
    }) as VectorContent;

    expect(() => moveVectorAnchor(frozen, REF, { x: 20, y: 5 })).not.toThrow();
    expect(() => convertVectorAnchor(frozen, REF)).not.toThrow();
    expect(() => deleteVectorAnchor(frozen, REF)).not.toThrow();
    expect(frozen.shapes[0].path.subpaths[0].anchors[1]).toEqual({ x: 10, y: 0 });
  });
});

describe('selection bookkeeping', () => {
  it('summarises the selected anchor and its kind', () => {
    expect(vectorSelectionSummary(SQUARE, null)).toBe('4 anchors · none selected');
    expect(vectorSelectionSummary(SQUARE, REF)).toBe('Anchor 2 of 4 · corner');
    expect(vectorSelectionSummary(convertVectorAnchor(SQUARE, REF), REF)).toBe('Anchor 2 of 4 · smooth');
  });

  it('words a stale ref like no selection, including the singular', () => {
    const single = content(false, [{ x: 0, y: 0 }]);
    const stale = { shapeIndex: 0, subpathIndex: 0, anchorIndex: 5 };

    expect(vectorSelectionSummary(single, null)).toBe('1 anchor · none selected');
    expect(vectorSelectionSummary(single, stale)).toBe('1 anchor · none selected');
    expect(vectorSelectionSummary(SQUARE, stale)).toBe('4 anchors · none selected');
  });

  it('uses one global ordinal across subpaths', () => {
    const content: VectorContent = {
      shapes: [{
        ...SQUARE.shapes[0]!,
        path: {
          subpaths: [
            SQUARE.shapes[0]!.path.subpaths[0]!,
            SQUARE.shapes[0]!.path.subpaths[0]!,
          ],
        },
      }],
    };

    expect(vectorSelectionSummary(content, { shapeIndex: 0, subpathIndex: 1, anchorIndex: 0 }))
      .toBe('Anchor 5 of 8 · corner');
  });

  it('drops a ref the content no longer contains', () => {
    // Indices are positional, so a structural edit can leave the selection pointing at a different
    // anchor than the highlighted one. Returning null is what stops the next gesture editing it.
    const shorter = deleteVectorAnchor(SQUARE, REF) as VectorContent;
    expect(reconcileAnchorRef(shorter, { ...REF, anchorIndex: 3 })).toBeNull();
    expect(reconcileAnchorRef(shorter, REF)).toEqual(REF);
    expect(reconcileAnchorRef(SQUARE, null)).toBeNull();
  });
});

describe('the Pen on a drawn path', () => {
  it('leaves a handle broken from its pair alone when it is dragged again', () => {
    const broken = content(false, [{ x: 0, y: 0 }, { x: 50, y: 50, hIn: { x: 40, y: 50 }, hOut: { x: 50, y: 90 } }, { x: 100, y: 0 }]);
    const moved = anchorAt(moveVectorHandle(broken, REF, 'hOut', { x: 90, y: 90 }, false), REF);
    expect(moved).toMatchObject({ hIn: { x: 40, y: 50 }, hOut: { x: 90, y: 90 } });
  });

  it('goes on from the first point, keeps every older point as stored, and adds a point without moving the outline', () => {
    const drawn = content(false, [{ x: 0.1, y: 0 }, { x: 50, y: 60, hIn: { x: 30, y: 60 }, hOut: { x: 70, y: 60 } }, { x: 100, y: 0 }]);
    const layer = { ...createRasterLayer({ name: 'Path', width: 200, height: 200 }), offset: { x: 7.3, y: 11 }, rotation: 0.4, vector: drawn };
    const before = drawn.shapes[0]!.path.subpaths[0]!.anchors;
    const { anchors, continues } = continuedPenDraft(layer, { ...REF, anchorIndex: 0 })!;
    expect(continuedVectorContent(layer, continues, null, anchors)).toBe(drawn);

    const next = continuedVectorContent(layer, continues, null, [...anchors, { x: 7.3, y: 11 }])!.shapes[0]!.path.subpaths[0]!.anchors;
    expect(next).toHaveLength(4);
    expect(next.slice(1)).toEqual(before);

    const added = insertVectorAnchor(drawn, { ...REF, anchorIndex: 0 }, 0.5).shapes[0]!.path.subpaths[0]!.anchors;
    expect(added[1]!.x).toBeCloseTo((4 * 0.1 + 3 * 30 + 50) / 8, 9);
    expect(added[1]!.y).toBeCloseTo((3 * 60 + 60) / 8, 9);
    expect(added[2]).toMatchObject({ x: 50, y: 60, hOut: { x: 70, y: 60 } });
  });
});
