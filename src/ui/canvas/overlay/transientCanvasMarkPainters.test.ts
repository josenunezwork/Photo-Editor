import { describe, expect, it, vi } from 'vitest';

import {
  TRANSIENT_CANVAS_MARKS_MAX,
  TRANSIENT_CANVAS_MARK_ACTIVE_STROKE_STYLE,
  TRANSIENT_CANVAS_MARK_STROKE_STYLE,
  TRANSIENT_CANVAS_MARK_TINT_STYLE,
  TRANSIENT_CANVAS_MARK_FAN_MIN_RADIUS_PX,
  TRANSIENT_CANVAS_MARK_PIN_SIZE_PX,
  createTransientCanvasMarksPresentationV1,
  drawTransientCanvasMarksV1,
  transientCanvasMarkDeCollidedMarksV1,
  transientCanvasMarkFanRadiusV1,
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
  to one document pixel. The fan is the rule that closes it.
*/
describe('mark de-collision', () => {
  const cell = { x: 0, y: 0, width: 300, height: 300 } as const;
  const centre = { x: 150, y: 150 } as const;

  it('leaves marks that already stand apart byte-identical', () => {
    const marks = [
      mark('a', { anchor: { x: 10, y: 10 }, rect: cell }),
      mark('b', { anchor: { x: 200, y: 200 }, rect: cell }),
    ];
    expect(transientCanvasMarkDeCollidedMarksV1(marks)).toBe(marks);
  });

  it('fans two marks sharing a point far enough apart for two whole 44 px targets', () => {
    const fanned = transientCanvasMarkDeCollidedMarksV1([
      mark('a', { anchor: centre, rect: cell }),
      mark('b', { anchor: centre, rect: cell }),
    ]);
    const first = fanned[0]!.anchor;
    const second = fanned[1]!.anchor;
    const distance = Math.hypot(first.x - second.x, first.y - second.y);
    expect(distance).toBeGreaterThanOrEqual(TRANSIENT_CANVAS_MARK_PIN_SIZE_PX);
    // Straight up first, then clockwise: the ORDER is what makes the geometry
    // reproducible, so a re-render cannot move a pin under a finger.
    expect(first).toEqual({ x: 150, y: 128 });
    expect(second).toEqual({ x: 150, y: 172 });
  });

  it('fans three marks sharing a point into three separated targets', () => {
    const fanned = transientCanvasMarkDeCollidedMarksV1([
      mark('a', { anchor: centre, rect: cell }),
      mark('b', { anchor: centre, rect: cell }),
      mark('c', { anchor: centre, rect: cell }),
    ]);
    const points = fanned.map((entry) => entry.anchor);
    for (let left = 0; left < points.length; left += 1) {
      for (let right = left + 1; right < points.length; right += 1) {
        const distance = Math.hypot(points[left]!.x - points[right]!.x, points[left]!.y - points[right]!.y);
        expect(distance).toBeGreaterThanOrEqual(TRANSIENT_CANVAS_MARK_PIN_SIZE_PX);
      }
    }
    expect(new Set(points.map((point) => `${String(point.x)},${String(point.y)}`)).size).toBe(3);
  });

  it('keeps every fanned target inside its own cell when the cell has the room', () => {
    const fanned = transientCanvasMarkDeCollidedMarksV1([
      mark('a', { anchor: centre, rect: cell }),
      mark('b', { anchor: centre, rect: cell }),
    ]);
    for (const entry of fanned) {
      const half = TRANSIENT_CANVAS_MARK_PIN_SIZE_PX / 2;
      expect(entry.anchor.x - half).toBeGreaterThanOrEqual(cell.x);
      expect(entry.anchor.y - half).toBeGreaterThanOrEqual(cell.y);
      expect(entry.anchor.x + half).toBeLessThanOrEqual(cell.x + cell.width);
      expect(entry.anchor.y + half).toBeLessThanOrEqual(cell.y + cell.height);
    }
  });

  it('still separates two anchors in a cell too small to hold two whole targets', () => {
    const tight = { x: 0, y: 0, width: 40, height: 30 } as const;
    const fanned = transientCanvasMarkDeCollidedMarksV1([
      mark('a', { anchor: { x: 20, y: 15 }, rect: tight }),
      mark('b', { anchor: { x: 20, y: 15 }, rect: tight }),
    ]);
    // A pin cannot be smaller than 44 px, so in a 40 x 30 cell containment is
    // impossible; two REACHABLE pins still beat one reachable and one buried.
    expect(transientCanvasMarkFanRadiusV1(tight, 2)).toBe(TRANSIENT_CANVAS_MARK_FAN_MIN_RADIUS_PX);
    expect(fanned[0]!.anchor).not.toEqual(fanned[1]!.anchor);
  });

  it('never moves an anchor outside its own rect', () => {
    const edge = { x: 100, y: 100, width: 6, height: 6 } as const;
    const fanned = transientCanvasMarkDeCollidedMarksV1([
      mark('a', { anchor: { x: 100, y: 100 }, rect: edge }),
      mark('b', { anchor: { x: 100, y: 100 }, rect: edge }),
    ]);
    for (const entry of fanned) {
      expect(entry.anchor.x).toBeGreaterThanOrEqual(edge.x);
      expect(entry.anchor.y).toBeGreaterThanOrEqual(edge.y);
      expect(entry.anchor.x).toBeLessThanOrEqual(edge.x + edge.width - 1);
      expect(entry.anchor.y).toBeLessThanOrEqual(edge.y + edge.height - 1);
    }
  });

  it('moves the pin without moving the region it describes', () => {
    const fanned = transientCanvasMarkDeCollidedMarksV1([
      mark('a', { anchor: centre, rect: cell }),
      mark('b', { anchor: centre, rect: cell }),
    ]);
    // The tint is the measurement; only the touch target fans.
    expect(fanned.map((entry) => entry.rect)).toEqual([cell, cell]);
    expect(fanned.map((entry) => entry.id)).toEqual(['a', 'b']);
  });

  it('is applied by the host itself, so no caller can forget it', () => {
    const shared = { x: 150, y: 150 };
    const presentation = createTransientCanvasMarksPresentationV1(
      { id: 'doc-1', revision: 7 },
      {
        kind: 'show',
        ownerToken: Object.freeze({}),
        documentId: 'doc-1',
        sourceRevision: 7,
        regionLabel: 'Look findings',
        marks: [
          mark('a', { anchor: shared, rect: cell }),
          mark('b', { anchor: shared, rect: cell }),
        ],
        activeMarkId: null,
        onActivate: () => undefined,
      },
      'lease-1',
    );
    expect(presentation).not.toBeNull();
    expect(presentation!.marks[0]!.anchor).not.toEqual(presentation!.marks[1]!.anchor);
  });

  it('is idempotent: fanning an already-fanned list changes nothing', () => {
    const once = transientCanvasMarkDeCollidedMarksV1([
      mark('a', { anchor: centre, rect: cell }),
      mark('b', { anchor: centre, rect: cell }),
    ]);
    expect(transientCanvasMarkDeCollidedMarksV1(once)).toEqual(once);
  });
});
