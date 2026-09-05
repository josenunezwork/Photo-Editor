import { describe, expect, it, vi } from 'vitest';

import {
  TRANSIENT_CANVAS_MARKS_MAX,
  TRANSIENT_CANVAS_MARK_ACTIVE_STROKE_STYLE,
  TRANSIENT_CANVAS_MARK_STROKE_STYLE,
  TRANSIENT_CANVAS_MARK_TINT_STYLE,
  TRANSIENT_CANVAS_MARK_PIN_SIZE_PX,
  createTransientCanvasMarksPresentationV1,
  drawTransientCanvasMarksV1,
  transientCanvasMarkFanRadiusV1,
  transientCanvasMarkFannedScreenPointsV1,
  TRANSIENT_CANVAS_MARK_HOVER_AUDITION_EVENT_V1,
  transientCanvasMarkHoverAuditionsV1,
  transientCanvasMarkPressActivatesV1,
  transientCanvasMarkScreenPoint,
  transientCanvasMarkScreenRect,
  transientCanvasMarksAreCurrentV1,
  transientCanvasMarksMatchLeaseV1,
  type TransientCanvasMarkContextV1,
  type TransientCanvasMarkV1,
  type TransientCanvasMarksShowRequestV1,
} from './transientCanvasMarkPainters';

function mark(id: string, overrides: Partial<TransientCanvasMarkV1> = {}): TransientCanvasMarkV1 {
  return {
    id,
    label: `Mark ${id}`,
    ordinal: 1,
    rect: { x: 10, y: 10, width: 40, height: 30 },
    anchor: { x: 30, y: 25 },
    ...overrides,
  };
}

interface RecordingContext extends TransientCanvasMarkContextV1 {
  readonly calls: string[];
}

function recordingContext(): RecordingContext {
  const calls: string[] = [];
  return {
    calls,
    save: () => calls.push('save'),
    restore: () => calls.push('restore'),
    beginPath: () => calls.push('beginPath'),
    rect: (x, y, width, height) => calls.push(`rect:${String(x)},${String(y)},${String(width)},${String(height)}`),
    clip: () => calls.push('clip'),
    fillRect: (x, y, width, height) => calls.push(`fillRect:${String(x)},${String(y)},${String(width)},${String(height)}`),
    strokeRect: (x, y, width, height) => calls.push(`strokeRect:${String(Math.round(x))},${String(Math.round(y))},${String(Math.round(width))},${String(Math.round(height))}`),
    setLineDash: () => calls.push('setLineDash'),
    set fillStyle(value: string | CanvasGradient | CanvasPattern) { calls.push(`fillStyle:${String(value)}`); },
    get fillStyle() { return ''; },
    set strokeStyle(value: string | CanvasGradient | CanvasPattern) { calls.push(`strokeStyle:${String(value)}`); },
    get strokeStyle() { return ''; },
    set lineWidth(value: number) { calls.push(`lineWidth:${String(value)}`); },
    get lineWidth() { return 1; },
  };
}

const viewport = { panX: 0, panY: 0, zoom: 1 };
const canvasSize = { width: 200, height: 150 };

