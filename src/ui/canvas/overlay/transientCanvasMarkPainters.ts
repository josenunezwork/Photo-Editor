/**
 * Agent-agnostic transient canvas marks: pure geometry and drawing.
 *
 * The Canvas hosts this the way it hosts `overlayPainters` — the caller hands
 * over already-bounded document-space rectangles and the painter turns them
 * into screen pixels. It imports no store, no agent module, no annotation
 * model and no React, so nothing about who measured these rectangles can leak
 * into the eager canvas graph.
 *
 * Unlike the quick-mask tint, a mark is an axis-aligned rectangle, so the
 * painter needs no raster at all: two clipped `fillRect`/`strokeRect` calls
 * per mark allocate nothing and are bounded by the canvas, not by the
 * document. Marks stay in document coordinates and reproject, so zoom, pan,
 * DPR and resize never invalidate them.
 */

import type { PixelProvenanceAgentStepBindingV1 } from '@/lib/pixelOps/pixelProvenance';

export interface TransientCanvasMarkRectV1 {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface TransientCanvasMarkV1 {
  readonly id: string;
  /** The pin button's accessible name. The painter never draws text. */
  readonly label: string;
  readonly ordinal: number;
  readonly rect: TransientCanvasMarkRectV1;
  readonly anchor: Readonly<{ x: number; y: number }>;
}

export interface TransientCanvasMarkViewportV1 {
  readonly panX: number;
  readonly panY: number;
  readonly zoom: number;
}

export interface TransientCanvasMarkCanvasSizeV1 {
  readonly width: number;
  readonly height: number;
}

/** A minimal 2D context surface, so a test needs no DOM canvas. */
export interface TransientCanvasMarkContextV1 {
  save: () => void;
  restore: () => void;
  beginPath: () => void;
  rect: (x: number, y: number, width: number, height: number) => void;
  clip: () => void;
  fillRect: (x: number, y: number, width: number, height: number) => void;
  strokeRect: (x: number, y: number, width: number, height: number) => void;
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  setLineDash: (segments: readonly number[]) => void;
}

/**
 * The lease a caller takes on the marks layer.
 *
 * Marks are a NON-EXCLUSIVE overlay layer (north-star §11 item 5): they never
 * claim the canvas's one speculative source and never block another occupant.
 * A lease exists only so a late cleanup cannot erase a newer presentation —
 * both tokens must match to clear.
 */
export type TransientCanvasMarksRequestV1 =
  | Readonly<{
      kind: 'show';
      ownerToken: object;
      documentId: string;
      /** The committed revision the marks were measured on. */
      sourceRevision: number;
      regionLabel: string;
      marks: readonly TransientCanvasMarkV1[];
      activeMarkId: string | null;
      onActivate: (markId: string) => void;
      onAudition?: (markId: string | null) => void;
      /**
       * CR6b: activating one of these marks additionally opens the shipped
       * human-only Pixel Provenance reading at the mark's anchor, carrying
       * this sidecar so the step that made the change can be NAMED inside it.
       *
       * This is a presentation act on both halves. The sidecar contributes a
       * label beside a stage the compositor renders anyway; it can change no
       * value and start no inspection that a human did not just ask for.
       */
      inspectProvenance?: PixelProvenanceAgentStepBindingV1;
    }>
  | Readonly<{ kind: 'clear'; ownerToken: object; leaseToken: string }>;

export type TransientCanvasMarksShowRequestV1 = Extract<TransientCanvasMarksRequestV1, { kind: 'show' }>;

export type TransientCanvasMarksResultV1 =
  | Readonly<{ code: 'presented'; leaseToken: string }>
  | Readonly<{ code: 'cleared' | 'stale' | 'unavailable' }>;

export interface TransientCanvasMarksPresentationV1 {
  readonly ownerToken: object;
  readonly leaseToken: string;
  readonly documentId: string;
  readonly sourceRevision: number;
  readonly regionLabel: string;
  readonly marks: readonly TransientCanvasMarkV1[];
  readonly activeMarkId: string | null;
  readonly onActivate: (markId: string) => void;
  readonly onAudition?: (markId: string | null) => void;
  readonly inspectProvenance?: PixelProvenanceAgentStepBindingV1;
}

/** How many marks one presentation may carry. Three findings, three hotspots. */
export const TRANSIENT_CANVAS_MARKS_MAX = 3;

/**
 * Admits one marks presentation against the document the canvas is showing,
 * or refuses. The lease token is minted by the host, never by the caller.
 */
export function createTransientCanvasMarksPresentationV1(
  currentDocument: Readonly<{ id: string; revision: number }> | null,
  request: TransientCanvasMarksShowRequestV1,
  leaseToken: string,
): TransientCanvasMarksPresentationV1 | null {
  try {
    if (!currentDocument) return null;
    if (typeof leaseToken !== 'string' || leaseToken.length === 0) return null;
    if (typeof request.ownerToken !== 'object' || request.ownerToken === null) return null;
    if (typeof request.onActivate !== 'function') return null;
    if (currentDocument.id !== request.documentId || currentDocument.revision !== request.sourceRevision) return null;
    if (!Array.isArray(request.marks) || request.marks.length === 0 || request.marks.length > TRANSIENT_CANVAS_MARKS_MAX) return null;
    const ids = new Set<string>();
    for (const mark of request.marks) {
      if (!mark || typeof mark.id !== 'string' || mark.id.length === 0 || ids.has(mark.id)) return null;
      if (typeof mark.label !== 'string' || mark.label.length === 0) return null;
      ids.add(mark.id);
    }
    if (request.activeMarkId !== null && !ids.has(request.activeMarkId)) return null;
    return Object.freeze({
      ownerToken: request.ownerToken,
      leaseToken,
      documentId: request.documentId,
      sourceRevision: request.sourceRevision,
      regionLabel: request.regionLabel,
      marks: Object.freeze([...request.marks]),
      activeMarkId: request.activeMarkId,
      onActivate: request.onActivate,
      ...(typeof request.onAudition === 'function' ? { onAudition: request.onAudition } : {}),
      ...(request.inspectProvenance ? { inspectProvenance: request.inspectProvenance } : {}),
    });
  } catch {
    return null;
  }
}

/** Pins are >= 44 px so a finger can hit one. */
export const TRANSIENT_CANVAS_MARK_PIN_SIZE_PX = 44;

/**
 * True while the marks still describe the committed frame they were measured
 * on. A mark drawn over unmeasured pixels is a false statement.
 */
export function transientCanvasMarksAreCurrentV1(
  presentation: TransientCanvasMarksPresentationV1 | null,
  currentDocument: Readonly<{ id: string; revision: number }> | null,
): boolean {
  return presentation !== null
    && currentDocument !== null
    && currentDocument.id === presentation.documentId
    && currentDocument.revision === presentation.sourceRevision;
}

/** Both tokens must match, so an old owner cannot clear a re-admitted lease. */
export function transientCanvasMarksMatchLeaseV1(
  presentation: TransientCanvasMarksPresentationV1 | null,
  ownerToken: object,
  leaseToken: string,
): boolean {
  return presentation !== null
    && presentation.ownerToken === ownerToken
    && presentation.leaseToken === leaseToken;
}

/** The active mark's fill. Deliberately low-alpha: it annotates, never hides. */
export const TRANSIENT_CANVAS_MARK_TINT_STYLE = 'rgba(90,152,255,0.18)';
export const TRANSIENT_CANVAS_MARK_ACTIVE_STROKE_STYLE = 'rgba(90,152,255,0.95)';
export const TRANSIENT_CANVAS_MARK_STROKE_STYLE = 'rgba(90,152,255,0.45)';
/**
 * Whether a pointer over a pin may audition it.
 *
 * Two rules, and both are §3.8's: touch NEVER synthesises hover — on a phone
 * the first tap is the audition and the second is the commit — and a hover
 * with a button held is a drag passing over the pin, not a request to look at
 * it. `pointerType`/`buttons` are always supplied by a real browser; an
 * unknown value is read as "mouse, nothing held" rather than refused, so the
 * rule stays a statement about touch and drags instead of about event
 * fidelity.
 *
 * A THIRD rule cannot live in this function, because it is a rule about which
 * event may ask at all: a hover audition must ride `pointermove`, never
 * `pointerenter`. A tap on a touchscreen leaves a phantom mouse cursor at the
 * tapped point, so when the DOM changes underneath it — pressing Look replaces
 * the door with the findings, in the same place — Chromium re-hit-tests and
 * fires `pointerover`/`pointerenter` with `pointerType: 'mouse'` and no
 * movement whatsoever. Measured in Chromium at 375 x 812 on 2026-09-04: after
 * one tap on Look the first finding received `pointerover:mouse`,
 * `pointerenter:mouse` and nothing else — no `pointermove`, no `pointerdown`,
 * no `focusin` — which auditioned and staged a correction the operator had not
 * chosen, and left their genuine first tap on it as the SECOND gesture of the
 * pair, which commits. A real hover always carries the move that produced it
 * (the pointer-events spec fires `pointerover` before that `pointermove`), so
 * requiring the move admits every genuine hover and no phantom.
 * {@link TRANSIENT_CANVAS_MARK_HOVER_AUDITION_EVENT_V1} names the event both
 * call sites must use, and their contract tests assert it by text.
 */
export function transientCanvasMarkHoverAuditionsV1(
  pointerType: string | null | undefined,
  buttons: number | null | undefined,
): boolean {
  if (pointerType === 'touch') return false;
  return !(typeof buttons === 'number' && buttons !== 0);
}

/**
 * The one React prop a hover audition may hang off. See the note above: an
 * `onPointerEnter` audition fires for a phantom cursor a tap left behind.
 */
export const TRANSIENT_CANVAS_MARK_HOVER_AUDITION_EVENT_V1 = 'onPointerMove';

/**
 * Whether an activation may act on the audition in front of it, or is merely
 * the tail of the press that CREATED that audition.
 *
 * One tap is one gesture, and a browser spends it in two parts: focusing the
 * control (which auditions) and then, milliseconds later, clicking it. Measured
 * in Chromium at 375 x 812 on 2026-09-04 with a real CDP touch: `pointerdown`
 * at 5067 ms, `focusin` at 5084, `click` at 5089 — and because the staged
 * correction had resolved in the 5 ms between the last two, the click read the
 * audition as already-current and COMMITTED. A single tap applied an edit, which
 * is the one-press "Look and Apply" ADR 0072 decision 10 refuses; the operator
 * never saw the preview they were supposed to be approving.
 *
 * Hover and keyboard are untouched, because in both the audition is born of a
 * DIFFERENT gesture than the activation: a pointer move onto the control, or a
 * Tab. Only the press that made the control active is barred from also
 * resolving it. jsdom cannot reach this — its `activeFindingId` is a static
 * prop between the focus and the click — so the rule is stated here and the two
 * call sites are asserted by their own tests.
 */
export function transientCanvasMarkPressActivatesV1(
  auditionBornOfThisPress: boolean,
): boolean {
  return !auditionBornOfThisPress;
}

/**
 * The fan radius, in SCREEN pixels, that separates `count` pins sharing one
 * anchor into `count` non-overlapping 44 px targets.
 *
 * Screen pixels, not document pixels, and that is the whole correction. A pin
 * is 44 CSS px at every zoom, so a document-space offset guarantees nothing:
 * on the 96 x 96 fixture a 3 x 3 cell is 32 document pixels across — smaller
 * than one pin — and any offset that fits inside it leaves the two targets
 * stacked. The chord of `count` evenly spaced points at radius r is
 * 2 * r * sin(pi / count), so this is the smallest r whose chord reaches a
 * whole pin: 22 px for a pair, 26 px for three.
 */
export function transientCanvasMarkFanRadiusV1(count: number): number {
  if (!Number.isInteger(count) || count < 2) return 0;
  return Math.ceil(TRANSIENT_CANVAS_MARK_PIN_SIZE_PX / (2 * Math.sin(Math.PI / count)));
}

/**
 * Projects every mark's pin into the canvas viewport, fanning apart any that
 * would draw at ONE point (north-star §11.28).
 *
 * `agentLookFinding.ts` anchors every finding at its cell centre, so a
 * photograph whose worst clipping and worst contrast fall in the same 3 x 3
 * cell drew two 44 px pins at exactly one point: only the later-painted one
 * could be touched, and once a phone entered peek — where the review column is
 * inert — the covered finding had no target at all. Cut B's hotspots collide
 * the same way when two magnitude-weighted centroids round to one document
 * pixel.
 *
 * The rule is deliberately boring, because it must survive a re-render without
 * moving a pin under a finger: marks sharing an anchor are fanned around it in
 * the order they arrived, starting straight up and going clockwise. The fan as
 * a WHOLE is then translated back on screen if it would leave the canvas, so
 * every pairwise distance survives — clamping one pin at a time collapses the
 * very separation this exists to create. `null` keeps the existing rule for a
 * mark whose own anchor is off screen: no floating, detached pin.
 *
 * Containment inside the region a mark describes is not clamped, because it
 * cannot be guaranteed: the fan is at most 26 px and a pin is 44, so a cell
 * narrower than about 96 screen pixels can hold neither pin whatever we do —
 * and on a photograph large enough to hold them, the centre is already far
 * enough from the cell edges that containment holds without a clamp.
 *
 * `bottomInsetPx` is CR1's published phone-peek strip height. The strip is a
 * panel drawn over the photograph, not part of the canvas, so the bottom edge
 * a finger can reach is above it — measured in Chromium at 375 x 812 on
 * 2026-09-05: with CR8-evidence's reading on screen the strip stood at its
 * 45 vh cap (365.56 px, top at y 421.6) while the second Look pin projected to
 * y 410.8, and `document.elementFromPoint` at that pin's centre returned the
 * strip, so the second tap of the pair reached the panel instead of the pin.
 * The inset is `0` with no strip on screen, which is what keeps every desktop
 * point byte-identical.
 */
export function transientCanvasMarkFannedScreenPointsV1(
  marks: readonly TransientCanvasMarkV1[],
  viewport: TransientCanvasMarkViewportV1,
  canvasSize: TransientCanvasMarkCanvasSizeV1,
  bottomInsetPx = 0,
): readonly (Readonly<{ x: number; y: number }> | null)[] {
  const points: (Readonly<{ x: number; y: number }> | null)[] = marks.map(
    (mark) => transientCanvasMarkScreenPoint(mark.anchor, viewport, canvasSize),
  );
  const groups = new Map<string, number[]>();
  marks.forEach((mark, index) => {
    const key = `${String(mark.anchor.x)},${String(mark.anchor.y)}`;
    const group = groups.get(key);
    if (group) group.push(index); else groups.set(key, [index]);
  });
  const half = TRANSIENT_CANVAS_MARK_PIN_SIZE_PX / 2;
  /*
    The bottom of the canvas a finger can still reach.

    A pin is placed by geometry, not by a CSS box, so it is the one bottom
    canvas surface that cannot lift itself with
    `calc(... + var(--agent-canvas-reply-peek-inset))` the way the notification
    trigger and CR6c's candidate host do. The host resolves that same published
    value and hands it in here. It is `0` whenever no phone strip is on screen,
    and at `0` this limit IS `canvasSize.height`, so every point below is
    byte-for-byte the one it has always been.
  */
  const inset = Number.isFinite(bottomInsetPx) && bottomInsetPx > 0 ? bottomInsetPx : 0;
  const bottomLimit = canvasSize.height - inset;
  for (const group of groups.values()) {
    if (group.length < 2) {
      /*
        A lone pin is not fanned, and nothing about de-collision touches it —
        but the strip is not the fan: it is a panel drawn over the photograph,
        and a 44 px target under it is no target at all. Only the inset may
        move a lone pin, so with no strip this branch does nothing.
      */
      if (inset <= 0) continue;
      const index = group[0]!;
      const point = points[index];
      if (!point) continue;
      const lift = Math.max(0, point.y + half - bottomLimit);
      if (lift === 0) continue;
      points[index] = Object.freeze({ x: point.x, y: Math.max(half, point.y - lift) });
      continue;
    }
    const base = points[group[0]!];
    if (!base) continue;
    const radius = transientCanvasMarkFanRadiusV1(group.length);
    const fanned = group.map((_markIndex, position) => {
      const angle = -Math.PI / 2 + (position * 2 * Math.PI) / group.length;
      return { x: base.x + radius * Math.cos(angle), y: base.y + radius * Math.sin(angle) };
    });
    /*
      Bring the WHOLE fan back onto the reachable canvas, never one pin at a
      time. Clamping a single point collapses the very separation this exists
      to create: at the canvas edge two pins 44 px apart became 38, and the
      covered target came back. Translating the group preserves every pairwise
      distance exactly — which is why the strip inset enters as a smaller
      `bottomLimit` rather than as a per-pin clamp.
    */
    const left = Math.min(...fanned.map((point) => point.x));
    const right = Math.max(...fanned.map((point) => point.x));
    const top = Math.min(...fanned.map((point) => point.y));
    const bottom = Math.max(...fanned.map((point) => point.y));
    const shiftX = Math.max(0, half - left) - Math.max(0, right + half - canvasSize.width);
    const shiftY = Math.max(0, half - top) - Math.max(0, bottom + half - bottomLimit);
    group.forEach((markIndex, position) => {
      const point = fanned[position]!;
      points[markIndex] = Object.freeze({ x: point.x + shiftX, y: point.y + shiftY });
    });
  }
  return points;
}

/**
 * Projects a document point into the canvas viewport, or null when it falls
 * outside the visible canvas.
 *
 * An offscreen anchor returns null rather than a floating, detached pin — the
 * same rule the durable annotation pins follow. The ordered marks stay
 * screen-reader reachable in their own region even when their pin is undrawn.
 */
export function transientCanvasMarkScreenPoint(
  point: Readonly<{ x: number; y: number }>,
  viewport: TransientCanvasMarkViewportV1,
  canvasSize: TransientCanvasMarkCanvasSizeV1,
): Readonly<{ x: number; y: number }> | null {
  const x = viewport.panX + point.x * viewport.zoom;
  const y = viewport.panY + point.y * viewport.zoom;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (x < 0 || y < 0 || x > canvasSize.width || y > canvasSize.height) return null;
  return Object.freeze({ x, y });
}

/**
 * Projects a document rect into the canvas viewport and clamps it to the
 * visible canvas. Null means nothing of it is on screen.
 */
export function transientCanvasMarkScreenRect(
  rect: TransientCanvasMarkRectV1,
  viewport: TransientCanvasMarkViewportV1,
  canvasSize: TransientCanvasMarkCanvasSizeV1,
): TransientCanvasMarkRectV1 | null {
  const zoom = viewport.zoom;
  if (!Number.isFinite(zoom) || zoom <= 0) return null;
  const left = viewport.panX + rect.x * zoom;
  const top = viewport.panY + rect.y * zoom;
  const right = left + rect.width * zoom;
  const bottom = top + rect.height * zoom;
  if (!Number.isFinite(left) || !Number.isFinite(top) || !Number.isFinite(right) || !Number.isFinite(bottom)) return null;
  const clampedLeft = Math.max(0, Math.min(canvasSize.width, left));
  const clampedTop = Math.max(0, Math.min(canvasSize.height, top));
  const clampedRight = Math.max(0, Math.min(canvasSize.width, right));
  const clampedBottom = Math.max(0, Math.min(canvasSize.height, bottom));
  if (clampedRight - clampedLeft <= 0 || clampedBottom - clampedTop <= 0) return null;
  return Object.freeze({
    x: clampedLeft,
    y: clampedTop,
    width: clampedRight - clampedLeft,
    height: clampedBottom - clampedTop,
  });
}

/**
 * Draws the marks over the already-clipped overlay canvas.
 *
 * Only the ACTIVE mark is tinted; the rest get a thin outline, so a photograph
 * with three marks is still a photograph. Every call is balanced
 * (`save`/`restore`) and clipped to the canvas, and nothing here reads or
 * writes any state.
 */
export function drawTransientCanvasMarksV1(
  context: TransientCanvasMarkContextV1,
  marks: readonly TransientCanvasMarkV1[],
  activeMarkId: string | null,
  viewport: TransientCanvasMarkViewportV1,
  canvasSize: TransientCanvasMarkCanvasSizeV1,
): void {
  if (marks.length === 0) return;
  context.save();
  try {
    context.beginPath();
    context.rect(0, 0, canvasSize.width, canvasSize.height);
    context.clip();
    context.setLineDash([]);
    for (const mark of marks) {
      const screen = transientCanvasMarkScreenRect(mark.rect, viewport, canvasSize);
      if (!screen) continue;
      const active = mark.id === activeMarkId;
      if (active) {
        context.fillStyle = TRANSIENT_CANVAS_MARK_TINT_STYLE;
        context.fillRect(screen.x, screen.y, screen.width, screen.height);
      }
      context.strokeStyle = active ? TRANSIENT_CANVAS_MARK_ACTIVE_STROKE_STYLE : TRANSIENT_CANVAS_MARK_STROKE_STYLE;
      context.lineWidth = active ? 2 : 1;
      context.strokeRect(screen.x + 0.5, screen.y + 0.5, Math.max(0, screen.width - 1), Math.max(0, screen.height - 1));
    }
  } finally {
    context.restore();
  }
}
