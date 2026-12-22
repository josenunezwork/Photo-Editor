import { describe, expect, it } from 'vitest';

import type { Guide } from '@/model/Guide';

import {
  CANVAS_GUIDE_INSTRUCTIONS,
  cropGuides,
  flipGuides,
  guidePositionInBounds,
  layerGuideSnapCandidates,
  nearestGuideSnap,
  normalizeGuide,
  normalizeGuides,
  nudgeGuide,
  rotateGuides90,
  scaleGuides,
  snapRectToGuides,
  shiftGuidesForCanvas,
  snapLayerOffsetToGuides,
  snapPointToGuides,
  snapResizeDeltaToGuides,
} from './guides';

const guides: Guide[] = [
  { id: 'v-1', orientation: 'vertical', position: 100 },
  { id: 'h-1', orientation: 'horizontal', position: 75 },
];

describe('guide normalization and bounds', () => {
  it('clamps finite positions to the document axis', () => {
    expect(normalizeGuide({ id: 'v', orientation: 'vertical', position: 120 }, { width: 100, height: 80 }))
      .toEqual({ id: 'v', orientation: 'vertical', position: 100 });
    expect(normalizeGuide({ id: 'h', orientation: 'horizontal', position: -5 }, { width: 100, height: 80 }))
      .toEqual({ id: 'h', orientation: 'horizontal', position: 0 });
  });

  it('rejects invalid ids, positions, orientations, and bounds', () => {
    expect(normalizeGuide({ id: '', orientation: 'vertical', position: 10 }, { width: 100, height: 80 })).toBeNull();
    expect(normalizeGuide({ id: 'v', orientation: 'vertical', position: Number.NaN }, { width: 100, height: 80 })).toBeNull();
    expect(normalizeGuide(
      { id: 'v', orientation: 'diagonal' as Guide['orientation'], position: 10 },
      { width: 100, height: 80 },
    )).toBeNull();
    expect(normalizeGuide({ id: 'v', orientation: 'vertical', position: 10 }, { width: -1, height: 80 })).toBeNull();
  });

  it('deduplicates ids while preserving source order', () => {
    expect(normalizeGuides([
      { id: 'same', orientation: 'vertical', position: 20 },
      { id: 'same', orientation: 'horizontal', position: 40 },
      { id: 'other', orientation: 'horizontal', position: 50 },
    ], { width: 100, height: 80 })).toEqual([
      { id: 'same', orientation: 'vertical', position: 20 },
      { id: 'other', orientation: 'horizontal', position: 50 },
    ]);
  });

  it('treats document edges as valid guide positions', () => {
    expect(guidePositionInBounds('vertical', 0, { width: 100, height: 80 })).toBe(true);
    expect(guidePositionInBounds('vertical', 100, { width: 100, height: 80 })).toBe(true);
    expect(guidePositionInBounds('horizontal', 81, { width: 100, height: 80 })).toBe(false);
  });
});

describe('guide snapping', () => {
  it('uses a screen-pixel threshold at the current zoom', () => {
    expect(nearestGuideSnap(97, 'vertical', guides, 2, 6)).toMatchObject({
      delta: 3,
      distancePx: 6,
      position: 100,
    });
    expect(nearestGuideSnap(96.9, 'vertical', guides, 2, 6)).toBeNull();
  });

  it('chooses the closest guide of the requested orientation', () => {
    const match = nearestGuideSnap(109, 'vertical', [
      { id: 'far', orientation: 'vertical', position: 100 },
      { id: 'near', orientation: 'vertical', position: 110 },
      { id: 'wrong-axis', orientation: 'horizontal', position: 109 },
    ], 1, 10);

    expect(match?.guide.id).toBe('near');
    expect(match?.delta).toBe(1);
  });

  it('rejects invalid zoom and threshold values', () => {
    expect(nearestGuideSnap(100, 'vertical', guides, 0)).toBeNull();
    expect(nearestGuideSnap(100, 'vertical', guides, 1, -1)).toBeNull();
  });

  it('builds start, center, and end candidates for both axes', () => {
    expect(layerGuideSnapCandidates({ x: 10, y: 20, w: 40, h: 60 }, 'vertical')).toEqual([
      { edge: 'start', position: 10 },
      { edge: 'center', position: 30 },
      { edge: 'end', position: 50 },
    ]);
    expect(layerGuideSnapCandidates({ x: 10, y: 20, w: 40, h: 60 }, 'horizontal')).toEqual([
      { edge: 'start', position: 20 },
      { edge: 'center', position: 50 },
      { edge: 'end', position: 80 },
    ]);
  });

  it('snaps layer edges or centers independently on x and y', () => {
    const result = snapLayerOffsetToGuides(
      { x: 61, y: 40 },
      { w: 40, h: 70 },
      guides,
      1,
      6,
    );

    expect(result.offset).toEqual({ x: 60, y: 40 });
    expect(result.vertical).toMatchObject({ edge: 'end', delta: -1, position: 100 });
    expect(result.horizontal).toMatchObject({ edge: 'center', delta: 0, position: 75 });
  });

  it('leaves the offset unchanged when no edge is within threshold', () => {
    expect(snapLayerOffsetToGuides({ x: 10, y: 10 }, { w: 20, h: 20 }, guides, 1, 3).offset)
      .toEqual({ x: 10, y: 10 });
  });

  it('snaps the displayed bounds of a rotated layer', () => {
    const result = snapLayerOffsetToGuides(
      { x: 41, y: 20 },
      { w: 100, h: 20 },
      guides,
      1,
      6,
      Math.PI / 2,
    );

    expect(result.offset.x).toBeCloseTo(40);
    expect(result.vertical).toMatchObject({ edge: 'end', delta: -1, position: 100 });
  });
});

