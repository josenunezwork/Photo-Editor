/**
 * canvas2d overlay painters, their document-space geometry, and the ruler chrome.
 *
 * Everything here is module scope: pure geometry plus 2D-context draw calls that
 * receive the context, the document->screen mapping, and the data to paint as
 * arguments. Boundary reuse keys immutable coverage and the complete view; no
 * painter reads component state or the editor store.
 *
 * `RulerOverlay` paints its ticks onto two strip canvases so panning and zooming
 * never mutate dozens of DOM tick nodes per frame. `RULER_TOP_HEIGHT`
 * stays private to it because the vertical ruler's tick offsets are the only
 * consumer; `CANVAS_GUIDE_DRAFT_ID` is exported because the canvas also tests
 * guide ids against it while painting the draft guide.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { APPEARANCE_RESOLVED_EVENT } from '@/lib/platform/appearance';
import type { LiquifyRingMark } from '@/lib/shell/brushCursor';
import { penDraftCanClose } from '@/lib/shell/penDraft';
import { sameAnchorRef, type VectorAnchorRef } from '@/lib/vector/vectorPathEdit';
import { projectVectorAnchors, projectVectorPolylines } from '@/lib/vector/vectorPathProjection';
import { GUIDE_SNAP_FADE_STEPS, guideSnapFadeStep, type GuideSnapMark } from '@/lib/shell/guideSnap';
import type { RulerTick } from '@/lib/shell/rulers';
import type { Guide } from '@/model/Guide';
import type { Layer } from '@/model/Layer';
import type { VectorContent } from '@/model/VectorContent';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { inkAlpha, inkCasing, inkHandleFill, strokeInk, type CanvasInk } from '@/ui/canvas/overlay/canvasInk';
import type { GuideDragSession, PenDraftAnchor } from '@/ui/canvas/hooks/interactionTypes';

import { RulerPointerMark } from './RulerPointerMark';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Vector, picker and guide painters             — Document-space geometry and labels for paths, anchors, picker readouts and guides.
//   2. Ruler chrome                                  — Two strip canvases paint ticks so pan and zoom touch no DOM tick nodes.
// Search for "── N." to jump.

export const RULER_TOP_HEIGHT = 24;
// ── 1. Vector, picker and guide painters ──────────────────────────────────

export const CANVAS_GUIDE_DRAFT_ID = '__canvas-guide-draft__';

export interface OverlayPolyline {
  points: readonly LocalPoint[];
  closed: boolean;
}

/** Below this ring radius the four marks would touch, so the ring stays plain. */
const LIQUIFY_MARK_MIN_RADIUS = 14;
const LIQUIFY_MARK_ARM = 4;

/**
 * Four small chevrons on the Liquify ring at the compass points: outward for
 * Grow, inward for Shrink, along the ring for Twirl. Screen y points down, so a
 * counterclockwise tangent at angle t is (sin t, -cos t).
 */
export function drawLiquifyRingMarks(
  context: CanvasRenderingContext2D,
  center: LocalPoint,
  radius: number,
  mark: LiquifyRingMark,
): void {
  if (mark === 'none' || radius < LIQUIFY_MARK_MIN_RADIUS) return;
  context.setLineDash([]);
  context.beginPath();
  for (let quarter = 0; quarter < 4; quarter += 1) {
    const outX = Math.round(Math.cos(quarter * Math.PI / 2));
    const outY = Math.round(Math.sin(quarter * Math.PI / 2));
    const radial = mark === 'out' ? 1 : mark === 'in' ? -1 : 0;
    const turn = mark === 'counterclockwise' ? 1 : mark === 'clockwise' ? -1 : 0;
    const dirX = outX * radial + outY * turn;
    const dirY = outY * radial - outX * turn;
    // Radial marks sit just off the ring, on the side the pixels move to; turning marks ride on it.
    const tipDistance = radius + radial * (LIQUIFY_MARK_ARM + 3);
    const tipX = center.x + outX * tipDistance;
    const tipY = center.y + outY * tipDistance;
    context.moveTo(tipX - (dirX - dirY) * LIQUIFY_MARK_ARM, tipY - (dirY + dirX) * LIQUIFY_MARK_ARM);
    context.lineTo(tipX, tipY);
    context.lineTo(tipX - (dirX + dirY) * LIQUIFY_MARK_ARM, tipY - (dirY - dirX) * LIQUIFY_MARK_ARM);
  }
  // The ring's own two inks, so the marks read on a light photo and a dark one.
  context.strokeStyle = 'rgba(0,0,0,0.7)';
  context.lineWidth = 3;
  context.stroke();
  context.strokeStyle = 'rgba(236,236,240,0.95)';
  context.lineWidth = 1.5;
  context.stroke();
  context.lineWidth = 1;
}

