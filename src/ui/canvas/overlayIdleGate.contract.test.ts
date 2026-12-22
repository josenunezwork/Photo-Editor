import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { ANTS_COMMITTED_STEP_MS, antsDashStep, overlayRepaintIsRedundant, type OverlayLiveSignature } from './CanvasView';

const CANVAS_VIEW = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');

/**
 * The overlay rAF effect, sliced by two landmarks that only it carries: the
 * canvas capture that opens its body, and the `cancelAnimationFrame` teardown
 * that closes it. Both are asserted present, so a rename fails the scan closed
 * instead of silently checking an empty string.
 */
function overlayEffectSource(): string {
  const start = CANVAS_VIEW.indexOf('let frame = 0;\n    const overlay = overlayRef.current;');
  expect(start, 'the overlay effect landmark moved — re-anchor this scan').toBeGreaterThan(-1);
  const end = CANVAS_VIEW.indexOf('return () => {\n      window.cancelAnimationFrame(frame);', start);
  expect(end, 'the overlay effect teardown landmark moved — re-anchor this scan').toBeGreaterThan(start);
  return CANVAS_VIEW.slice(start, end);
}

/**
 * Refs the overlay effect may read WITHOUT them being part of the repaint
 * signature, each for a stated reason. Anything else fails the scan.
 */
const SIGNATURE_EXEMPT_REFS = new Map<string, string>([
  // Captured once, before the loop starts; a null check returns from the effect.
  ['overlayRef', 'the canvas element itself, read before the loop exists'],
  // The effect's OWN tint cache: written only at :~3290 and inside drawQuickMaskTint,
  // both within this effect, so it can never change behind the loop's back.
  ['quickMaskTintRef', "the effect's own quick-mask tint cache"],
  // A memo of source pixels keyed by document revision, layer, sample rect and size. Every
  // input to that key that can move between frames (cursor, clone source, aligned offset)
  // is already in the signature, and a document edit repaints through the effect's
  // dependencies, so the memo never changes what a skipped frame would have drawn.
  ['cloneCursorPreviewRef', 'a pixel memo keyed by inputs the signature already covers'],
  // Read only inside the clone preview's memo callback, which runs when the memo key changes;
  // the renderer is the pixel source, not an input that decides whether the overlay repaints.
  ['compositorRef', 'the pixel source for the clone preview memo, read only on a key change'],
]);

function signature(overrides: Partial<OverlayLiveSignature> = {}): OverlayLiveSignature {
  return {
    reducedMotion: false,
    surfaceWidth: 3024,
    surfaceHeight: 1748,
    viewportPanX: 0,
    viewportPanY: 0,
    viewportZoom: 1,
    cursor: null,
    cloneSource: null,
    cloneAlignedOffset: null,
    cloneStrokeOffset: null,
    quickMaskSession: null,
    quickMaskRevision: -1,
    selectionCarry: null,
    snapMarks: null,
    snapFadeStep: -1,
    hoveredHandle: '',
    moveMarks: null,
    moveHover: null,
    moveSelection: null,
    pressBlocked: false,
    brushRingHidden: false,
    brushHud: null,
    liquifyMark: 'none',
    antsCommittedStep: 0,
    antsPreviewStep: 0,
    ...overrides,
  };
}