describe('projection is bounded in every direction', () => {
  it('reprojects with zoom and pan and returns null offscreen', () => {
    expect(transientCanvasMarkScreenPoint({ x: 10, y: 20 }, { panX: 5, panY: 7, zoom: 2 }, canvasSize)).toEqual({ x: 25, y: 47 });
    expect(transientCanvasMarkScreenPoint({ x: 10, y: 20 }, { panX: -1_000, panY: 0, zoom: 1 }, canvasSize)).toBeNull();
    expect(transientCanvasMarkScreenPoint({ x: 10_000, y: 0 }, viewport, canvasSize)).toBeNull();
    expect(transientCanvasMarkScreenPoint({ x: 0, y: 0 }, { panX: Number.NaN, panY: 0, zoom: 1 }, canvasSize)).toBeNull();
  });

  it('clamps a rect that overhangs the canvas rather than drawing past it', () => {
    expect(transientCanvasMarkScreenRect({ x: -50, y: -50, width: 100, height: 100 }, viewport, canvasSize))
      .toEqual({ x: 0, y: 0, width: 50, height: 50 });
    expect(transientCanvasMarkScreenRect({ x: 180, y: 140, width: 100, height: 100 }, viewport, canvasSize))
      .toEqual({ x: 180, y: 140, width: 20, height: 10 });
  });

  it('survives extreme aspect ratios and refuses degenerate zoom', () => {
    expect(transientCanvasMarkScreenRect({ x: 0, y: 0, width: 1, height: 100_000 }, { panX: 0, panY: 0, zoom: 0.001 }, canvasSize))
      .toEqual({ x: 0, y: 0, width: 0.001, height: 100 });
    expect(transientCanvasMarkScreenRect({ x: 0, y: 0, width: 10, height: 10 }, { panX: 0, panY: 0, zoom: 0 }, canvasSize)).toBeNull();
    expect(transientCanvasMarkScreenRect({ x: 0, y: 0, width: 10, height: 10 }, { panX: 0, panY: 0, zoom: -1 }, canvasSize)).toBeNull();
    // Entirely off to the left: nothing to draw, and no negative-width rect.
    expect(transientCanvasMarkScreenRect({ x: -100, y: 0, width: 10, height: 10 }, viewport, canvasSize)).toBeNull();
  });
});

describe('the painter tints only the active mark', () => {
  it('fills once, strokes each visible mark, and balances save/restore', () => {
    const context = recordingContext();
    drawTransientCanvasMarksV1(context, [mark('a'), mark('b', { rect: { x: 60, y: 60, width: 20, height: 20 } })], 'a', viewport, canvasSize);
    const fills = context.calls.filter((call) => call.startsWith('fillRect:'));
    const strokes = context.calls.filter((call) => call.startsWith('strokeRect:'));
    expect(fills).toEqual(['fillRect:10,10,40,30']);
    expect(strokes).toHaveLength(2);
    expect(context.calls.filter((call) => call === 'save')).toHaveLength(1);
    expect(context.calls.filter((call) => call === 'restore')).toHaveLength(1);
    expect(context.calls[context.calls.length - 1]).toBe('restore');
    expect(context.calls).toContain(`fillStyle:${TRANSIENT_CANVAS_MARK_TINT_STYLE}`);
    expect(context.calls).toContain(`strokeStyle:${TRANSIENT_CANVAS_MARK_ACTIVE_STROKE_STYLE}`);
    expect(context.calls).toContain(`strokeStyle:${TRANSIENT_CANVAS_MARK_STROKE_STYLE}`);
  });

  it('clips to the canvas before drawing anything', () => {
    const context = recordingContext();
    drawTransientCanvasMarksV1(context, [mark('a')], null, viewport, canvasSize);
    expect(context.calls.slice(0, 4)).toEqual(['save', 'beginPath', 'rect:0,0,200,150', 'clip']);
    expect(context.calls.filter((call) => call.startsWith('fillRect:'))).toEqual([]);
  });

  it('draws nothing for an empty list or a fully offscreen mark, and never allocates a raster', () => {
    const empty = recordingContext();
    drawTransientCanvasMarksV1(empty, [], 'a', viewport, canvasSize);
    expect(empty.calls).toEqual([]);
    const offscreen = recordingContext();
    drawTransientCanvasMarksV1(offscreen, [mark('a', { rect: { x: 5_000, y: 5_000, width: 10, height: 10 } })], 'a', viewport, canvasSize);
    expect(offscreen.calls.filter((call) => call.startsWith('fillRect:') || call.startsWith('strokeRect:'))).toEqual([]);
    // The painter surface has no ImageData/putImageData/createImageData at
    // all, so a document-sized allocation is impossible by construction.
    expect(Object.keys(recordingContext())).not.toContain('putImageData');
  });

  it('restores the context even if a draw call throws', () => {
    const context = recordingContext();
    const throwing: TransientCanvasMarkContextV1 = { ...context, fillRect: () => { throw new Error('lost'); } };
    expect(() => drawTransientCanvasMarksV1(throwing, [mark('a')], 'a', viewport, canvasSize)).toThrow('lost');
    expect(context.calls).toContain('restore');
  });
});