describe('guide transformations', () => {
  it('scales each guide along its own document axis', () => {
    expect(scaleGuides(guides, { width: 200, height: 100 }, { width: 100, height: 200 })).toEqual([
      { id: 'v-1', orientation: 'vertical', position: 50 },
      { id: 'h-1', orientation: 'horizontal', position: 150 },
    ]);
  });

  it('shifts and drops guides when canvas or crop bounds exclude them', () => {
    expect(shiftGuidesForCanvas(guides, { x: 25, y: -50 }, { width: 200, height: 100 })).toEqual([
      { id: 'v-1', orientation: 'vertical', position: 125 },
      { id: 'h-1', orientation: 'horizontal', position: 25 },
    ]);
    expect(cropGuides(guides, { x: 90, y: 0, w: 30, h: 50 })).toEqual([
      { id: 'v-1', orientation: 'vertical', position: 10 },
    ]);
  });

  it('mirrors only guides perpendicular to the flipped axis', () => {
    expect(flipGuides(guides, 'horizontal', { width: 300, height: 200 })).toEqual([
      { id: 'v-1', orientation: 'vertical', position: 200 },
      { id: 'h-1', orientation: 'horizontal', position: 75 },
    ]);
    expect(flipGuides(guides, 'vertical', { width: 300, height: 200 })).toEqual([
      { id: 'v-1', orientation: 'vertical', position: 100 },
      { id: 'h-1', orientation: 'horizontal', position: 125 },
    ]);
  });

  it('swaps orientation and transforms coordinates for 90-degree rotation', () => {
    expect(rotateGuides90(guides, true, { width: 300, height: 200 })).toEqual([
      { id: 'v-1', orientation: 'horizontal', position: 100 },
      { id: 'h-1', orientation: 'vertical', position: 125 },
    ]);
    expect(rotateGuides90(guides, false, { width: 300, height: 200 })).toEqual([
      { id: 'v-1', orientation: 'horizontal', position: 200 },
      { id: 'h-1', orientation: 'vertical', position: 75 },
    ]);
  });
});

describe('CANVAS_GUIDE_INSTRUCTIONS', () => {
  it('states every gesture the canvas workspace offers, in one sentence per gesture', () => {
    expect(CANVAS_GUIDE_INSTRUCTIONS).toBe(
      'When rulers and guides are visible, drag from the top ruler for a horizontal guide or the left ruler for a vertical guide. Use the Move tool to drag an existing guide, or double-click it to type a position. Focus a guide to nudge it with arrow keys, hold Shift to move 10 pixels, or press Delete to remove it. Hold Alt while moving a layer or a guide to turn off snapping.',
    );
  });

  it('describes only the editor, so a surface without rulers must not render it', () => {
    // Every claim here is false on the Project Hub, which shares the described
    // <section>: the sentence names a ruler, a guide, the Move tool and a layer.
    for (const editorOnlyTerm of ['ruler', 'guide', 'Move tool', 'layer']) {
      expect(CANVAS_GUIDE_INSTRUCTIONS).toContain(editorOnlyTerm);
    }
  });
});

