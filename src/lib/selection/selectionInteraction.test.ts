import { describe, expect, it } from 'vitest';
import {
  beginLassoSelectionGesture,
  beginMarqueeSelectionGesture,
  combineModeWithSelection,
  effectiveLassoCombineMode,
  resolvePolygonAngleLock,
  selectionGestureCombineMode,
  snapPointToAngle,
  resolveMarqueeDragConstraints,
  resolveModifierCombineMode,
  selectionBoundsFromPoints,
  selectionCursorClass,
  stepMarqueeDrag,
} from './selectionInteraction';

describe('selectionInteraction', () => {
  it('maps Shift, Alt, and Shift+Alt to add, subtract, and intersect combine modes', () => {
    expect(resolveModifierCombineMode({ shiftKey: false, altKey: false }, 'replace')).toBe('replace');
    expect(resolveModifierCombineMode({ shiftKey: true, altKey: false }, 'replace')).toBe('add');
    expect(resolveModifierCombineMode({ shiftKey: false, altKey: true }, 'replace')).toBe('subtract');
    expect(resolveModifierCombineMode({ shiftKey: true, altKey: true }, 'replace')).toBe('intersect');
    expect(resolveModifierCombineMode({ shiftKey: false, altKey: false }, 'subtract')).toBe('subtract');
  });

  it('consumes initial Shift/Alt on marquee press for boolean combine when a selection exists, then unlocks constraints after release', () => {
    const initial = beginMarqueeSelectionGesture({
      pointerId: 1,
      shiftKey: true,
      altKey: false,
      defaultMode: 'replace',
      hasActiveSelection: true,
    });
    expect(initial.gesture.latchedMode).toBe('add');
    expect(initial.constrainAspect).toBe(false);
    expect(initial.fromCenter).toBe(false);

    // Still holding initial Shift: keeps add mode without forcing a square.
    expect(resolveMarqueeDragConstraints(initial.gesture, { shiftKey: true, altKey: false })).toEqual({
      constrainAspect: false,
      fromCenter: false,
    });

    // Releasing Shift unlocks mid-drag aspect/center constraints while retaining latched add mode.
    expect(resolveMarqueeDragConstraints(initial.gesture, { shiftKey: false, altKey: false })).toEqual({
      constrainAspect: false,
      fromCenter: false,
    });
    expect(resolveMarqueeDragConstraints(initial.gesture, { shiftKey: true, altKey: false })).toEqual({
      constrainAspect: true,
      fromCenter: false,
    });
    expect(initial.gesture.latchedMode).toBe('add');
  });

  it('repositions a marquee cleanly while Space is held and resumes resizing without jumping on release', () => {
    const drawn = stepMarqueeDrag({
      start: { x: 100, y: 120 },
      current: { x: 100, y: 120 },
      rect: { x: 100, y: 120, w: 0, h: 0 },
      dragKind: 'draw',
      dragStart: { x: 100, y: 120 },
      baseRect: { x: 100, y: 120, w: 0, h: 0 },
      nextDocPoint: { x: 240, y: 210 },
      spacePressed: false,
      constrainAspect: false,
      fromCenter: false,
    });
    expect(drawn.rect).toEqual({ x: 100, y: 120, w: 140, h: 90 });

    const moved = stepMarqueeDrag({
      ...drawn,
      dragKind: 'draw',
      nextDocPoint: { x: 300, y: 250 },
      spacePressed: true,
      constrainAspect: false,
      fromCenter: false,
    });
    expect(moved.start).toEqual({ x: 160, y: 160 });
    expect(moved.rect).toEqual({ x: 160, y: 160, w: 140, h: 90 });

    const resizedAfterSpace = stepMarqueeDrag({
      ...moved,
      dragKind: 'draw',
      nextDocPoint: { x: 320, y: 280 },
      spacePressed: false,
      constrainAspect: false,
      fromCenter: false,
    });
    expect(resizedAfterSpace.rect).toEqual({ x: 160, y: 160, w: 160, h: 120 });
  });

  it('updates selection cursor classes mid-drag for Space, Shift, Alt, and Shift+Alt', () => {
    const freshMarquee = beginMarqueeSelectionGesture({
      pointerId: 1,
      shiftKey: false,
      altKey: false,
      defaultMode: 'replace',
      hasActiveSelection: false,
    }).gesture;

    expect(selectionCursorClass({
      activeTool: 'marquee',
      defaultMode: 'replace',
      hasActiveSelection: false,
      shiftKey: false,
      altKey: false,
      spacePressed: false,
      interactionType: 'marquee',
      marqueeGesture: freshMarquee,
    })).toBe('cursor-crosshair');

    expect(selectionCursorClass({
      activeTool: 'marquee',
      defaultMode: 'replace',
      hasActiveSelection: false,
      shiftKey: false,
      altKey: false,
      spacePressed: true,
      interactionType: 'marquee',
      marqueeGesture: freshMarquee,
    })).toBe('cursor-crop-move');

    expect(selectionCursorClass({
      activeTool: 'marquee',
      defaultMode: 'replace',
      hasActiveSelection: false,
      shiftKey: true,
      altKey: false,
      spacePressed: false,
      interactionType: 'marquee',
      marqueeGesture: freshMarquee,
    })).toBe('cursor-select-constrain');

    const lassoGesture = beginLassoSelectionGesture(2, false, false, 'replace', true);
    expect(effectiveLassoCombineMode(lassoGesture, { shiftKey: true, altKey: false }, 'replace')).toBe('add');
    expect(selectionCursorClass({
      activeTool: 'lasso',
      defaultMode: 'replace',
      hasActiveSelection: true,
      shiftKey: true,
      altKey: false,
      spacePressed: false,
      interactionType: 'lasso',
      lassoMode: 'freehand',
      lassoGesture,
    })).toBe('cursor-select-add');

    expect(selectionCursorClass({
      activeTool: 'lasso',
      defaultMode: 'replace',
      hasActiveSelection: true,
      shiftKey: true,
      altKey: true,
      spacePressed: false,
      interactionType: 'lasso',
      lassoMode: 'freehand',
      lassoGesture,
    })).toBe('cursor-select-intersect');

    // A Polygon Lasso keeps the mode of its first click; Shift straightens edges.
    expect(selectionCursorClass({
      activeTool: 'lasso',
      defaultMode: 'replace',
      hasActiveSelection: true,
      shiftKey: true,
      altKey: false,
      spacePressed: false,
      interactionType: 'lasso',
      lassoMode: 'polygon',
      lassoGesture,
    })).toBe('cursor-select-constrain');
  });

  it('starts a new selection in every mode while nothing is selected', () => {
    expect(combineModeWithSelection('subtract', false)).toBe('replace');
    expect(combineModeWithSelection('subtract', true)).toBe('subtract');
    expect(beginLassoSelectionGesture(1, false, true, 'replace', false).latchedMode).toBe('replace');
    expect(beginMarqueeSelectionGesture({
      pointerId: 1, shiftKey: false, altKey: false, defaultMode: 'subtract', hasActiveSelection: false,
    }).gesture.latchedMode).toBe('replace');
    for (const activeTool of ['marquee', 'lasso', 'magneticLasso', 'wand']) {
      expect(selectionCursorClass({
        activeTool, defaultMode: 'subtract', hasActiveSelection: false, shiftKey: false, altKey: false,
        spacePressed: false, interactionType: null,
      }), activeTool).toBe('cursor-crosshair');
    }
  });

  it('keeps the mode of the first click through a Polygon or Magnetic Lasso trace, where Shift snaps to 45°', () => {
    const plain = beginLassoSelectionGesture(null, false, false, 'replace', true);
    const view = {
      defaultMode: 'replace', hasActiveSelection: true, shiftKey: true, altKey: false, spacePressed: false, lassoGesture: plain,
    } as const;
    expect(selectionGestureCombineMode({ ...view, activeTool: 'lasso', interactionType: 'lasso', lassoMode: 'polygon' })).toBe('replace');
    expect(selectionGestureCombineMode({ ...view, activeTool: 'magneticLasso', interactionType: 'magneticLasso' })).toBe('replace');
    expect(selectionCursorClass({ ...view, activeTool: 'lasso', interactionType: 'lasso', lassoMode: 'polygon' })).toBe('cursor-select-constrain');

    const added = beginLassoSelectionGesture(null, true, false, 'replace', true);
    expect(resolvePolygonAngleLock(added, true)).toBe(false);
    expect(resolvePolygonAngleLock(added, false)).toBe(false);
    expect(resolvePolygonAngleLock(added, true)).toBe(true);
    expect(added.latchedMode).toBe('add');
  });

  it('snaps a point to the nearest 45° line through the last corner', () => {
    expect(snapPointToAngle({ x: 10, y: 10 }, { x: 50, y: 14 })).toEqual({ x: 50, y: 10 });
    const diagonal = snapPointToAngle({ x: 0, y: 0 }, { x: 40, y: 30 });
    expect(diagonal.x).toBeCloseTo(35);
    expect(diagonal.y).toBeCloseTo(35);
    expect(snapPointToAngle({ x: 5, y: 5 }, { x: 5, y: 5 })).toEqual({ x: 5, y: 5 });
  });

  it('computes live bounding boxes for lasso point traces', () => {
    expect(selectionBoundsFromPoints([])).toBeNull();
    expect(selectionBoundsFromPoints([{ x: 10, y: 20 }, { x: 45, y: 5 }], { x: 8, y: 32 })).toEqual({
      x: 8,
      y: 5,
      w: 37,
      h: 27,
    });
  });
});