describe('the hover rule', () => {
  it('refuses touch and refuses a hover with a button held', () => {
    expect(transientCanvasMarkHoverAuditionsV1('touch', 0)).toBe(false);
    expect(transientCanvasMarkHoverAuditionsV1('touch', 1)).toBe(false);
    expect(transientCanvasMarkHoverAuditionsV1('mouse', 1)).toBe(false);
    expect(transientCanvasMarkHoverAuditionsV1('pen', 2)).toBe(false);
  });

  it('admits an ordinary mouse or pen hover, including an unreported one', () => {
    expect(transientCanvasMarkHoverAuditionsV1('mouse', 0)).toBe(true);
    expect(transientCanvasMarkHoverAuditionsV1('pen', 0)).toBe(true);
    expect(transientCanvasMarkHoverAuditionsV1(null, null)).toBe(true);
    expect(transientCanvasMarkHoverAuditionsV1(undefined, undefined)).toBe(true);
  });

  /*
    The event the rule may be asked from is half of it: a tap leaves a phantom
    mouse cursor, so a boundary event with no movement is not a hover at all.
    Both call sites are asserted by their own component tests; this pins the
    name they share.
  */
  it('names the one event a hover audition may ride', () => {
    expect(TRANSIENT_CANVAS_MARK_HOVER_AUDITION_EVENT_V1).toBe('onPointerMove');
  });
});

describe('the press rule', () => {
  it('refuses the activation that is the tail of the press which auditioned', () => {
    expect(transientCanvasMarkPressActivatesV1(true)).toBe(false);
  });

  it('admits an activation whose audition came from another gesture', () => {
    expect(transientCanvasMarkPressActivatesV1(false)).toBe(true);
  });
});

describe('the marks lease', () => {
  const request = (overrides: Partial<TransientCanvasMarksShowRequestV1> = {}): TransientCanvasMarksShowRequestV1 => ({
    kind: 'show',
    ownerToken: Object.freeze({}),
    documentId: 'doc-1',
    sourceRevision: 7,
    regionLabel: 'Look findings',
    marks: [mark('a'), mark('b')],
    activeMarkId: null,
    onActivate: () => undefined,
    ...overrides,
  }) as TransientCanvasMarksShowRequestV1;

  it('admits a presentation only for the exact committed frame', () => {
    expect(createTransientCanvasMarksPresentationV1({ id: 'doc-1', revision: 7 }, request(), 'lease-1')).not.toBeNull();
    expect(createTransientCanvasMarksPresentationV1({ id: 'doc-1', revision: 8 }, request(), 'lease-1')).toBeNull();
    expect(createTransientCanvasMarksPresentationV1({ id: 'doc-2', revision: 7 }, request(), 'lease-1')).toBeNull();
    expect(createTransientCanvasMarksPresentationV1(null, request(), 'lease-1')).toBeNull();
    expect(createTransientCanvasMarksPresentationV1({ id: 'doc-1', revision: 7 }, request(), '')).toBeNull();
  });

  it('refuses an unbounded, empty, duplicated or dangling-active mark list', () => {
    const many = Array.from({ length: TRANSIENT_CANVAS_MARKS_MAX + 1 }, (_unused, index) => mark(`m${String(index)}`));
    expect(createTransientCanvasMarksPresentationV1({ id: 'doc-1', revision: 7 }, request({ marks: many }), 'l')).toBeNull();
    expect(createTransientCanvasMarksPresentationV1({ id: 'doc-1', revision: 7 }, request({ marks: [] }), 'l')).toBeNull();
    expect(createTransientCanvasMarksPresentationV1({ id: 'doc-1', revision: 7 }, request({ marks: [mark('a'), mark('a')] }), 'l')).toBeNull();
    expect(createTransientCanvasMarksPresentationV1({ id: 'doc-1', revision: 7 }, request({ activeMarkId: 'nope' }), 'l')).toBeNull();
    expect(createTransientCanvasMarksPresentationV1(
      { id: 'doc-1', revision: 7 },
      request({ onActivate: null as unknown as () => void }),
      'l',
    )).toBeNull();
  });

  it('goes stale with the committed frame it was measured on', () => {
    const presentation = createTransientCanvasMarksPresentationV1({ id: 'doc-1', revision: 7 }, request(), 'lease-1')!;
    expect(transientCanvasMarksAreCurrentV1(presentation, { id: 'doc-1', revision: 7 })).toBe(true);
    expect(transientCanvasMarksAreCurrentV1(presentation, { id: 'doc-1', revision: 8 })).toBe(false);
    expect(transientCanvasMarksAreCurrentV1(presentation, null)).toBe(false);
    expect(transientCanvasMarksAreCurrentV1(null, { id: 'doc-1', revision: 7 })).toBe(false);
  });

  it('needs BOTH tokens to clear, so a late cleanup cannot erase a newer presentation', () => {
    const owner = Object.freeze({});
    const first = createTransientCanvasMarksPresentationV1({ id: 'doc-1', revision: 7 }, request({ ownerToken: owner }), 'lease-1')!;
    const second = createTransientCanvasMarksPresentationV1({ id: 'doc-1', revision: 7 }, request({ ownerToken: owner }), 'lease-2')!;
    expect(transientCanvasMarksMatchLeaseV1(first, owner, 'lease-1')).toBe(true);
    expect(transientCanvasMarksMatchLeaseV1(second, owner, 'lease-1')).toBe(false);
    expect(transientCanvasMarksMatchLeaseV1(second, Object.freeze({}), 'lease-2')).toBe(false);
  });

  it('carries the caller callbacks through without calling them', () => {
    const onActivate = vi.fn();
    const onAudition = vi.fn();
    const presentation = createTransientCanvasMarksPresentationV1(
      { id: 'doc-1', revision: 7 },
      request({ onActivate, onAudition }),
      'lease-1',
    )!;
    expect(presentation.onActivate).toBe(onActivate);
    expect(presentation.onAudition).toBe(onAudition);
    expect(onActivate).not.toHaveBeenCalled();
    expect(onAudition).not.toHaveBeenCalled();
    expect(Object.isFrozen(presentation)).toBe(true);
  });
});

