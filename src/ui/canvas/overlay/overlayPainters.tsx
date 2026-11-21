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

import { useLayoutEffect, useRef } from 'react';

import { penAnchorsClose } from '@/lib/shell/penDraft';
import { sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { sameAnchorRef, type VectorAnchorRef } from '@/lib/vector/vectorPathEdit';
import { projectVectorAnchors, projectVectorPolylines } from '@/lib/vector/vectorPathProjection';
import type { RulerTick } from '@/lib/shell/rulers';
import type { PickedColorReadout } from '@/model/EditorValueTypes';
import type { Guide } from '@/model/Guide';
import type { Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import type { VectorContent } from '@/model/VectorContent';
import { coverageToTextureBytes } from '@/tools/paint/brush';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import type { GuideDragSession, PenDraftAnchor } from '@/ui/canvas/hooks/interactionTypes';
import { selectionValue, type DrawableTarget } from '@/ui/canvas/pixelOps/coverage';
import { gridText } from '@/lib/shell/copyFormat';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Vector, picker and guide painters             — Document-space geometry and labels for paths, anchors, picker readouts and guides.
//   2. Ruler chrome                                  — Two strip canvases paint ticks so pan and zoom touch no DOM tick nodes.
// Search for "── N." to jump.

const RULER_TOP_HEIGHT = 24;
// ── 1. Vector, picker and guide painters ──────────────────────────────────

export const CANVAS_GUIDE_DRAFT_ID = '__canvas-guide-draft__';

export interface OverlayPolyline {
  points: readonly LocalPoint[];
  closed: boolean;
}

export function strokeDocumentPolylines(
  context: CanvasRenderingContext2D,
  toScreen: (point: LocalPoint) => LocalPoint,
  polylines: readonly OverlayPolyline[],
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

    context.stroke();
  }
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
): void {
  const first = anchors[0];
  const canClose = anchors.length >= 2 && Boolean(first) && cursor !== null && penAnchorsClose(first as PenDraftAnchor, cursor);

  for (const anchor of anchors) {
    const screen = toScreen(anchor);

    for (const handle of [anchor.hIn, anchor.hOut]) {
      if (!handle) {
        continue;
      }

      const handleScreen = toScreen(handle);
      context.setLineDash([]);
      context.lineWidth = 1;
      context.strokeStyle = 'rgba(122,168,255,0.8)';
      context.beginPath();
      context.moveTo(screen.x, screen.y);
      context.lineTo(handleScreen.x, handleScreen.y);
      context.stroke();
      context.fillStyle = '#7aa8ff';
      context.beginPath();
      context.arc(handleScreen.x, handleScreen.y, 2.5, 0, Math.PI * 2);
      context.fill();
    }
  }

  anchors.forEach((anchor, index) => {
    const screen = toScreen(anchor);
    const isClosingTarget = index === 0 && canClose;
    context.fillStyle = isClosingTarget ? '#3b82f6' : '#1f1f22';
    context.strokeStyle = '#5a98ff';
    context.fillRect(screen.x - 3, screen.y - 3, 6, 6);
    context.strokeRect(screen.x - 3, screen.y - 3, 6, 6);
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
): void {
  for (const anchor of anchors) {
    const screen = toScreen(anchor.point);

    for (const handle of [anchor.hIn, anchor.hOut]) {
      if (!handle) {
        continue;
      }

      const handleScreen = toScreen(handle);
      context.setLineDash([]);
      context.lineWidth = 1;
      context.strokeStyle = 'rgba(122,168,255,0.8)';
      context.beginPath();
      context.moveTo(screen.x, screen.y);
      context.lineTo(handleScreen.x, handleScreen.y);
      context.stroke();
      context.fillStyle = '#7aa8ff';
      context.beginPath();
      context.arc(handleScreen.x, handleScreen.y, 2.5, 0, Math.PI * 2);
      context.fill();
    }
  }

  for (const anchor of anchors) {
    const screen = toScreen(anchor.point);
    const isSelected = sameAnchorRef(anchor.ref, selected);
    context.fillStyle = isSelected ? '#3b82f6' : '#1f1f22';
    context.strokeStyle = isSelected ? '#93bbff' : '#5a98ff';
    context.fillRect(screen.x - 3, screen.y - 3, 6, 6);
    context.strokeRect(screen.x - 3, screen.y - 3, 6, 6);
  }
}

export function pickerTargetShortLabel(target: PickedColorReadout['target']): string {
  return target === 'foreground' ? 'FG' : 'BG';
}

export function pickerSourceShortLabel(source: PickedColorReadout['source']): string {
  return source === 'merged' ? 'Merged' : 'Layer';
}

export function pickerSampleSizeShortLabel(sampleSize: PickedColorReadout['sampleSize']): string {
  return sampleSize === 1 ? 'Point' : gridText(sampleSize);
}

export function eraseCoverageForTarget(target: DrawableTarget, documentSelection: Selection | null): Uint8Array {
  const data = new Float32Array(target.width * target.height);

  for (let y = 0; y < target.height; y += 1) {
    for (let x = 0; x < target.width; x += 1) {
      const documentPoint = sourceToDocumentPoint(target.layer, { x: x + 0.5, y: y + 0.5 });
      data[y * target.width + x] = selectionValue(documentSelection, documentPoint.x, documentPoint.y);
    }
  }

  return coverageToTextureBytes(data);
}

export function guidesWithDraft(guides: readonly Guide[], draft: GuideDragSession | null): Guide[] {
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
 * The two hues are `--accent` and `--accent-hover`, which measure 1.56:1
 * against each other — well under the 3:1 a state change needs to be seen on
 * an arbitrary photograph. So the state rides on the stroke WIDTH: a doubled
 * line is perceptible independently of hue, on a light frame, a dark frame or
 * a busy one, and the brighter hue then reinforces it. Values are canvas2d
 * paint literals because a 2D context cannot read a CSS custom property.
 */
export function guideStrokeStyle(active: boolean): GuideStroke {
  return active
    ? { lineWidth: 2, strokeStyle: '#7aa8ff' }
    : { lineWidth: 1, strokeStyle: '#3b82f6' };
}

export function guideAccessibleLabel(guide: Guide): string {
  const orientation = guide.orientation === 'vertical' ? 'Vertical' : 'Horizontal';
  const arrows = guide.orientation === 'vertical' ? 'Left and Right' : 'Up and Down';

  return orientation + ' guide at ' + Math.round(guide.position).toString() + ' pixels. Use the Move tool to drag it, ' + arrows + ' arrows to nudge, Shift for 10 pixels, or Delete to remove.';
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

const RULER_LEFT_WIDTH = 28;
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
  const paletteRef = useRef<{ inkColor: string; themeKey: string; tickColor: string } | null>(null);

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
        tickColor: styles?.getPropertyValue('--border').trim() || 'rgba(255, 255, 255, 0.06)',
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
        context.fillStyle = palette.tickColor;
        for (const tick of horizontalTicks) {
          const tickHeight = tick.major ? 12 : 6;
          context.fillRect(tick.position, RULER_TOP_HEIGHT - tickHeight, 1, tickHeight);
        }
        context.fillStyle = palette.inkColor;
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
        context.fillStyle = palette.tickColor;
        for (const tick of verticalTicks) {
          const tickWidth = tick.major ? 12 : 6;
          context.fillRect(RULER_LEFT_WIDTH - tickWidth, tick.position - RULER_TOP_HEIGHT, tickWidth, 1);
        }
        context.fillStyle = palette.inkColor;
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
  }, [canvasHeight, canvasWidth, dpr, horizontalTicks, verticalTicks]);

  return (
    <>
      <div className="graphite-ruler pointer-events-none absolute left-0 right-0 top-0 z-10 h-6 overflow-hidden border-b border-strong bg-panel backdrop-blur-sm" data-canvas-horizontal-ruler="true">
        <canvas aria-hidden="true" className="block h-full w-full" ref={horizontalCanvasRef} />
        <div className="graphite-ruler absolute inset-y-0 left-0 z-10 w-7 border-r border-strong bg-panel-raised" />
      </div>
      <div className="graphite-ruler pointer-events-none absolute bottom-0 left-0 top-6 z-10 w-7 overflow-hidden border-r border-strong bg-panel backdrop-blur-sm">
        <canvas aria-hidden="true" className="block h-full w-full" ref={verticalCanvasRef} />
      </div>
    </>
  );
}