export function strokeDocumentPolylines(
  context: CanvasRenderingContext2D,
  toScreen: (point: LocalPoint) => LocalPoint,
  polylines: readonly OverlayPolyline[],
  canvasInk: CanvasInk,
  alpha = 1,
): void {
  for (const polyline of polylines) {
    if (polyline.points.length < 2) {
      continue;
    }

    context.beginPath();
    polyline.points.forEach((point, index) => {
      const screen = toScreen(point);

      if (index === 0) {
        context.moveTo(screen.x, screen.y);
      } else {
        context.lineTo(screen.x, screen.y);
      }
    });

    if (polyline.closed) {
      context.closePath();
    }

    strokeInk(context, canvasInk, alpha);
  }
}

/** The anchor square; the one that is selected or about to close the path is a size up, so color is not its only cue. */
function drawAnchorSquare(context: CanvasRenderingContext2D, center: LocalPoint, active: boolean): void {
  const half = active ? 4 : 3;
  context.fillRect(center.x - half, center.y - half, half * 2, half * 2);
  context.strokeRect(center.x - half, center.y - half, half * 2, half * 2);
}

/**
 * Anchor squares plus handle arms. `cursor` is the live pointer position; when it
 * is within the close radius of the first anchor that anchor lights up as the
 * closing target, the magnetic-lasso affordance.
 */
export function drawPenAnchors(
  context: CanvasRenderingContext2D,
  toScreen: (point: LocalPoint) => LocalPoint,
  anchors: readonly PenDraftAnchor[],
  cursor: LocalPoint | null,
  canvasInk: CanvasInk,
): void {
  const { ink } = canvasInk;
  const handleFill = inkHandleFill(canvasInk);
  const first = anchors[0];
  // Screen pixels per document pixel, read off the projection itself.
  const origin = first ? toScreen(first) : null;
  const step = first ? toScreen({ x: first.x + 1, y: first.y }) : null;
  const zoom = origin && step ? Math.hypot(step.x - origin.x, step.y - origin.y) : 1;
  const canClose = penDraftCanClose(anchors, cursor, zoom);

  for (const anchor of anchors) {
    const screen = toScreen(anchor);

    for (const handle of [anchor.hIn, anchor.hOut]) {
      if (!handle) {
        continue;
      }

      const handleScreen = toScreen(handle);
      context.setLineDash([]);
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(screen.x, screen.y);
      context.lineTo(handleScreen.x, handleScreen.y);
      strokeInk(context, canvasInk, 0.8);
      context.fillStyle = ink;
      context.beginPath();
      context.arc(handleScreen.x, handleScreen.y, 2.5, 0, Math.PI * 2);
      context.fill();
    }
  }

  anchors.forEach((anchor, index) => {
    const screen = toScreen(anchor);
    const isClosingTarget = index === 0 && canClose;
    context.fillStyle = isClosingTarget ? ink : handleFill;
    context.strokeStyle = ink;
    drawAnchorSquare(context, screen, isClosingTarget);
  });
}

/** One committed anchor in document space with its addressing triple preserved (IMP33). */
export interface VectorEditAnchor {
  ref: VectorAnchorRef;
  point: LocalPoint;
  hIn: LocalPoint | null;
  hOut: LocalPoint | null;
}

/**
 * Maps committed vector anchors from layer-local source pixels into document
 * space through the quad-aware layer transform (ADR 0012), so a warped shape
 * layer shows its anchors on the warped outline.
 *
 * `content` is explicit rather than read off the layer so the same function
 * maps committed geometry and a drag's `previewContent`, and the
 * (shape, subpath, anchor) triple survives the mapping — flattening it away is
 * what made "highlight *this* anchor" unreachable downstream.
 */
