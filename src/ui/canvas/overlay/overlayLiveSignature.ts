import type { BrushRingMark } from '@/lib/shell/brushCursorRing';
import { toolHasFamily } from '@/model/toolRegistry';
import type { BrushRingState } from './brushRingShapes';

/**
 * The live (ref-read) inputs of one overlay frame — everything the overlay's rAF
 * loop can observe *without* its effect tearing down and rebuilding.
 *
 * Every reference member is deliberately `unknown`: the fence compares them by
 * IDENTITY and must never look inside one. `brushCursorRef` is handed a fresh
 * `{x, y}` per pointer move, so identity can over-paint by a frame but can never
 * under-paint — whereas a value comparison would silently under-paint the day a
 * writer starts mutating a point in place.
 */
export interface OverlayLiveSignature {
  /** `prefersReducedMotionRef.current` — pins the ants' dash phase to 0 when set. */
  readonly reducedMotion: boolean;
  /** `overlay.width` — assigning it is what CLEARS the canvas, so it belongs here. */
  readonly surfaceWidth: number;
  /** `overlay.height` — likewise. */
  readonly surfaceHeight: number;
  /** `viewportRef.current.panX` — pan/zoom reads from ref so the rAF loop stays mounted. */
  readonly viewportPanX: number;
  /** `viewportRef.current.panY`. */
  readonly viewportPanY: number;
  /** `viewportRef.current.zoom`. */
  readonly viewportZoom: number;
  /** `brushCursorRef.current`. */
  readonly cursor: unknown;
  /** Sampling point in document coordinates. */
  readonly cloneSource: unknown;
  /** `cloneAlignedOffsetRef.current`. */
  readonly cloneAlignedOffset: unknown;
  /** `cloneRef.current.sampleOffset`, else a Healing stroke's `sourceOffset`: a stroke in progress moves the source marker with it. */
  readonly cloneStrokeOffset: unknown;
  /** `quickMaskStrokeRef.current` — the session object is mutated IN PLACE. */
  readonly quickMaskSession: unknown;
  /** `quickMaskStrokeRef.current.revision`, or -1 with no session: the in-place mutation's witness. */
  readonly quickMaskRevision: number;
  /** `selectionMoveRef.current.delta` — replaced (never mutated) per move while a selection is carried. */
  readonly selectionCarry: unknown;
  /** `guideSnapMarksRef.current` while a layer or guide drag is live; replaced (never mutated) per move. */
  readonly snapMarks: unknown;
  /** Fade step of the newest snap mark, or -1 with none; stops moving once the mark has gone. */
  readonly snapFadeStep: number;
  /** `overlayMotionStep()` — moves every frame while a pulse fades on the photo; 0 with none, so rest stays skipped. */
  readonly motionStep: number;
  /** The document layer frames are measured from: a tried style's preview while one shows, else the committed one. */
  readonly framedDocument: unknown;
  /** `hoveredHandleKey` of the handle under the pointer, which is drawn a size up. */
  readonly hoveredHandle: string;
  /** `moveRef.current.marks`, or `textMoveMarks()` while words are typed — replaced (never mutated) per move while a layer is dragged. */
  readonly moveMarks: unknown;
  /** The layer whose row the pointer rests on in Layers, else with the Move tool the one a press would pick up. */
  readonly moveHover: string | null;
  /** The store's `selectedLayerIds` with Move or Transform, else null: whose outlines or shared frame are drawn. */
  readonly moveSelection: unknown;
  /** `pressBlockedRef.current` — the brush ring hides while a press would be refused. */
  readonly pressBlocked: boolean;
  /** The photo frame a dragged photo or file would land in. */
  readonly frameTarget: string | null;
  /** `brushRingHiddenRef.current` — no ring while panning or picking a color. */
  readonly brushRingHidden: boolean;
  /** `brushRingStateRef.current` — replaced (never mutated) by a resize drag or a smoothed stroke. */
  readonly brushRingState: BrushRingState | null;
  /** Which way the brush in hand works, as marks on its ring: the mode, reversed by Alt or by a stroke that began with it. */
  readonly ringMark: BrushRingMark;
  /** The ring is answering a new size or hardness. With motion on `motionStep` moves too; under reduce motion only this does. */
  readonly brushAnswering: boolean;
  /** Whole-pixel dash step of the committed ants (`antsDashStep`); 0 with no ants or under reduced motion. */
  readonly antsCommittedStep: number;
  /** Whole-pixel dash step of the wand/overlay preview ants; 0 with no preview ants or under reduced motion. */
  readonly antsPreviewStep: number;
}

/** Milliseconds per one-pixel dash step: committed ants march at 12.5 px/s, previews at ~8.3 px/s. */
export const ANTS_COMMITTED_STEP_MS = 80;
export const ANTS_PREVIEW_STEP_MS = 120;