describe('overlay idle repaint fence — behaviour', () => {
  it('always paints the first frame of an effect instance, however quiet the inputs', () => {
    // The canvas still holds the PREVIOUS instance's pixels after a teardown, so
    // a restart whose new inputs draw nothing must still clear them.
    expect(overlayRepaintIsRedundant(null, signature())).toBe(false);
    expect(overlayRepaintIsRedundant(null, signature({ reducedMotion: true }))).toBe(false);
  });

  it('skips a frame whose live inputs are identical to the painted one', () => {
    const painted = signature();
    expect(overlayRepaintIsRedundant(painted, signature())).toBe(true);
    expect(overlayRepaintIsRedundant(painted, { ...painted })).toBe(true);
  });

  it('repaints live ants only when their dash steps, not on every display frame', () => {
    // One second of a 120 Hz display with a committed selection on screen.
    let painted: OverlayLiveSignature | null = null;
    let paints = 0;
    for (let frame = 0; frame < 120; frame += 1) {
      const live = signature({ antsCommittedStep: antsDashStep(1000 + frame * (1000 / 120), ANTS_COMMITTED_STEP_MS, false) });
      if (!overlayRepaintIsRedundant(painted, live)) { paints += 1; painted = live; }
    }
    // 12.5 steps a second, plus the instance's first frame.
    expect(paints).toBeGreaterThanOrEqual(12);
    expect(paints).toBeLessThanOrEqual(14);
  });

  it('steps the dash offset in whole pixels and pins it under reduced motion', () => {
    expect(antsDashStep(0, 80, false)).toBe(0);
    expect(antsDashStep(79.9, 80, false)).toBe(0);
    expect(antsDashStep(80, 80, false)).toBe(1);
    expect(Number.isInteger(antsDashStep(123_456.7, 120, false))).toBe(true);
    expect(antsDashStep(123_456.7, 80, true)).toBe(0);
  });

  it('skips under reduced motion, where both steps are pinned to 0', () => {
    const painted = signature({ reducedMotion: true });
    expect(overlayRepaintIsRedundant(painted, signature({ reducedMotion: true }))).toBe(true);
  });

  it('repaints once in BOTH directions when the motion preference flips under live ants', () => {
    const animating = signature({ reducedMotion: false, antsCommittedStep: 41 });
    const pinned = signature({ reducedMotion: true });
    expect(overlayRepaintIsRedundant(animating, pinned)).toBe(false);
    expect(overlayRepaintIsRedundant(pinned, animating)).toBe(false);
    // …and settles immediately afterwards rather than repainting forever.
    expect(overlayRepaintIsRedundant(pinned, signature({ reducedMotion: true }))).toBe(true);
  });

  it('repaints when any one live member moves, with every other member held equal', () => {
    const painted = signature();
    const moved: readonly Partial<OverlayLiveSignature>[] = [
      { reducedMotion: true },
      { surfaceWidth: 3025 },
      { surfaceHeight: 1749 },
      { viewportPanX: 12 },
      { viewportPanY: -8 },
      { viewportZoom: 2 },
      { cursor: { x: 1, y: 2 } },
      { cloneSource: { x: 3, y: 4 } },
      { cloneAlignedOffset: { x: 5, y: 6 } },
      { cloneStrokeOffset: { x: 7, y: 8 } },
      { quickMaskSession: { revision: 1 }, quickMaskRevision: 1 },
      { quickMaskRevision: 7 },
      { selectionCarry: { x: 3, y: 0 } },
      { snapMarks: [] },
      { snapFadeStep: 1 },
      { hoveredHandle: 'corner 1' },
      { moveMarks: { delta: { x: 1, y: 0 } } },
      { moveHover: 'layer' },
      { moveSelection: ['layer'] },
      { pressBlocked: true },
      { brushRingHidden: true },
      { brushHud: { adjusting: null, trail: { x: 1, y: 2 } } },
      { liquifyMark: 'out' },
      { antsCommittedStep: 1 },
      { antsPreviewStep: 1 },
    ];
    for (const override of moved) {
      expect(
        overlayRepaintIsRedundant(painted, signature(override)),
        'a change to ' + Object.keys(override).join('+') + ' must repaint',
      ).toBe(false);
    }
  });

  it('compares the brush cursor by identity, so an equal-valued fresh point still repaints', () => {
    // `updateCursor` hands the ref a fresh {x, y} per pointer move. Identity can
    // over-paint by one frame; a value comparison would UNDER-paint the day a
    // writer mutates a point in place, which is the unrecoverable direction.
    const point = { x: 10, y: 20 };
    const painted = signature({ cursor: point });
    expect(overlayRepaintIsRedundant(painted, signature({ cursor: point }))).toBe(true);
    expect(overlayRepaintIsRedundant(painted, signature({ cursor: { x: 10, y: 20 } }))).toBe(false);
  });

  it('repaints when one quick-mask session is replaced by another at the same revision', () => {
    // A pointer-up and the next pointer-down can both land between two frames:
    // the ref goes null and straight back to a NEW session at revision 1. If the
    // outgoing stroke was last painted at revision 1 too, the revisions collide
    // and only the session IDENTITY tells the two apart — the skipped frame
    // would leave the previous stroke's tint over a live one, with a different
    // base selection, gray, kind and opacity behind it.
    const first = { revision: 1 };
    const second = { revision: 1 };
    const painted = signature({ quickMaskSession: first, quickMaskRevision: 1 });
    expect(overlayRepaintIsRedundant(painted, signature({ quickMaskSession: second, quickMaskRevision: 1 }))).toBe(false);
    expect(overlayRepaintIsRedundant(painted, signature({ quickMaskSession: first, quickMaskRevision: 1 }))).toBe(true);
  });

  it('repaints a live quick-mask stroke, whose session object is mutated in place', () => {
    const session = { revision: 3 };
    const painted = signature({ quickMaskSession: session, quickMaskRevision: session.revision });
    session.revision += 1;
    const live = signature({ quickMaskSession: session, quickMaskRevision: session.revision });
    expect(overlayRepaintIsRedundant(painted, live)).toBe(false);
  });
});