export function vectorAnchorsInDocumentSpace(layer: Layer, content: VectorContent): VectorEditAnchor[] {
  return projectVectorAnchors(layer, content).map((anchor) => ({
    ref: anchor.ref,
    point: anchor.documentPoint,
    hIn: anchor.hIn?.documentPoint ?? null,
    hOut: anchor.hOut?.documentPoint ?? null,
  }));
}

export function vectorPolylinesInDocumentSpace(layer: Layer, content: VectorContent): OverlayPolyline[] {
  return projectVectorPolylines(layer, content);
}

/**
 * Anchor squares plus handle arms for COMMITTED geometry, with the Direct
 * Selection highlight. Deliberately separate from {@link drawPenAnchors}: that
 * function draws the in-progress Pen draft, takes a flat anchor list, and is
 * not what this milestone is changing.
 */
export function drawVectorEditAnchors(
  context: CanvasRenderingContext2D,
  toScreen: (point: LocalPoint) => LocalPoint,
  anchors: readonly VectorEditAnchor[],
  selected: VectorAnchorRef | null,
  canvasInk: CanvasInk,
): void {
  const { ink } = canvasInk;
  const handleFill = inkHandleFill(canvasInk);
  for (const anchor of anchors) {
    const screen = toScreen(anchor.point);

    for (const handle of [anchor.hIn, anchor.hOut]) {
      if (!handle) {
        continue;
      }

      const handleScreen = toScreen(handle);
      context.setLineDash([]);
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(screen.x, screen.y);
      context.lineTo(handleScreen.x, handleScreen.y);
      strokeInk(context, canvasInk, 0.8);
      context.fillStyle = ink;
      context.beginPath();
      context.arc(handleScreen.x, handleScreen.y, 2.5, 0, Math.PI * 2);
      context.fill();
    }
  }

  for (const anchor of anchors) {
    const screen = toScreen(anchor.point);
    const isSelected = sameAnchorRef(anchor.ref, selected);
    context.fillStyle = isSelected ? ink : handleFill;
    context.strokeStyle = isSelected ? '#ffffff' : ink;
    drawAnchorSquare(context, screen, isSelected);
  }
}

export function guidesWithDraft(guides: readonly Guide[], draft: Pick<GuideDragSession, 'guideId' | 'orientation' | 'position'> | null): Guide[] {
  const displayed = guides.map((guide) => (
    draft?.guideId === guide.id ? { ...guide, position: draft.position } : guide
  ));

  if (draft?.guideId === null) {
    displayed.push({
      id: CANVAS_GUIDE_DRAFT_ID,
      orientation: draft.orientation,
      position: draft.position,
    });
  }

  return displayed;
}

export interface GuideStroke {
  lineWidth: number;
  strokeStyle: string;
}

/**
 * How a guide is painted. `active` means the guide is focused, being dragged,
 * or is the ruler draft under the pointer.
 *
 * The state rides on the stroke WIDTH, never on a second hue: a doubled line is
 * perceptible on a light frame, a dark frame or a busy one.
 */
export function guideStrokeStyle(active: boolean, { ink }: CanvasInk): GuideStroke {
  return { lineWidth: active ? 2 : 1, strokeStyle: ink };
}

const SNAP_MARK_MIN_PX = 16;

/**
 * Lights the stretch of a guide where something just snapped, then fades it. The
 * mark is thicker than any guide and cased, so it reads on a light or dark photo.
 */
export function drawGuideSnapMarks(
  context: CanvasRenderingContext2D,
  view: { readonly panX: number; readonly panY: number; readonly zoom: number },
  canvas: { readonly width: number; readonly height: number },
  marks: readonly GuideSnapMark[],
  { now, reducedMotion }: { readonly now: number; readonly reducedMotion: boolean },
  canvasInk: CanvasInk,
): void {
  context.save();
  context.beginPath();
  context.rect(view.panX, view.panY, canvas.width * view.zoom, canvas.height * view.zoom);
  context.clip();
  context.setLineDash([]);
  for (const mark of marks) {
    const alpha = 1 - guideSnapFadeStep(mark.since, now, reducedMotion) / GUIDE_SNAP_FADE_STEPS;
    if (alpha <= 0) continue;
    const vertical = mark.orientation === 'vertical';
    const line = Math.round((vertical ? view.panX : view.panY) + mark.position * view.zoom) + 0.5;
    const crossPan = vertical ? view.panY : view.panX;
    const middle = crossPan + ((mark.from + mark.to) / 2) * view.zoom;
    const half = Math.max(SNAP_MARK_MIN_PX, (mark.to - mark.from) * view.zoom) / 2;
    context.beginPath();
    if (vertical) {
      context.moveTo(line, middle - half);
      context.lineTo(line, middle + half);
    } else {
      context.moveTo(middle - half, line);
      context.lineTo(middle + half, line);
    }
    context.lineWidth = 6;
    context.strokeStyle = inkCasing(canvasInk, 0.6 * alpha);
    context.stroke();
    context.lineWidth = 4;
    context.strokeStyle = inkAlpha(canvasInk.ink, alpha);
    context.stroke();
  }
  context.restore();
}

