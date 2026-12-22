import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';


/**
 * Invariants about the canvas's own chrome, pinned on source: the controls live
 * inside CanvasView's render and its overlay rAF, which need a live GL context,
 * a measured canvas and a pointer, so no jsdom render reaches them.
 *
 * 1. One glyph, one meaning. `Scan` means "fit the selection in view" in the
 *    selection HUD and in the Navigator's Selection button; wearing it on
 *    Actual size made the same picture mean two opposite things a few pixels
 *    apart in one viewport.
 * 2. A guide's hit strip is a transparent, keyboard-focusable button that owns
 *    Arrow, Shift+Arrow, Delete and Escape once focused. It must show where
 *    that focus went, and the guide it selects must be visibly thicker.
 */
const CANVAS_VIEW = readFileSync(fileURLToPath(new URL('./CanvasView.tsx', import.meta.url)), 'utf8');
/**
 * The view bar moved to its own component on 2026-09-15 (ADR 0068 §4), so the
 * describe below reads that file. Crop reads its strip satellite and CanvasView
 * wiring; guide behavior remains in CanvasView.
 */
const CANVAS_VIEW_BAR = readFileSync(fileURLToPath(new URL('./overlay/CanvasViewBar.tsx', import.meta.url)), 'utf8');


function bottomControlsBar(): string {
  const start = CANVAS_VIEW_BAR.indexOf('\n      data-canvas-bottom-controls="true"');
  expect(start).toBeGreaterThan(-1);
  // The component's single returned element ends the file.
  const end = CANVAS_VIEW_BAR.indexOf('\n  );', start);
  expect(end).toBeGreaterThan(start);

  return CANVAS_VIEW_BAR.slice(start, end);
}


describe('display loss', () => {
  it('ignores canvas presses while the display is lost, restoring or failed', () => {
    const start = CANVAS_VIEW.indexOf('const handleCanvasPointerDown = useCallback(');
    const guard = CANVAS_VIEW.indexOf('if (canvasPressIsBlockedByDisplay(engineError !== null, contextRestorePendingRef.current)) {', start);
    const forward = CANVAS_VIEW.indexOf('onPointerDown(event);', start);
    expect(start).toBeGreaterThan(-1);
    // The guard sits before every branch that can reach a tool, so a press on
    // the blank surface cannot move, paint or pick anything.
    expect(guard).toBeGreaterThan(start);
    expect(guard).toBeLessThan(CANVAS_VIEW.indexOf('shouldEvaluatePixelProvenance(', start));
    expect(guard).toBeLessThan(forward);
    // A Keep's presentation hold shows a frozen draft frame: a press then must not reach a tool either.
    const held = CANVAS_VIEW.indexOf('if (canvasPresentationHeld()) {', start);
    expect(held).toBeGreaterThan(guard);
    expect(held).toBeLessThan(CANVAS_VIEW.indexOf('shouldEvaluatePixelProvenance(', start));
    expect(held).toBeLessThan(forward);
  });

  it('loads every lazy canvas surface through the retryable boundary', () => {
    expect(CANVAS_VIEW).not.toMatch(/=\s*lazy\(/u);
    expect(CANVAS_VIEW).toContain('const SubjectPartsReview = retryableSurface(');
  });
});


function selectionHud(): string {
  const start = CANVAS_VIEW.indexOf('{document && (selectionBounds || selectionIsEmpty) && !transformingSelection ? (');
  expect(start).toBeGreaterThan(-1);
  const end = CANVAS_VIEW.indexOf('<SelectionRefinementMount workflow={selectionRefinement} />', start);
  expect(end).toBeGreaterThan(start);

  return CANVAS_VIEW.slice(start, end);
}

describe('selection HUD recovery and input boundary', () => {
  it('keeps an empty mask visible and offers only recovery actions', () => {
    const hud = selectionHud();

    expect(CANVAS_VIEW).toContain('const selectionIsEmpty = Boolean(document?.selection) && selectionBounds === null;');
    expect(hud).toContain("data-selection-hud={selectionIsEmpty ? 'empty' : 'active'}");
    expect(hud).toContain("role={selectionIsEmpty ? 'status' : undefined}");
    expect(hud).toContain('selectionHudEmptySummary()');
    expect(hud).toContain('{selectionBounds ? (');
    expect(hud).toContain("selectionHudActionLabel('fit')");
    expect(hud).toContain("selectionHudActionLabel('deselect')");
    expect(hud).toContain("selectionHudActionLabel('invert')");
    expect(hud).toContain("selectionHudActionLabel('copy')");
    expect(hud).toContain("copyCompositeToClipboard(undefined, 'selection')");
  });

  it('stops selection HUD presses before the canvas tool handler', () => {
    const hud = selectionHud();

    expect(hud).toContain('onPointerDown={(event) => event.stopPropagation()}');
  });
});

describe('canvas chrome scroll boundaries', () => {
  it('keeps native scroll inside the view bar instead of forwarding it to canvas zoom', () => {
    const bar = bottomControlsBar();

    expect(bar).toContain('onWheel={(event) => event.stopPropagation()}');
  });
});
