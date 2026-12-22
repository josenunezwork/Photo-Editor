import { describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { heldPlacementLines, placementSnapLines, snapPlacementPoint } from './placementSnap';

const guided = { ...createBlankDocument(200, 101, 'Snap'), guides: [{ id: 'g', orientation: 'vertical' as const, position: 60 }] };

describe('placementSnap', () => {
  it('rounds to whole pixels away from every line', () => {
    expect(snapPlacementPoint({ x: 33.4, y: 20.6 }, placementSnapLines(guided, { showGuides: true, snapToGuides: true }), 1)).toEqual({ x: 33, y: 21 });
  });

  it('lands on a guide and on the canvas centre, within a reach that is fixed on screen', () => {
    const lines = placementSnapLines(guided, { showGuides: true, snapToGuides: true });
    expect(snapPlacementPoint({ x: 62.2, y: 48.4 }, lines, 1)).toEqual({ x: 60, y: 51 });
    expect(snapPlacementPoint({ x: 62.2, y: 48.4 }, lines, 8)).toEqual({ x: 62, y: 48 });
  });

  it('ignores hidden guides, and everything while snapping is off', () => {
    const at = { x: 61, y: 3 };
    expect(snapPlacementPoint(at, placementSnapLines(guided, { showGuides: false, snapToGuides: true }), 1)).toEqual({ x: 61, y: 0 });
    expect(snapPlacementPoint(at, placementSnapLines(guided, { showGuides: true, snapToGuides: false }), 1)).toEqual(at);
  });

  it('shows the lines a box sits on, and for a Line only those at the dragged end', () => {
    const lines = placementSnapLines(guided, { showGuides: true, snapToGuides: true });
    expect(heldPlacementLines('rect', { x: 60, y: 10, w: 13, h: 13 }, lines).map(({ axis, position }) => [axis, position])).toEqual([['x', 60]]);
    // The middle of the page meets the box's middle only because both its edges already meet the page's.
    expect(heldPlacementLines('rect', { x: 0, y: 10, w: 200, h: 13 }, lines).map(({ position }) => position)).toEqual([0, 200]);
    expect(heldPlacementLines('line', { x: 60, y: 10, w: 13, h: 13 }, lines)).toEqual([]);
    expect(heldPlacementLines('line', { x: 73, y: 23, w: -13, h: -13 }, lines)).toHaveLength(1);
  });
});