describe('overlay idle repaint fence — wiring', () => {
  it('returns early before the canvas is cleared, and re-arms the loop when it does', () => {
    const effect = overlayEffectSource();
    const drawStart = effect.indexOf('const draw = () => {');
    expect(drawStart).toBeGreaterThan(-1);
    const gate = effect.indexOf('overlayRepaintIsRedundant(paintedOverlaySignature, liveSignature)', drawStart);
    const clear = effect.indexOf('context.clearRect(0, 0, canvasSize.width, canvasSize.height)', drawStart);
    const transform = effect.indexOf('context.setTransform(canvasSize.dpr', drawStart);
    expect(gate, 'the fence is gone from draw()').toBeGreaterThan(-1);
    expect(clear).toBeGreaterThan(-1);
    expect(transform).toBeGreaterThan(-1);
    // Clearing and THEN skipping the painters would blank the overlay.
    expect(gate).toBeLessThan(transform);
    expect(gate).toBeLessThan(clear);

    const skipped = effect.slice(gate, transform);
    expect(skipped).toContain('frame = window.requestAnimationFrame(draw);');
    expect(skipped).toContain('return;');
    // The painted signature is only latched on a frame that actually paints.
    expect(effect.slice(gate, transform)).toContain('paintedOverlaySignature = liveSignature;');

    // …and it is per-INSTANCE state, declared inside the effect body above
    // draw(). Hoisting it to a ref or module scope would let a rebuilt loop
    // inherit the previous instance's signature and skip its first frame,
    // leaving the previous instance's affordances frozen on the canvas.
    const declaration = effect.indexOf('let paintedOverlaySignature: OverlayLiveSignature | null = null;');
    expect(declaration, 'the painted signature must be re-initialised per effect instance').toBeGreaterThan(-1);
    expect(declaration).toBeLessThan(drawStart);
  });

  it('steps all three ants boundaries, so a preview-only selection keeps animating', () => {
    const effect = overlayEffectSource();
    const start = effect.indexOf('const previewAntsPresent =');
    expect(start).toBeGreaterThan(-1);
    const declaration = effect.slice(start, effect.indexOf(';', start));
    expect(declaration).toContain('wandPreviewBoundary !== null');
    expect(declaration).toContain('overlayPreviewBoundary !== null');
    expect(effect).toContain('const committedAntsPresent = committedSelectionBoundary !== null;');
    // The ants draw with the step the fence compared, never a fresher clock read.
    expect(effect).not.toMatch(/drawMarchingAnts\([^)]*performance\.now/u);
    expect(effect.match(/drawMarchingAnts\(context, \w+, liveSignature\.ants(Committed|Preview)Step/gu)).toHaveLength(4);
  });

  it('carries the quick-mask revision, not just the session identity', () => {
    const effect = overlayEffectSource();
    const start = effect.indexOf('const liveSignature: OverlayLiveSignature = {');
    expect(start).toBeGreaterThan(-1);
    const literal = effect.slice(start, effect.indexOf('\n      };', start));
    expect(literal).toContain('quickMaskRevision: quickMaskSession ? quickMaskSession.revision : -1');
    // The backing store's size is what an external resize changes — and resizing
    // a canvas clears it, with no dependency necessarily moving (the resize
    // closure skips `setCanvasSize` during an automation-isolation quarantine).
    expect(literal).toContain('surfaceWidth: overlay.width');
    expect(literal).toContain('surfaceHeight: overlay.height');
  });

  it('fails closed when the overlay grows a live input the fence does not watch', () => {
    const effect = overlayEffectSource();
    const drawStart = effect.indexOf('const draw = () => {');
    const gate = effect.indexOf('overlayRepaintIsRedundant(', drawStart);
    expect(drawStart).toBeGreaterThan(-1);
    expect(gate).toBeGreaterThan(drawStart);
    // Everything the frame is allowed to observe is read in this preamble.
    const preamble = effect.slice(drawStart, gate);

    const read = new Set(
      Array.from(effect.matchAll(/\b([A-Za-z][A-Za-z0-9]*Ref)\.current\b/gu), (match) => match[1]),
    );
    expect(read.size).toBeGreaterThan(0);

    for (const name of read) {
      if (SIGNATURE_EXEMPT_REFS.has(name)) continue;
      expect(
        preamble,
        name + '.current is read by the overlay loop but is not in the repaint signature — '
          + 'add it to liveSignature (and OverlayLiveSignature), or exempt it here with a reason',
      ).toContain(name + '.current');
    }

    // A stale exemption is as dangerous as a missing one: if the ref is gone,
    // drop the entry rather than leaving a licence lying around.
    for (const [name, reason] of SIGNATURE_EXEMPT_REFS) {
      expect(read, name + ' is exempted (' + reason + ') but no longer read').toContain(name);
    }
  });
});