describe('snapRectToGuides', () => {
  const vertical = (position: number): Guide => ({ id: 'v' + position.toString(), orientation: 'vertical', position });
  const horizontal = (position: number): Guide => ({ id: 'h' + position.toString(), orientation: 'horizontal', position });
  const rect = { x: 98, y: 50, w: 60, h: 40 };

  it('snaps the left edge, the centre or the right edge of a box to a vertical guide', () => {
    expect(snapRectToGuides(rect, [vertical(100)], 1).dx).toBe(2);
    expect(snapRectToGuides(rect, [vertical(130)], 1).dx).toBe(2);
    expect(snapRectToGuides(rect, [vertical(160)], 1).dx).toBe(2);
  });

  it('snaps each axis on its own and leaves a far box alone', () => {
    expect(snapRectToGuides(rect, [vertical(97), horizontal(91)], 1)).toMatchObject({
      dx: -1, dy: 1, vertical: { edge: 'start', position: 97 }, horizontal: { edge: 'end', position: 91 },
    });
    expect(snapRectToGuides(rect, [vertical(300)], 1)).toEqual({ dx: 0, dy: 0, horizontal: null, vertical: null });
  });
});

describe('snapping a dragged corner or edge', () => {
  it('snaps each axis on its own, by screen distance', () => {
    expect(snapPointToGuides({ x: 104, y: 60 }, guides, 1)).toEqual({ x: 100, y: 60 });
    expect(snapPointToGuides({ x: 60, y: 71 }, guides, 1)).toEqual({ x: 60, y: 75 });
    expect(snapPointToGuides({ x: 104, y: 71 }, guides, 2)).toEqual({ x: 104, y: 71 });
    expect(snapPointToGuides({ x: 150, y: 20 }, guides, 0.1)).toEqual({ x: 100, y: 75 });
    expect(snapPointToGuides({ x: 104, y: 71 }, [], 1)).toEqual({ x: 104, y: 71 });
  });

  it.each([
    ['nw', { dx: 10, dy: 15 }],
    ['n', { dx: 7, dy: 15 }],
    ['w', { dx: 10, dy: 12 }],
  ] as const)('%s moves only its own edges onto the guides', (handle, expected) => {
    // The left edge arrives at 97 and the top edge at 72.
    expect(snapResizeDeltaToGuides({ x: 90, y: 60, w: 200, h: 200 }, 7, 12, handle, guides, 1)).toEqual(expected);
  });

  it.each([
    ['se', { dx: 10, dy: 15 }],
    ['s', { dx: 7, dy: 15 }],
    ['e', { dx: 10, dy: 12 }],
  ] as const)('%s moves only its own edges onto the guides', (handle, expected) => {
    // The right edge arrives at 97 and the bottom edge at 72.
    expect(snapResizeDeltaToGuides({ x: 40, y: 20, w: 50, h: 40 }, 7, 12, handle, guides, 1)).toEqual(expected);
  });

  it.each([
    ['ne', { x: 40, y: 60, w: 50, h: 200 }],
    ['sw', { x: 90, y: 20, w: 200, h: 40 }],
  ] as const)('%s snaps its two edges, and neither past the threshold', (handle, rect) => {
    expect(snapResizeDeltaToGuides(rect, 7, 12, handle, guides, 1)).toEqual({ dx: 10, dy: 15 });
    expect(snapResizeDeltaToGuides(rect, 7, 12, handle, guides, 4)).toEqual({ dx: 7, dy: 12 });
  });
});

describe('nudgeGuide', () => {
  const photo = { width: 400, height: 300 };
  const at = (position: number): Guide[] => [{ id: 'v', orientation: 'vertical', position }, guides[1]];

  it('moves only that guide and stops at either edge', () => {
    expect(nudgeGuide(at(100), 'v', 1, photo)).toEqual(at(101));
    expect(nudgeGuide(at(5), 'v', -10, photo)).toEqual(at(0));
    expect(nudgeGuide(at(396), 'v', 10, photo)).toEqual(at(400));
  });

  it('returns null at the edge or for a guide that is gone', () => {
    expect(nudgeGuide(at(0), 'v', -1, photo)).toBeNull();
    expect(nudgeGuide(at(400), 'v', 10, photo)).toBeNull();
    expect(nudgeGuide(at(100), 'missing', 1, photo)).toBeNull();
  });
});