/** What a mouse can do with a guide. The keys are in its accessible name. */
export function guideTooltip(guide: Guide): string {
  return (guide.orientation === 'vertical' ? 'Vertical' : 'Horizontal') + ' guide at ' + Math.round(guide.position).toString()
    + ' px · drag to move, double-click to type a position, Delete removes';
}

export function guideAccessibleLabel(guide: Guide): string {
  const orientation = guide.orientation === 'vertical' ? 'Vertical' : 'Horizontal';

  return orientation + ' guide at ' + Math.round(guide.position).toString() + ' px · drag to move, arrows nudge (Shift ×10), Delete removes';
}

/**
 * The live-region half of a guide's identity. `guideAccessibleLabel` stays the
 * button's NAME — identity plus instructions is a correct name, and
 * `CANVAS_GUIDE_INSTRUCTIONS` already carries the description — while a move
 * announces only what moved. Reading the manual back on every arrow key put the
 * one fact that changed last, twenty-five words in.
 */
export function guidePositionAnnouncement(guide: Guide): string {
  const orientation = guide.orientation === 'vertical' ? 'Vertical' : 'Horizontal';

  return orientation + ' guide at ' + Math.round(guide.position).toString() + ' pixels.';
}

export const RULER_LEFT_WIDTH = 28;
/** Tick lengths. The 10 px labels end 10 px from the ruler's inner edge, so a longer major tick runs into its own number. */
const RULER_MAJOR_TICK = 8;
const RULER_MINOR_TICK = 4;
/** Ticks are the label ink, softened: the theme's hairline border is 6% white in Dark, which no one could see here. */
const RULER_TICK_ALPHA = 0.55;
const RULER_FONT = "10px -apple-system, BlinkMacSystemFont, 'SF Pro Text', Inter, system-ui, sans-serif";

// ── 2. Ruler chrome ───────────────────────────────────────────────────────