/*
  North-star §11.28. `agentLookFinding.ts` anchors every finding at its cell
  centre, so two findings in one cell drew two 44 px pins at exactly ONE point
  and only the later-painted one could be touched — and once a phone entered
  peek, where the review column is inert, the covered finding had no target at
  all. Cut B's hotspots collide the same way when two weighted centroids round
  to one document pixel.

  The fan is in SCREEN pixels, and that is load-bearing: a pin is 44 CSS px at
  every zoom, so on the 96 x 96 e2e fixture — whose 3 x 3 cell is 32 document
  pixels across, smaller than one pin — no document-space offset could ever
  have separated two targets.
*/
describe('pin de-collision', () => {
  const viewport = { panX: 0, panY: 0, zoom: 1 } as const;
  const canvasSize = { width: 900, height: 900 } as const;
  const cell = { x: 0, y: 0, width: 300, height: 300 } as const;
  const centre = { x: 150, y: 150 } as const;

  const distance = (
    left: Readonly<{ x: number; y: number }> | null,
    right: Readonly<{ x: number; y: number }> | null,
  ) => Math.hypot((left?.x ?? 0) - (right?.x ?? 0), (left?.y ?? 0) - (right?.y ?? 0));

  it('names the smallest radius whose chord is a whole pin', () => {
    expect(transientCanvasMarkFanRadiusV1(1)).toBe(0);
    expect(transientCanvasMarkFanRadiusV1(2)).toBe(TRANSIENT_CANVAS_MARK_PIN_SIZE_PX / 2);
    expect(transientCanvasMarkFanRadiusV1(3)).toBe(26);
  });

  it('leaves marks that already stand apart exactly where they projected', () => {
    const points = transientCanvasMarkFannedScreenPointsV1([
      mark('a', { anchor: { x: 10, y: 10 }, rect: cell }),
      mark('b', { anchor: { x: 200, y: 200 }, rect: cell }),
    ], viewport, canvasSize);
    expect(points).toEqual([{ x: 10, y: 10 }, { x: 200, y: 200 }]);
  });

  it('separates two pins sharing a point by a whole 44 px target', () => {
    const points = transientCanvasMarkFannedScreenPointsV1([
      mark('a', { anchor: centre, rect: cell }),
      mark('b', { anchor: centre, rect: cell }),
    ], viewport, canvasSize);
    expect(distance(points[0] ?? null, points[1] ?? null)).toBeGreaterThanOrEqual(TRANSIENT_CANVAS_MARK_PIN_SIZE_PX);
    // Straight up first, then clockwise: the ORDER is what makes the geometry
    // reproducible, so a re-render cannot move a pin under a finger.
    expect(points[0]).toEqual({ x: 150, y: 128 });
    expect(points[1]).toEqual({ x: 150, y: 172 });
  });

  it('separates three pins sharing a point, pairwise', () => {
    const points = transientCanvasMarkFannedScreenPointsV1([
      mark('a', { anchor: centre, rect: cell }),
      mark('b', { anchor: centre, rect: cell }),
      mark('c', { anchor: centre, rect: cell }),
    ], viewport, canvasSize);
    for (let left = 0; left < points.length; left += 1) {
      for (let right = left + 1; right < points.length; right += 1) {
        expect(distance(points[left] ?? null, points[right] ?? null))
          .toBeGreaterThanOrEqual(TRANSIENT_CANVAS_MARK_PIN_SIZE_PX);
      }
    }
  });

  it('separates them at ANY zoom, because a pin is 44 px at any zoom', () => {
    for (const zoom of [0.1, 0.25, 1, 4]) {
      const points = transientCanvasMarkFannedScreenPointsV1([
        mark('a', { anchor: centre, rect: cell }),
        mark('b', { anchor: centre, rect: cell }),
      ], { panX: 0, panY: 0, zoom }, canvasSize);
      expect(distance(points[0] ?? null, points[1] ?? null))
        .toBeGreaterThanOrEqual(TRANSIENT_CANVAS_MARK_PIN_SIZE_PX);
    }
  });

  it('leaves a fanned pin inside the region it describes whenever the region can hold one', () => {
    const points = transientCanvasMarkFannedScreenPointsV1([
      mark('a', { anchor: { x: 20, y: 150 }, rect: cell }),
      mark('b', { anchor: { x: 20, y: 150 }, rect: cell }),
    ], viewport, canvasSize);
    // Emergent, not clamped: the fan is at most 26 px and the pin 22 more, so
    // a cell wider than about 96 screen pixels contains both by construction.
    const half = TRANSIENT_CANVAS_MARK_PIN_SIZE_PX / 2;
    for (const point of points) {
      expect(point?.y).toBeGreaterThanOrEqual(cell.y + half);
      expect(point?.y).toBeLessThanOrEqual(cell.y + cell.height - half);
    }
  });

  it('still separates two pins in a cell far too small to contain them', () => {
    // The 96 x 96 e2e fixture: a 32-document-pixel cell at zoom 1 cannot hold
    // a 44 px target at all, and two REACHABLE pins beat one reachable and one
    // buried under it.
    const tiny = { x: 0, y: 0, width: 32, height: 32 } as const;
    const points = transientCanvasMarkFannedScreenPointsV1([
      mark('a', { anchor: { x: 16, y: 16 }, rect: tiny }),
      mark('b', { anchor: { x: 16, y: 16 }, rect: tiny }),
    ], viewport, canvasSize);
    expect(distance(points[0] ?? null, points[1] ?? null))
      .toBeGreaterThanOrEqual(TRANSIENT_CANVAS_MARK_PIN_SIZE_PX);
  });

  it('never lets the fan push a reachable pin off the canvas', () => {
    const points = transientCanvasMarkFannedScreenPointsV1([
      mark('a', { anchor: { x: 4, y: 4 }, rect: { x: 0, y: 0, width: 8, height: 8 } }),
      mark('b', { anchor: { x: 4, y: 4 }, rect: { x: 0, y: 0, width: 8, height: 8 } }),
    ], viewport, canvasSize);
    for (const point of points) {
      expect(point).not.toBeNull();
      expect(point!.x).toBeGreaterThanOrEqual(0);
      expect(point!.y).toBeGreaterThanOrEqual(0);
    }
  });

  /*
    CR8-evidence's regression, measured in Chromium at 375 x 812 on 2026-09-05.

    A reading published under a Look audition grew CR1's phone peek strip from
    177.56 px to its 45 vh cap (365.56 px, top at y 421.6) while the second
    fanned pin projected to y 410.8 — so `document.elementFromPoint` at that
    pin's centre returned the strip, the second tap of the tap-twin pair landed
    on a panel instead of on the pin, and the audition went back to review on
    the pin's own blur. The strip is not part of the canvas; the reachable
    bottom edge is above it.
  */
  it('lifts a lone pin whose whole target would sit under the phone strip', () => {
    const under = [mark('a', { anchor: { x: 150, y: 870 }, rect: cell })];
    const clear = transientCanvasMarkFannedScreenPointsV1(under, viewport, canvasSize, 0);
    expect(clear).toEqual([{ x: 150, y: 870 }]);
    const half = TRANSIENT_CANVAS_MARK_PIN_SIZE_PX / 2;
    const lifted = transientCanvasMarkFannedScreenPointsV1(under, viewport, canvasSize, 200);
    // The WHOLE 44 px target clears the strip, not just the pin's centre.
    expect(lifted[0]?.y).toBeLessThanOrEqual(canvasSize.height - 200 - half);
    expect(lifted[0]?.x).toBe(150);
  });

  it('lifts a whole fan clear of the strip without collapsing its separation', () => {
    const shared = [
      mark('a', { anchor: { x: 150, y: 870 }, rect: cell }),
      mark('b', { anchor: { x: 150, y: 870 }, rect: cell }),
    ];
    const half = TRANSIENT_CANVAS_MARK_PIN_SIZE_PX / 2;
    const points = transientCanvasMarkFannedScreenPointsV1(shared, viewport, canvasSize, 200);
    for (const point of points) {
      expect(point?.y).toBeLessThanOrEqual(canvasSize.height - 200 - half);
    }
    // The fan is translated, never clamped pin by pin, so de-collision holds.
    expect(distance(points[0] ?? null, points[1] ?? null))
      .toBeGreaterThanOrEqual(TRANSIENT_CANVAS_MARK_PIN_SIZE_PX);
  });

  it('is byte-identical with no strip on screen, which is every desktop', () => {
    const marks = [
      mark('a', { anchor: { x: 10, y: 10 }, rect: cell }),
      mark('b', { anchor: { x: 150, y: 898 }, rect: cell }),
      mark('c', { anchor: { x: 150, y: 898 }, rect: cell }),
    ];
    // The default, the explicit zero, and the values a missing measurement can
    // produce all mean the same thing: no strip, so nothing moves.
    const shipped = transientCanvasMarkFannedScreenPointsV1(marks, viewport, canvasSize);
    for (const inset of [0, -12, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(transientCanvasMarkFannedScreenPointsV1(marks, viewport, canvasSize, inset))
        .toEqual(shipped);
    }
  });

  it('keeps the existing offscreen rule: a mark nobody can see draws no pin', () => {
    const points = transientCanvasMarkFannedScreenPointsV1([
      mark('a', { anchor: { x: -50, y: -50 }, rect: cell }),
      mark('b', { anchor: { x: -50, y: -50 }, rect: cell }),
    ], viewport, canvasSize);
    expect(points).toEqual([null, null]);
  });

  it('moves the pin without moving the region it describes', () => {
    // The tint is the measurement; only the touch target fans.
    const marks = [
      mark('a', { anchor: centre, rect: cell }),
      mark('b', { anchor: centre, rect: cell }),
    ];
    const context = recordingContext();
    drawTransientCanvasMarksV1(context, marks, 'a', viewport, canvasSize);
    expect(context.calls).toContain('fillRect:0,0,300,300');
  });
});