/**
 * The ants' dash offset, in whole pixels. Stepping instead of a continuous
 * `now / period` keeps every dash edge on the pixel grid (crisp at any zoom)
 * and is what lets the idle fence skip the frames between steps: the ants then
 * repaint 12.5 times a second instead of at the display rate. Pinned to 0
 * under reduced motion. A hidden tab runs no rAF at all, so it paints nothing.
 */
export function antsDashStep(nowMs: number, stepMs: number, reducedMotion: boolean): number {
  return reducedMotion ? 0 : Math.floor(nowMs / stepMs);
}

/**
 * PERF/F10 — the overlay's idle repaint fence.
 *
 * The overlay rAF loop clears and repaints the whole DPR-scaled 2D canvas on
 * every frame — a measured ~0.30 ms of GPU fill each time, ~18 ms per second at
 * 60 Hz, on an editor nobody is touching. It is also the ONLY surface that keeps an
 * idle page compositing at all: the sibling WebGL loop already gates on
 * `dirtyRef`, and an idle editor runs no CSS animations.
 *
 * Everything the overlay draws is either an effect dependency — a change there
 * tears the loop down and rebuilds it, and a rebuilt loop always paints its
 * first frame — or one of the live values in `OverlayLiveSignature`, read from
 * refs on purpose so a pointer move never restarts the load-order-sensitive
 * loop. A frame whose live values equal the last PAINTED frame's would put the
 * same pixels back, so it is skipped and the previous frame is left on screen.
 *
 * Marching ants are the one genuinely time-driven consumer. Their dash offset
 * moves in whole-pixel steps (`antsDashStep`), and the step numbers are in the
 * signature, so a frame between two steps is skipped like any idle frame: the
 * ants repaint at their own calm step rate, not the display's. Under
 * `prefers-reduced-motion` both steps pin to 0 and the dashes are static; as
 * `reducedMotion` is in the signature too, flipping it repaints once either way.
 */
export function overlayRepaintIsRedundant(
  painted: OverlayLiveSignature | null,
  live: OverlayLiveSignature,
): boolean {
  // Nothing painted yet by THIS effect instance. The canvas still holds the
  // previous instance's pixels, so the first frame must always repaint —
  // otherwise a restart whose new inputs draw nothing leaves stale affordances.
  if (painted === null) return false;
  return painted.reducedMotion === live.reducedMotion
    && painted.antsCommittedStep === live.antsCommittedStep
    && painted.frameTarget === live.frameTarget
    && painted.antsPreviewStep === live.antsPreviewStep
    && painted.surfaceWidth === live.surfaceWidth
    && painted.surfaceHeight === live.surfaceHeight
    && painted.viewportPanX === live.viewportPanX
    && painted.viewportPanY === live.viewportPanY
    && painted.viewportZoom === live.viewportZoom
    && painted.cursor === live.cursor
    && painted.cloneSource === live.cloneSource
    && painted.cloneAlignedOffset === live.cloneAlignedOffset
    && painted.cloneStrokeOffset === live.cloneStrokeOffset
    && painted.quickMaskSession === live.quickMaskSession
    && painted.quickMaskRevision === live.quickMaskRevision
    && painted.selectionCarry === live.selectionCarry
    && painted.ringMark === live.ringMark
    && painted.brushAnswering === live.brushAnswering
    && painted.snapMarks === live.snapMarks
    && painted.snapFadeStep === live.snapFadeStep
    && painted.motionStep === live.motionStep
    && painted.framedDocument === live.framedDocument
    && painted.hoveredHandle === live.hoveredHandle
    && painted.moveMarks === live.moveMarks
    && painted.moveHover === live.moveHover
    && painted.moveSelection === live.moveSelection
    && painted.pressBlocked === live.pressBlocked
    && painted.brushRingHidden === live.brushRingHidden
    && painted.brushRingState === live.brushRingState;
}

/**
 * True when this overlay instance draws something at the live pointer: the brush
 * ring (and the clone source preview, whose tools are brush-cursor tools), the
 * Eyedropper's sample footprint, or a marquee/lasso drag's cursor readout. Every
 * other tool leaves the cursor out of the fence, so moving the mouse repaints
 * nothing. Both inputs are effect dependencies, so a tool switch or a drag start
 * rebuilds the loop and its first frame paints the current pointer.
 */
export function overlayUsesLiveCursor(
  activeTool: Parameters<typeof toolHasFamily>[0],
  interactionType: string | null,
): boolean {
  return activeTool === 'picker'
    || toolHasFamily(activeTool, 'brush-cursor')
    || interactionType === 'marquee'
    || interactionType === 'lasso'
    || interactionType === 'magneticLasso';
}