export function RulerOverlay({
  canvasHeight,
  canvasWidth,
  dpr,
  horizontalTicks,
  verticalTicks,
}: {
  canvasHeight?: number;
  canvasWidth?: number;
  dpr?: number;
  horizontalTicks: RulerTick[];
  verticalTicks: RulerTick[];
}) {
  const horizontalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const verticalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const paletteRef = useRef<{ inkColor: string; themeKey: string } | null>(null);

  // The OS appearance can flip under the System theme without any prop changing.
  const [themeRepaint, setThemeRepaint] = useState(0);
  useEffect(() => {
    const repaint = () => setThemeRepaint((count) => count + 1);
    window.addEventListener(APPEARANCE_RESOLVED_EVENT, repaint);
    return () => window.removeEventListener(APPEARANCE_RESOLVED_EVENT, repaint);
  }, []);

  useLayoutEffect(() => {
    const horizontalCanvas = horizontalCanvasRef.current;
    const verticalCanvas = verticalCanvasRef.current;
    if (!horizontalCanvas && !verticalCanvas) {
      return;
    }

    const root = globalThis.document?.documentElement;
    const themeKey = root?.getAttribute('data-theme') ?? 'dark';
    let palette = paletteRef.current;
    if (!palette || palette.themeKey !== themeKey) {
      const styles = root && typeof globalThis.getComputedStyle === 'function'
        ? globalThis.getComputedStyle(root)
        : null;
      palette = {
        inkColor: styles?.getPropertyValue('--ruler-ink').trim() || '#8b8b90',
        themeKey,
      };
      paletteRef.current = palette;
    }

    const scale = Math.max(1, dpr ?? globalThis.devicePixelRatio ?? 1);

    if (horizontalCanvas) {
      const cssWidth = Math.max(1, Math.round(canvasWidth ?? horizontalCanvas.clientWidth));
      const targetWidth = Math.max(1, Math.round(cssWidth * scale));
      const targetHeight = Math.max(1, Math.round(RULER_TOP_HEIGHT * scale));
      if (horizontalCanvas.width !== targetWidth || horizontalCanvas.height !== targetHeight) {
        horizontalCanvas.width = targetWidth;
        horizontalCanvas.height = targetHeight;
      }
      const context = horizontalCanvas.getContext('2d');
      if (context) {
        context.setTransform(scale, 0, 0, scale, 0, 0);
        context.clearRect(0, 0, cssWidth, RULER_TOP_HEIGHT);
        context.fillStyle = palette.inkColor;
        context.globalAlpha = RULER_TICK_ALPHA;
        // Whole pixels, the same rounding as the guide lines, so a tick is crisp and meets its guide.
        for (const tick of horizontalTicks) {
          const tickHeight = tick.major ? RULER_MAJOR_TICK : RULER_MINOR_TICK;
          context.fillRect(Math.round(tick.position), RULER_TOP_HEIGHT - tickHeight, 1, tickHeight);
        }
        context.globalAlpha = 1;
        context.font = RULER_FONT;
        context.textAlign = 'center';
        context.textBaseline = 'top';
        for (const tick of horizontalTicks) {
          if (tick.label) {
            context.fillText(tick.label, tick.position, 4);
          }
        }
      }
    }

    if (verticalCanvas) {
      const cssHeight = Math.max(
        1,
        Math.round(canvasHeight !== undefined ? Math.max(0, canvasHeight - RULER_TOP_HEIGHT) : verticalCanvas.clientHeight),
      );
      const targetWidth = Math.max(1, Math.round(RULER_LEFT_WIDTH * scale));
      const targetHeight = Math.max(1, Math.round(cssHeight * scale));
      if (verticalCanvas.width !== targetWidth || verticalCanvas.height !== targetHeight) {
        verticalCanvas.width = targetWidth;
        verticalCanvas.height = targetHeight;
      }
      const context = verticalCanvas.getContext('2d');
      if (context) {
        context.setTransform(scale, 0, 0, scale, 0, 0);
        context.clearRect(0, 0, RULER_LEFT_WIDTH, cssHeight);
        context.fillStyle = palette.inkColor;
        context.globalAlpha = RULER_TICK_ALPHA;
        for (const tick of verticalTicks) {
          const tickWidth = tick.major ? RULER_MAJOR_TICK : RULER_MINOR_TICK;
          context.fillRect(RULER_LEFT_WIDTH - tickWidth, Math.round(tick.position) - RULER_TOP_HEIGHT, tickWidth, 1);
        }
        context.globalAlpha = 1;
        context.font = RULER_FONT;
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        for (const tick of verticalTicks) {
          if (tick.label) {
            context.save();
            context.translate(10, tick.position - RULER_TOP_HEIGHT);
            context.rotate(-Math.PI / 2);
            context.fillText(tick.label, 0, 0);
            context.restore();
          }
        }
      }
    }
  }, [canvasHeight, canvasWidth, dpr, horizontalTicks, themeRepaint, verticalTicks]);

  return (
    <>
      <div className="graphite-ruler pointer-events-none absolute left-0 right-0 top-0 z-10 h-6 overflow-hidden border-b border-strong bg-panel backdrop-blur-sm" data-canvas-horizontal-ruler="true">
        <canvas aria-hidden="true" className="block h-full w-full" ref={horizontalCanvasRef} />
        <RulerPointerMark axis="x" />
        <div
          aria-hidden="true"
          className="graphite-ruler absolute inset-y-0 left-0 z-10 flex w-7 select-none items-center justify-center border-r border-strong bg-panel-raised text-[10px] leading-none text-ruler-ink"
        >
          px
        </div>
      </div>
      <div className="graphite-ruler pointer-events-none absolute bottom-0 left-0 top-6 z-10 w-7 overflow-hidden border-r border-strong bg-panel backdrop-blur-sm">
        <canvas aria-hidden="true" className="block h-full w-full" ref={verticalCanvasRef} />
        <RulerPointerMark axis="y" stripOffset={RULER_TOP_HEIGHT} />
      </div>
    </>
  );
}
