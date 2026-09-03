/**
 * The canvas-edge overlay's geometry contract, and the one place its band
 * constants live.
 *
 * ## Why this module exists
 * The Canvas Reply strength rail is drawn on the right edge of the **visible
 * document bounds** — not the viewport edge, not under the toolbar, and not
 * measured from the DOM. The arithmetic that turns a viewport into those
 * bounds already lives in `CanvasView`'s own overlay painters; this module
 * states it once so both the eager host and the lazy rail agree, and so the
 * band can be unit-tested without a canvas, a compositor, or React.
 *
 * ## What it deliberately is not
 * Pure arithmetic over plain numbers. No React, no DOM, no store, no clock,
 * and — despite its directory — **no import from `src/lib/automation/agent/**`,
 * `src/automationRuntime/**`, or Agent Run UI**. `CanvasView` may import it
 * without learning anything about agents; that is the whole point of putting
 * the rectangle here instead of a proposal type.
 *
 * Nothing here displays, approves, mutates, or measures pixels. It asks for a
 * rectangle to draw in, and refuses when the rectangle is too small to hold a
 * control a person could actually use.
 */

/** The document's on-screen rect, in CSS px inside the canvas element's box. */
export interface CanvasEdgeOverlayDocumentRectV1 {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * What `CanvasView` publishes to the single overlay occupant. Recomputed when
 * the viewport, canvas size, or document dimensions change — never per
 * animation frame, and never from a DOM measurement of the image.
 */
export interface CanvasEdgeOverlayGeometryV1 {
  readonly documentRect: CanvasEdgeOverlayDocumentRectV1;
  readonly canvasSize: Readonly<{ width: number; height: number }>;
  readonly zoom: number;
  /** The phone peek strip's measured published inset; `0` on desktop. */
  readonly bottomInsetPx: number;
}

/**
 * What a caller hands the Canvas to claim the single overlay host.
 *
 * Registration mints nothing. It cannot display a document, approve, or reach
 * an executor — it asks for a rectangle to draw in. The authority to show
 * pixels stays with the transient-document slot, which is a separate,
 * exclusive concern: losing that slot cancels the session even though this
 * host element survives.
 */
export interface CanvasEdgeOverlayRegistrationRequestV1 {
  /** Caller identity, compared by object identity. */
  readonly owner: object;
  /** Called with the current geometry on registration and on every change. */
  readonly onGeometry: (geometry: CanvasEdgeOverlayGeometryV1 | null) => void;
  /** Called once when the Canvas revokes the lease (remount, teardown). */
  readonly onLost?: () => void;
}

export type CanvasEdgeOverlayRegistrationResultV1 =
  | Readonly<{
      readonly code: 'registered';
      /** Frozen per registration; identity is the proof, not the owner token. */
      readonly lease: object;
      /** The always-empty, `pointer-events-none` element to portal into. */
      readonly host: HTMLElement;
      /** Idempotent, and a no-op once a newer lease holds the host. */
      readonly release: () => void;
    }>
  /** Another occupant holds the host. A second registration never replaces it. */
  | Readonly<{ readonly code: 'occupied' }>
  /** No host element yet, or the Canvas is tearing down. */
  | Readonly<{ readonly code: 'unavailable' }>;

/** The visible painted line. The interactive lane is much wider than this. */
export const CANVAS_EDGE_OVERLAY_TRACK_WIDTH_PX_V1 = 2;

/**
 * The interactive lane. 44 px is the shipped touch-target floor, and it is the
 * exact hit area the AX33 § 3.5 narrowing names: a pointerdown outside it can
 * never be captured by the rail, so it can never resolve a decision.
 */
export const CANVAS_EDGE_OVERLAY_LANE_WIDTH_PX_V1 = 44;

/** Clear of the visible document's top edge. */
export const CANVAS_EDGE_OVERLAY_TOP_GAP_PX_V1 = 16;

/** Clear of the phone strip's measured inset, or the safe-area inset. */
export const CANVAS_EDGE_OVERLAY_BOTTOM_GAP_PX_V1 = 16;

/**
 * Below this much usable rail the handle refuses outright rather than covering
 * the image with a control too cramped to aim at. The caller falls back to the
 * shipped fixed Compare Options.
 */
export const CANVAS_EDGE_OVERLAY_MIN_RAIL_LENGTH_PX_V1 = 160;

export type CanvasEdgeOverlayRailBandV1 =
  | Readonly<{
      readonly code: 'band';
      /** Top of the usable rail, in CSS px inside the canvas element's box. */
      readonly top: number;
      readonly bottom: number;
      readonly length: number;
      /** Left edge of the ≥ 44 px `pointer-events-auto` lane. */
      readonly laneLeft: number;
      readonly laneWidth: number;
      /** Left edge of the 2 px painted line, centred in the lane. */
      readonly trackLeft: number;
      readonly trackWidth: number;
    }>
  /** The visible document is too small, off-screen, or degenerate. */
  | Readonly<{ readonly code: 'geometry-unavailable' }>
  /** Real, but shorter than `CANVAS_EDGE_OVERLAY_MIN_RAIL_LENGTH_PX_V1`. */
  | Readonly<{ readonly code: 'rail-too-short' }>;

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/**
 * The visible document bounds, exactly as `CanvasView`'s own overlay painters
 * derive them: `left = panX`, `top = panY`, `right = panX + width * zoom`,
 * `bottom = panY + height * zoom`, each clamped into the canvas box.
 *
 * Returns `null` for an unmeasurable viewport, canvas, or document rather than
 * a rectangle nobody could draw in.
 */
export function deriveCanvasEdgeOverlayDocumentRectV1(
  viewport: Readonly<{ panX: number; panY: number; zoom: number }> | null | undefined,
  document: Readonly<{ width: number; height: number }> | null | undefined,
  canvasSize: Readonly<{ width: number; height: number }> | null | undefined,
): CanvasEdgeOverlayDocumentRectV1 | null {
  if (!viewport || !document || !canvasSize) return null;
  if (!finite(viewport.panX) || !finite(viewport.panY) || !finite(viewport.zoom)) return null;
  if (!finite(document.width) || !finite(document.height)) return null;
  if (!finite(canvasSize.width) || !finite(canvasSize.height)) return null;
  if (viewport.zoom <= 0 || document.width <= 0 || document.height <= 0) return null;
  if (canvasSize.width <= 0 || canvasSize.height <= 0) return null;
  const left = clamp(viewport.panX, 0, canvasSize.width);
  const top = clamp(viewport.panY, 0, canvasSize.height);
  const right = clamp(viewport.panX + document.width * viewport.zoom, 0, canvasSize.width);
  const bottom = clamp(viewport.panY + document.height * viewport.zoom, 0, canvasSize.height);
  return Object.freeze({ left, top, right, bottom });
}

/**
 * Turns the published geometry into the rail's band, or into the closed
 * refusal the caller shows the fixed fallback for.
 *
 * The band hugs the **right edge of the visible document**, starts 16 px below
 * its visible top, and ends 16 px above whichever is larger: the phone strip's
 * measured inset or the device's safe-area inset. The lane is pushed inside the
 * document bounds when the document's right edge is closer to the canvas edge
 * than half a lane, so the control is never half off-screen.
 */
export function canvasEdgeOverlayRailBandV1(
  geometry: CanvasEdgeOverlayGeometryV1 | null | undefined,
  safeAreaInsetPx = 0,
): CanvasEdgeOverlayRailBandV1 {
  const unavailable = Object.freeze({ code: 'geometry-unavailable' as const });
  if (!geometry) return unavailable;
  const rect = geometry.documentRect;
  const canvasSize = geometry.canvasSize;
  if (!rect || !canvasSize) return unavailable;
  if (!finite(rect.left) || !finite(rect.top) || !finite(rect.right) || !finite(rect.bottom)) {
    return unavailable;
  }
  if (!finite(canvasSize.width) || !finite(canvasSize.height)) return unavailable;
  if (rect.right <= rect.left || rect.bottom <= rect.top) return unavailable;

  const strip = finite(geometry.bottomInsetPx) && geometry.bottomInsetPx > 0 ? geometry.bottomInsetPx : 0;
  const safe = finite(safeAreaInsetPx) && safeAreaInsetPx > 0 ? safeAreaInsetPx : 0;
  const bottomInset = Math.max(strip, safe);

  const top = rect.top + CANVAS_EDGE_OVERLAY_TOP_GAP_PX_V1;
  // The strip inset is measured from the bottom of the canvas box, not from
  // the bottom of the document: it is a fixed overlay across the whole width.
  const bottomLimit = Math.min(rect.bottom, canvasSize.height - bottomInset);
  const bottom = bottomLimit - CANVAS_EDGE_OVERLAY_BOTTOM_GAP_PX_V1;
  const length = bottom - top;
  if (!finite(length) || length < CANVAS_EDGE_OVERLAY_MIN_RAIL_LENGTH_PX_V1) {
    return length > 0
      ? Object.freeze({ code: 'rail-too-short' as const })
      : unavailable;
  }

  const laneWidth = CANVAS_EDGE_OVERLAY_LANE_WIDTH_PX_V1;
  // Centre the lane on the document's right edge, then keep it inside the
  // canvas box so no part of the touch target is unreachable.
  const laneLeft = clamp(
    rect.right - laneWidth / 2,
    0,
    Math.max(0, canvasSize.width - laneWidth),
  );
  const trackWidth = CANVAS_EDGE_OVERLAY_TRACK_WIDTH_PX_V1;
  const trackLeft = laneLeft + (laneWidth - trackWidth) / 2;

  return Object.freeze({
    code: 'band' as const,
    top,
    bottom,
    length,
    laneLeft,
    laneWidth,
    trackLeft,
    trackWidth,
  });
}
