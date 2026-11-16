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
import type { Selection, SelectionBounds } from '@/model/Selection';
import {
  advanceSelectionBlockSummaryBuilder,
  getOrCreateSelectionBlockSummaryBuilder,
  getReducedSelectionPreviewGrid,
  getSelectionBlockSummary,
  SELECTION_BLOCK_INSIDE,
  SELECTION_BLOCK_MIXED,
  SELECTION_BLOCK_OUTSIDE,
  SELECTION_BLOCK_SIZE,
  type IncrementalSelectionBlockSummaryBuilder,
  type ReducedSelectionPreviewGrid,
  type SelectionBlockSummary,
} from '@/model/selectionBlockSummary';
import type { VectorContent } from '@/model/VectorContent';
import { coverageToTextureBytes } from '@/tools/paint/brush';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import type { GuideDragSession, PenDraftAnchor } from '@/ui/canvas/hooks/interactionTypes';
import { selectionValue, type DrawableTarget } from '@/ui/canvas/pixelOps/coverage';
import { gridText } from '@/lib/shell/copyFormat';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Vector, picker and guide painters             — Document-space geometry and labels for paths, anchors, picker readouts and guides.
//   2. Ruler chrome                                  — Two strip canvases paint ticks so pan and zoom touch no DOM tick nodes.
//   3. Large-selection coverage and animated outline — Screen-grid coverage and an incremental raster keep multi-megapixel marching ants off the per-pixel path.
//   4. Selection boundary and marching ants          — Cached document-space edges, boundary reuse and the final outline draw.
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
      <div className="graphite-ruler pointer-events-none absolute left-0 right-0 top-0 z-10 h-6 overflow-hidden border-b border-strong bg-panel backdrop-blur-sm">
        <canvas aria-hidden="true" className="block h-full w-full" ref={horizontalCanvasRef} />
        <div className="graphite-ruler absolute inset-y-0 left-0 z-10 w-7 border-r border-strong bg-panel-raised" />
      </div>
      <div className="graphite-ruler pointer-events-none absolute bottom-0 left-0 top-6 z-10 w-7 overflow-hidden border-r border-strong bg-panel backdrop-blur-sm">
        <canvas aria-hidden="true" className="block h-full w-full" ref={verticalCanvasRef} />
      </div>
    </>
  );
}

const MAX_SELECTION_BOUNDARY_SEGMENTS = 200_000;
const MAX_REDUCED_PREVIEW_BOUNDARY_SEGMENTS = 40_000;
const MAX_SELECTION_BOUNDARY_RASTER_PIXELS = 4_000_000;
const LARGE_SELECTION_AREA_THRESHOLD = 500_000;
const BOUNDARY_INITIAL_BUDGET_MS = 8;
const BOUNDARY_SLICE_BUDGET_MS = 8;

export interface AnimatedSelectionRasterState {
  readonly appearance: 'committed' | 'preview';
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  readonly drawHeight: number;
  readonly drawWidth: number;
  readonly rasterScale: number;
  readonly width: number;
  readonly height: number;
  readonly screenMinX: number;
  readonly screenMaxX: number;
  readonly screenMinY: number;
  readonly screenMaxY: number;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly sourceData: Float32Array;
  readonly zoomX: number;
  readonly zoomY: number;
  readonly panX: number;
  readonly panY: number;
  readonly selection: Selection | null;
  readonly coverage: Uint8Array;
  readonly imageData: ImageData;
  edgeIndices: Uint32Array;
  edgePhase: Uint8Array;
  dirtyMinX: number;
  dirtyMinY: number;
  dirtyMaxX: number;
  dirtyMaxY: number;
  paintedStep: number;
  summaryBuilder: IncrementalSelectionBlockSummaryBuilder | null;
  nextExactRow: number;
  complete: boolean;
}

export type SelectionBoundary =
  | { readonly kind: 'path'; readonly path: Path2D }
  | {
    readonly canvas: HTMLCanvasElement;
    readonly drawHeight: number;
    readonly drawWidth: number;
    readonly kind: 'raster';
  }
  | {
    readonly kind: 'animated-raster';
    readonly state: AnimatedSelectionRasterState;
  };

// ── 3. Large-selection coverage and animated outline ──────────────────────

function createPath2D(): Path2D {
  if (typeof Path2D === 'function') {
    return new Path2D();
  }
  return {
    moveTo() {},
    lineTo() {},
  } as unknown as Path2D;
}

/**
 * Evaluates screen-pixel selection coverage over `[rowStart..rowEnd]` using an
 * `8×8` `SelectionBlockSummary` so interior and exterior blocks skip per-pixel
 * mask reads while mixed contour blocks evaluate the exact `>= 0.5` rule.
 */
export function buildBlockAcceleratedScreenCoverage(options: {
  readonly coverage: Uint8Array;
  readonly width: number;
  readonly screenMinX: number;
  readonly screenMaxX: number;
  readonly rowStart: number;
  readonly rowEnd: number;
  readonly rasterScale: number;
  readonly panX: number;
  readonly panY: number;
  readonly zoomX: number;
  readonly zoomY: number;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly sourceData: Float32Array;
  readonly summary: SelectionBlockSummary | null;
  readonly budgetMs?: number;
  readonly now?: () => number;
}): number {
  const {
    coverage,
    width,
    screenMinX,
    screenMaxX,
    rowStart,
    rowEnd,
    rasterScale,
    panX,
    panY,
    zoomX,
    zoomY,
    sourceWidth,
    sourceHeight,
    sourceData,
    summary,
  } = options;
  const now = options.now ?? (() => performance.now());
  const deadline = options.budgetMs !== undefined ? now() + Math.max(0.5, options.budgetMs) : Number.POSITIVE_INFINITY;

  for (let y = rowStart; y <= rowEnd; y += 1) {
    const screenTop = y / rasterScale;
    const screenBottom = (y + 1) / rasterScale;
    const minY = Math.max(0, Math.floor((screenTop - panY) / zoomY));
    const maxY = Math.min(sourceHeight - 1, Math.ceil((screenBottom - panY) / zoomY) - 1);
    const dstRow = y * width;

    if (maxY < minY) {
      coverage.fill(0, dstRow + screenMinX, dstRow + screenMaxX + 1);
    } else if (summary) {
      const by0 = minY >> 3;
      const by1 = maxY >> 3;
      const states = summary.states;
      const cols = summary.cols;

      for (let x = screenMinX; x <= screenMaxX; x += 1) {
        const screenLeft = x / rasterScale;
        const screenRight = (x + 1) / rasterScale;
        const minX = Math.max(0, Math.floor((screenLeft - panX) / zoomX));
        const maxX = Math.min(sourceWidth - 1, Math.ceil((screenRight - panX) / zoomX) - 1);
        if (maxX < minX) {
          coverage[dstRow + x] = 0;
          continue;
        }

        const bx0 = minX >> 3;
        const bx1 = maxX >> 3;
        let selected = false;
        let hasMixed = false;

        for (let by = by0; by <= by1 && !selected; by += 1) {
          const blockRow = by * cols;
          for (let bx = bx0; bx <= bx1; bx += 1) {
            const blockState = states[blockRow + bx]!;
            if (blockState === SELECTION_BLOCK_INSIDE) {
              selected = true;
              break;
            }
            if (blockState === SELECTION_BLOCK_MIXED) {
              hasMixed = true;
            }
          }
        }

        if (!selected && hasMixed) {
          for (let by = by0; by <= by1 && !selected; by += 1) {
            const blockRow = by * cols;
            const sy0 = Math.max(minY, by * SELECTION_BLOCK_SIZE);
            const sy1 = Math.min(maxY, (by + 1) * SELECTION_BLOCK_SIZE - 1);

            for (let bx = bx0; bx <= bx1 && !selected; bx += 1) {
              if (states[blockRow + bx] !== SELECTION_BLOCK_MIXED) {
                continue;
              }
              const sx0 = Math.max(minX, bx * SELECTION_BLOCK_SIZE);
              const sx1 = Math.min(maxX, (bx + 1) * SELECTION_BLOCK_SIZE - 1);

              for (let sy = sy0; sy <= sy1 && !selected; sy += 1) {
                const srcRow = sy * sourceWidth;
                for (let sx = sx0; sx <= sx1; sx += 1) {
                  if ((sourceData[srcRow + sx] ?? 0) >= 0.5) {
                    selected = true;
                    break;
                  }
                }
              }
            }
          }
        }

        coverage[dstRow + x] = selected ? 1 : 0;
      }
    } else {
      for (let x = screenMinX; x <= screenMaxX; x += 1) {
        const screenLeft = x / rasterScale;
        const screenRight = (x + 1) / rasterScale;
        const minX = Math.max(0, Math.floor((screenLeft - panX) / zoomX));
        const maxX = Math.min(sourceWidth - 1, Math.ceil((screenRight - panX) / zoomX) - 1);
        if (maxX < minX) {
          coverage[dstRow + x] = 0;
          continue;
        }

        let selected = false;
        for (let sourceY = minY; sourceY <= maxY && !selected; sourceY += 1) {
          const row = sourceY * sourceWidth;
          for (let sourceX = minX; sourceX <= maxX; sourceX += 1) {
            if ((sourceData[row + sourceX] ?? 0) >= 0.5) {
              selected = true;
              break;
            }
          }
        }
        coverage[dstRow + x] = selected ? 1 : 0;
      }
    }

    if (y > rowStart && ((y - rowStart) & 31) === 31 && y < rowEnd && now() >= deadline) {
      return y + 1;
    }
  }

  return rowEnd + 1;
}

function buildCoarseCenterScreenCoverage(
  coverage: Uint8Array,
  width: number,
  screenMinX: number,
  screenMaxX: number,
  screenMinY: number,
  screenMaxY: number,
  rasterScale: number,
  panX: number,
  panY: number,
  zoomX: number,
  zoomY: number,
  sourceWidth: number,
  sourceHeight: number,
  sourceData: Float32Array,
): void {
  for (let y = screenMinY; y <= screenMaxY; y += 1) {
    const centerScreenY = (y + 0.5) / rasterScale;
    const sourceY = Math.floor((centerScreenY - panY) / zoomY);
    const dstRow = y * width;
    if (sourceY < 0 || sourceY >= sourceHeight) {
      coverage.fill(0, dstRow + screenMinX, dstRow + screenMaxX + 1);
      continue;
    }

    const srcRow = sourceY * sourceWidth;
    for (let x = screenMinX; x <= screenMaxX; x += 1) {
      const centerScreenX = (x + 0.5) / rasterScale;
      const sourceX = Math.floor((centerScreenX - panX) / zoomX);
      coverage[dstRow + x] = (
        sourceX >= 0
        && sourceX < sourceWidth
        && (sourceData[srcRow + sourceX] ?? 0) >= 0.5
      ) ? 1 : 0;
    }
  }
}

export function extractScreenCoverageBoundaryEdges(
  coverage: Uint8Array,
  width: number,
  height: number,
  screenMinX: number,
  screenMaxX: number,
  screenMinY: number,
  maxValidY: number,
): {
  readonly edgeIndices: Uint32Array;
  readonly edgePhase: Uint8Array;
  readonly dirtyMinX: number;
  readonly dirtyMinY: number;
  readonly dirtyMaxX: number;
  readonly dirtyMaxY: number;
} {
  const clampedMaxY = Math.min(height - 1, maxValidY);
  let count = 0;

  for (let y = screenMinY; y <= clampedMaxY; y += 1) {
    const row = y * width;
    for (let x = screenMinX; x <= screenMaxX; x += 1) {
      const index = row + x;
      if (!coverage[index]) continue;

      if (
        x === 0
        || y === 0
        || x === width - 1
        || y === height - 1
        || !coverage[index - 1]
        || !coverage[index + 1]
        || !coverage[index - width]
        || !coverage[index + width]
      ) {
        count += 1;
      }
    }
  }

  const edgeIndices = new Uint32Array(count);
  const edgePhase = new Uint8Array(count);
  if (count === 0) {
    return {
      edgeIndices,
      edgePhase,
      dirtyMinX: 0,
      dirtyMinY: 0,
      dirtyMaxX: -1,
      dirtyMaxY: -1,
    };
  }

  let dirtyMinX = width;
  let dirtyMinY = height;
  let dirtyMaxX = -1;
  let dirtyMaxY = -1;
  let cursor = 0;

  for (let y = screenMinY; y <= clampedMaxY; y += 1) {
    const row = y * width;
    for (let x = screenMinX; x <= screenMaxX; x += 1) {
      const index = row + x;
      if (!coverage[index]) continue;

      if (
        x === 0
        || y === 0
        || x === width - 1
        || y === height - 1
        || !coverage[index - 1]
        || !coverage[index + 1]
        || !coverage[index - width]
        || !coverage[index + width]
      ) {
        edgeIndices[cursor] = index;
        edgePhase[cursor] = (x + y) & 7;
        cursor += 1;
        if (x < dirtyMinX) dirtyMinX = x;
        if (x > dirtyMaxX) dirtyMaxX = x;
        if (y < dirtyMinY) dirtyMinY = y;
        if (y > dirtyMaxY) dirtyMaxY = y;
      }
    }
  }

  return {
    edgeIndices,
    edgePhase,
    dirtyMinX,
    dirtyMinY,
    dirtyMaxX,
    dirtyMaxY,
  };
}

function clearPreviousEdgesInImageData(state: AnimatedSelectionRasterState): void {
  const data = state.imageData.data;
  const prevEdges = state.edgeIndices;
  for (let i = 0; i < prevEdges.length; i += 1) {
    const pixel = prevEdges[i]! * 4;
    data[pixel] = 0;
    data[pixel + 1] = 0;
    data[pixel + 2] = 0;
    data[pixel + 3] = 0;
  }
}

function rebuildAnimatedRasterEdges(state: AnimatedSelectionRasterState, maxValidY: number): void {
  const prevMinX = state.dirtyMinX;
  const prevMinY = state.dirtyMinY;
  const prevMaxX = state.dirtyMaxX;
  const prevMaxY = state.dirtyMaxY;
  clearPreviousEdgesInImageData(state);

  const extracted = extractScreenCoverageBoundaryEdges(
    state.coverage,
    state.width,
    state.height,
    state.screenMinX,
    state.screenMaxX,
    state.screenMinY,
    maxValidY,
  );
  state.edgeIndices = extracted.edgeIndices;
  state.edgePhase = extracted.edgePhase;

  if (prevMaxX >= prevMinX && prevMaxY >= prevMinY) {
    if (extracted.dirtyMaxX >= extracted.dirtyMinX) {
      state.dirtyMinX = Math.min(prevMinX, extracted.dirtyMinX);
      state.dirtyMinY = Math.min(prevMinY, extracted.dirtyMinY);
      state.dirtyMaxX = Math.max(prevMaxX, extracted.dirtyMaxX);
      state.dirtyMaxY = Math.max(prevMaxY, extracted.dirtyMaxY);
    } else {
      state.dirtyMinX = prevMinX;
      state.dirtyMinY = prevMinY;
      state.dirtyMaxX = prevMaxX;
      state.dirtyMaxY = prevMaxY;
    }
  } else {
    state.dirtyMinX = extracted.dirtyMinX;
    state.dirtyMinY = extracted.dirtyMinY;
    state.dirtyMaxX = extracted.dirtyMaxX;
    state.dirtyMaxY = extracted.dirtyMaxY;
  }

  state.paintedStep = -1;
}

function paintAnimatedRasterPhase(state: AnimatedSelectionRasterState, phase: number): void {
  const step = ((Math.floor(phase) % 8) + 8) % 8;
  if (state.paintedStep === step) {
    return;
  }
  state.paintedStep = step;

  const edges = state.edgeIndices;
  const phases = state.edgePhase;
  const data = state.imageData.data;

  if (state.appearance === 'preview') {
    for (let i = 0; i < edges.length; i += 1) {
      const pixel = edges[i]! * 4;
      const dark = ((phases[i]! - step) & 7) < 3;
      data[pixel] = dark ? 14 : 122;
      data[pixel + 1] = dark ? 14 : 168;
      data[pixel + 2] = dark ? 16 : 255;
      data[pixel + 3] = dark ? 89 : 174;
    }
  } else {
    for (let i = 0; i < edges.length; i += 1) {
      const pixel = edges[i]! * 4;
      const light = ((phases[i]! - step) & 7) < 4;
      const channel = light ? 255 : 0;
      data[pixel] = channel;
      data[pixel + 1] = channel;
      data[pixel + 2] = channel;
      data[pixel + 3] = light ? 242 : 230;
    }
  }

  if (state.dirtyMaxX >= state.dirtyMinX && state.dirtyMaxY >= state.dirtyMinY) {
    state.context.putImageData(
      state.imageData,
      0,
      0,
      state.dirtyMinX,
      state.dirtyMinY,
      state.dirtyMaxX - state.dirtyMinX + 1,
      state.dirtyMaxY - state.dirtyMinY + 1,
    );
  }
}

/**
 * Advances an incrementally built selection boundary by at most `budgetMs` on a
 * single animation frame. Returns `true` when new outline data was produced so
 * the caller repaints even under `prefers-reduced-motion`.
 */
export function advanceSelectionBoundary(
  boundary: SelectionBoundary,
  budgetMs = BOUNDARY_SLICE_BUDGET_MS,
  now: () => number = () => performance.now(),
): boolean {
  if (boundary.kind !== 'animated-raster' || boundary.state.complete) {
    return false;
  }

  const state = boundary.state;
  const start = now();
  let summary = state.selection ? getSelectionBlockSummary(state.selection) : null;

  if (!summary && state.summaryBuilder) {
    summary = advanceSelectionBlockSummaryBuilder(state.summaryBuilder, budgetMs, now);
    if (!summary) {
      return false;
    }
    state.summaryBuilder = null;
  }

  const remainingMs = Math.max(1, budgetMs - (now() - start));
  if (state.nextExactRow === state.screenMinY) {
    state.coverage.fill(0);
  }

  const nextRow = buildBlockAcceleratedScreenCoverage({
    coverage: state.coverage,
    width: state.width,
    screenMinX: state.screenMinX,
    screenMaxX: state.screenMaxX,
    rowStart: state.nextExactRow,
    rowEnd: state.screenMaxY,
    rasterScale: state.rasterScale,
    panX: state.panX,
    panY: state.panY,
    zoomX: state.zoomX,
    zoomY: state.zoomY,
    sourceWidth: state.sourceWidth,
    sourceHeight: state.sourceHeight,
    sourceData: state.sourceData,
    summary,
    budgetMs: remainingMs,
    now,
  });

  state.nextExactRow = nextRow;
  if (nextRow > state.screenMaxY) {
    state.complete = true;
    rebuildAnimatedRasterEdges(state, state.screenMaxY);
  } else {
    rebuildAnimatedRasterEdges(state, nextRow - 1);
  }
  return true;
}

function createAnimatedRasterBoundary(options: {
  readonly selection: Selection | null;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly sourceData: Float32Array;
  readonly sourceBounds: SelectionBounds;
  readonly zoomX: number;
  readonly zoomY: number;
  readonly panX: number;
  readonly panY: number;
  readonly canvasSize: { width: number; height: number };
  readonly appearance: 'committed' | 'preview';
  readonly budgetMs?: number;
  readonly now?: () => number;
}): SelectionBoundary {
  const drawWidth = Math.max(1, Math.ceil(options.canvasSize.width));
  const drawHeight = Math.max(1, Math.ceil(options.canvasSize.height));
  const rasterScale = Math.min(
    1,
    Math.sqrt(MAX_SELECTION_BOUNDARY_RASTER_PIXELS / (drawWidth * drawHeight)),
  );
  const width = Math.max(1, Math.ceil(drawWidth * rasterScale));
  const height = Math.max(1, Math.ceil(drawHeight * rasterScale));

  const boundsLeft = (options.panX + options.sourceBounds.x * options.zoomX) * rasterScale;
  const boundsRight = (options.panX + (options.sourceBounds.x + options.sourceBounds.w) * options.zoomX) * rasterScale;
  const boundsTop = (options.panY + options.sourceBounds.y * options.zoomY) * rasterScale;
  const boundsBottom = (options.panY + (options.sourceBounds.y + options.sourceBounds.h) * options.zoomY) * rasterScale;

  const screenMinX = Math.max(0, Math.floor(boundsLeft) - 1);
  const screenMaxX = Math.min(width - 1, Math.ceil(boundsRight) + 1);
  const screenMinY = Math.max(0, Math.floor(boundsTop) - 1);
  const screenMaxY = Math.min(height - 1, Math.ceil(boundsBottom) + 1);

  if (screenMaxX < screenMinX || screenMaxY < screenMinY) {
    return { kind: 'path', path: createPath2D() };
  }

  const raster = globalThis.document?.createElement('canvas');
  if (!raster) {
    return { kind: 'path', path: createPath2D() };
  }
  raster.width = width;
  raster.height = height;
  const rasterContext = raster.getContext('2d');
  if (!rasterContext) {
    return { kind: 'path', path: createPath2D() };
  }

  const now = options.now ?? (() => performance.now());
  const budgetMs = options.budgetMs ?? BOUNDARY_INITIAL_BUDGET_MS;
  const start = now();
  const coverage = new Uint8Array(width * height);
  const imageData = rasterContext.createImageData(width, height);

  let summary = options.selection ? getSelectionBlockSummary(options.selection) : null;
  let summaryBuilder: IncrementalSelectionBlockSummaryBuilder | null = null;

  if (!summary && options.selection) {
    summaryBuilder = getOrCreateSelectionBlockSummaryBuilder(options.selection);
    summary = advanceSelectionBlockSummaryBuilder(summaryBuilder, budgetMs * 0.65, now);
    if (summary) {
      summaryBuilder = null;
    }
  }

  const state: AnimatedSelectionRasterState = {
    appearance: options.appearance,
    canvas: raster,
    context: rasterContext,
    drawHeight,
    drawWidth,
    rasterScale,
    width,
    height,
    screenMinX,
    screenMaxX,
    screenMinY,
    screenMaxY,
    sourceWidth: options.sourceWidth,
    sourceHeight: options.sourceHeight,
    sourceData: options.sourceData,
    zoomX: options.zoomX,
    zoomY: options.zoomY,
    panX: options.panX,
    panY: options.panY,
    selection: options.selection,
    coverage,
    imageData,
    edgeIndices: new Uint32Array(0),
    edgePhase: new Uint8Array(0),
    dirtyMinX: 0,
    dirtyMinY: 0,
    dirtyMaxX: -1,
    dirtyMaxY: -1,
    paintedStep: -1,
    summaryBuilder,
    nextExactRow: screenMinY,
    complete: false,
  };

  if (summaryBuilder) {
    // Provide an immediate frame-1 outline from 1 sample per screen cell while
    // the 8×8 summary finishes across subsequent rAF slices.
    buildCoarseCenterScreenCoverage(
      coverage,
      width,
      screenMinX,
      screenMaxX,
      screenMinY,
      screenMaxY,
      rasterScale,
      options.panX,
      options.panY,
      options.zoomX,
      options.zoomY,
      options.sourceWidth,
      options.sourceHeight,
      options.sourceData,
    );
    rebuildAnimatedRasterEdges(state, screenMaxY);
    return { kind: 'animated-raster', state };
  }

  const remainingMs = Math.max(1, budgetMs - (now() - start));
  const nextRow = buildBlockAcceleratedScreenCoverage({
    coverage,
    width,
    screenMinX,
    screenMaxX,
    rowStart: screenMinY,
    rowEnd: screenMaxY,
    rasterScale,
    panX: options.panX,
    panY: options.panY,
    zoomX: options.zoomX,
    zoomY: options.zoomY,
    sourceWidth: options.sourceWidth,
    sourceHeight: options.sourceHeight,
    sourceData: options.sourceData,
    summary,
    budgetMs: remainingMs,
    now,
  });

  state.nextExactRow = nextRow;
  if (nextRow > screenMaxY) {
    state.complete = true;
    rebuildAnimatedRasterEdges(state, screenMaxY);
  } else {
    rebuildAnimatedRasterEdges(state, nextRow - 1);
  }

  return { kind: 'animated-raster', state };
}

function reducedGridSelectionBoundary(
  selection: Selection,
  grid: ReducedSelectionPreviewGrid,
  viewport: { zoom: number; panX: number; panY: number },
  canvasSize: { width: number; height: number },
  appearance: 'committed' | 'preview',
): SelectionBoundary {
  const path = createPath2D();
  const bounds = grid.bounds;
  if (!bounds || grid.gridWidth <= 0 || grid.gridHeight <= 0) {
    return { kind: 'path', path };
  }

  const zoomX = viewport.zoom * (selection.width / grid.gridWidth);
  const zoomY = viewport.zoom * (selection.height / grid.gridHeight);
  const minX = Math.max(0, bounds.x - 1);
  const minY = Math.max(0, bounds.y - 1);
  const maxX = Math.min(grid.gridWidth - 1, bounds.x + bounds.w - 1);
  const maxY = Math.min(grid.gridHeight - 1, bounds.y + bounds.h - 1);
  const data = grid.data;
  const width = grid.gridWidth;
  const height = grid.gridHeight;
  let segments = 0;

  for (let y = minY; y <= maxY; y += 1) {
    const row = y * width;
    const nextRow = (y + 1) * width;
    const sy = viewport.panY + y * zoomY;

    for (let x = minX; x <= maxX; x += 1) {
      const value = (data[row + x] ?? 0) >= 0.5;
      const right = x + 1 < width ? (data[row + x + 1] ?? 0) >= 0.5 : false;
      const down = y + 1 < height ? (data[nextRow + x] ?? 0) >= 0.5 : false;
      const sx = viewport.panX + x * zoomX;

      if (value && x === 0) {
        path.moveTo(sx, sy);
        path.lineTo(sx, sy + zoomY);
        segments += 1;
      }

      if (value && y === 0) {
        path.moveTo(sx, sy);
        path.lineTo(sx + zoomX, sy);
        segments += 1;
      }

      if (value !== right) {
        const px = sx + zoomX;
        path.moveTo(px, sy);
        path.lineTo(px, sy + zoomY);
        segments += 1;
      }

      if (value !== down) {
        const py = sy + zoomY;
        path.moveTo(sx, py);
        path.lineTo(sx + zoomX, py);
        segments += 1;
      }

      if (segments > MAX_REDUCED_PREVIEW_BOUNDARY_SEGMENTS) {
        return createAnimatedRasterBoundary({
          selection: null,
          sourceWidth: width,
          sourceHeight: height,
          sourceData: data,
          sourceBounds: bounds,
          zoomX,
          zoomY,
          panX: viewport.panX,
          panY: viewport.panY,
          canvasSize,
          appearance,
        });
      }
    }
  }

  return { kind: 'path', path };
}

function zoomedLargeSelectionPathBoundary(
  selection: Selection,
  bounds: SelectionBounds,
  viewport: { zoom: number; panX: number; panY: number },
  canvasSize: { width: number; height: number },
  appearance: 'committed' | 'preview',
): SelectionBoundary {
  const path = createPath2D();
  const visMinX = Math.max(0, bounds.x - 1, Math.floor(-viewport.panX / viewport.zoom) - 1);
  const visMinY = Math.max(0, bounds.y - 1, Math.floor(-viewport.panY / viewport.zoom) - 1);
  const visMaxX = Math.min(
    selection.width - 1,
    bounds.x + bounds.w - 1,
    Math.ceil((canvasSize.width - viewport.panX) / viewport.zoom) + 1,
  );
  const visMaxY = Math.min(
    selection.height - 1,
    bounds.y + bounds.h - 1,
    Math.ceil((canvasSize.height - viewport.panY) / viewport.zoom) + 1,
  );

  if (visMaxX < visMinX || visMaxY < visMinY) {
    return { kind: 'path', path };
  }

  const summary = getSelectionBlockSummary(selection);
  const data = selection.data;
  const width = selection.width;
  const height = selection.height;
  const zoom = viewport.zoom;
  let segments = 0;

  if (summary) {
    const bx0 = visMinX >> 3;
    const bx1 = visMaxX >> 3;
    const by0 = visMinY >> 3;
    const by1 = visMaxY >> 3;
    const cols = summary.cols;
    const rows = summary.rows;
    const states = summary.states;

    for (let by = by0; by <= by1; by += 1) {
      const blockRow = by * cols;
      const y0 = Math.max(visMinY, by * SELECTION_BLOCK_SIZE);
      const y1 = Math.min(visMaxY, (by + 1) * SELECTION_BLOCK_SIZE - 1);

      for (let bx = bx0; bx <= bx1; bx += 1) {
        const state = states[blockRow + bx]!;
        if (state === SELECTION_BLOCK_OUTSIDE) {
          const rightOutside = bx + 1 >= cols || states[blockRow + bx + 1] === SELECTION_BLOCK_OUTSIDE;
          const downOutside = by + 1 >= rows || states[(by + 1) * cols + bx] === SELECTION_BLOCK_OUTSIDE;
          if (rightOutside && downOutside) {
            continue;
          }
        } else if (
          state === SELECTION_BLOCK_INSIDE
          && bx > 0
          && by > 0
          && (bx + 1) * SELECTION_BLOCK_SIZE < width
          && (by + 1) * SELECTION_BLOCK_SIZE < height
          && states[blockRow + bx + 1] === SELECTION_BLOCK_INSIDE
          && states[(by + 1) * cols + bx] === SELECTION_BLOCK_INSIDE
        ) {
          continue;
        }

        const x0 = Math.max(visMinX, bx * SELECTION_BLOCK_SIZE);
        const x1 = Math.min(visMaxX, (bx + 1) * SELECTION_BLOCK_SIZE - 1);

        for (let y = y0; y <= y1; y += 1) {
          const row = y * width;
          const nextRow = (y + 1) * width;
          const sy = viewport.panY + y * zoom;

          for (let x = x0; x <= x1; x += 1) {
            const value = (data[row + x] ?? 0) >= 0.5;
            const right = x + 1 < width ? (data[row + x + 1] ?? 0) >= 0.5 : false;
            const down = y + 1 < height ? (data[nextRow + x] ?? 0) >= 0.5 : false;
            const sx = viewport.panX + x * zoom;

            if (value && x === 0) {
              path.moveTo(sx, sy);
              path.lineTo(sx, sy + zoom);
              segments += 1;
            }
            if (value && y === 0) {
              path.moveTo(sx, sy);
              path.lineTo(sx + zoom, sy);
              segments += 1;
            }
            if (value !== right) {
              const px = sx + zoom;
              path.moveTo(px, sy);
              path.lineTo(px, sy + zoom);
              segments += 1;
            }
            if (value !== down) {
              const py = sy + zoom;
              path.moveTo(sx, py);
              path.lineTo(sx + zoom, py);
              segments += 1;
            }

            if (segments > MAX_SELECTION_BOUNDARY_SEGMENTS) {
              return createAnimatedRasterBoundary({
                selection,
                sourceWidth: width,
                sourceHeight: height,
                sourceData: data,
                sourceBounds: bounds,
                zoomX: zoom,
                zoomY: zoom,
                panX: viewport.panX,
                panY: viewport.panY,
                canvasSize,
                appearance,
              });
            }
          }
        }
      }
    }

    return { kind: 'path', path };
  }

  for (let y = visMinY; y <= visMaxY; y += 1) {
    const row = y * width;
    const nextRow = (y + 1) * width;
    const sy = viewport.panY + y * zoom;

    for (let x = visMinX; x <= visMaxX; x += 1) {
      const value = (data[row + x] ?? 0) >= 0.5;
      const right = x + 1 < width ? (data[row + x + 1] ?? 0) >= 0.5 : false;
      const down = y + 1 < height ? (data[nextRow + x] ?? 0) >= 0.5 : false;
      const sx = viewport.panX + x * zoom;

      if (value && x === 0) {
        path.moveTo(sx, sy);
        path.lineTo(sx, sy + zoom);
        segments += 1;
      }
      if (value && y === 0) {
        path.moveTo(sx, sy);
        path.lineTo(sx + zoom, sy);
        segments += 1;
      }
      if (value !== right) {
        const px = sx + zoom;
        path.moveTo(px, sy);
        path.lineTo(px, sy + zoom);
        segments += 1;
      }
      if (value !== down) {
        const py = sy + zoom;
        path.moveTo(sx, py);
        path.lineTo(sx + zoom, py);
        segments += 1;
      }

      if (segments > MAX_SELECTION_BOUNDARY_SEGMENTS) {
        return createAnimatedRasterBoundary({
          selection,
          sourceWidth: width,
          sourceHeight: height,
          sourceData: data,
          sourceBounds: bounds,
          zoomX: zoom,
          zoomY: zoom,
          panX: viewport.panX,
          panY: viewport.panY,
          canvasSize,
          appearance,
        });
      }
    }
  }

  return { kind: 'path', path };
}

function rasterSelectionBoundary(
  selection: Selection,
  viewport: { zoom: number; panX: number; panY: number },
  canvasSize: { width: number; height: number },
  appearance: 'committed' | 'preview',
): SelectionBoundary {
  const drawWidth = Math.max(1, Math.ceil(canvasSize.width));
  const drawHeight = Math.max(1, Math.ceil(canvasSize.height));
  const rasterScale = Math.min(
    1,
    Math.sqrt(MAX_SELECTION_BOUNDARY_RASTER_PIXELS / (drawWidth * drawHeight)),
  );
  const width = Math.max(1, Math.ceil(drawWidth * rasterScale));
  const height = Math.max(1, Math.ceil(drawHeight * rasterScale));
  const coverage = new Uint8Array(width * height);

  // Collapse the exact mask only to the visible overlay resolution. At zooms
  // below 100%, a raster pixel represents a document-pixel range and stays on
  // when any selected source pixel contributes, so sparse/non-contiguous masks
  // are not replaced by a misleading bounding rectangle.
  for (let y = 0; y < height; y += 1) {
    const screenTop = y / rasterScale;
    const screenBottom = (y + 1) / rasterScale;
    const minY = Math.max(0, Math.floor((screenTop - viewport.panY) / viewport.zoom));
    const maxY = Math.min(selection.height - 1, Math.ceil((screenBottom - viewport.panY) / viewport.zoom) - 1);
    if (maxY < minY) continue;

    for (let x = 0; x < width; x += 1) {
      const screenLeft = x / rasterScale;
      const screenRight = (x + 1) / rasterScale;
      const minX = Math.max(0, Math.floor((screenLeft - viewport.panX) / viewport.zoom));
      const maxX = Math.min(selection.width - 1, Math.ceil((screenRight - viewport.panX) / viewport.zoom) - 1);
      if (maxX < minX) continue;

      let selected = false;
      for (let sourceY = minY; sourceY <= maxY && !selected; sourceY += 1) {
        const row = sourceY * selection.width;
        for (let sourceX = minX; sourceX <= maxX; sourceX += 1) {
          if ((selection.data[row + sourceX] ?? 0) >= 0.5) {
            selected = true;
            break;
          }
        }
      }
      coverage[y * width + x] = selected ? 1 : 0;
    }
  }

  const raster = globalThis.document.createElement('canvas');
  raster.width = width;
  raster.height = height;
  const rasterContext = raster.getContext('2d');
  if (!rasterContext) {
    return { kind: 'path', path: new Path2D() };
  }

  const image = rasterContext.createImageData(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      if (!coverage[index]) continue;

      const boundary = x === 0
        || y === 0
        || x === width - 1
        || y === height - 1
        || !coverage[index - 1]
        || !coverage[index + 1]
        || !coverage[index - width]
        || !coverage[index + width];
      if (!boundary) continue;

      const pixel = index * 4;
      if (appearance === 'preview') {
        image.data[pixel] = 122;
        image.data[pixel + 1] = 168;
        image.data[pixel + 2] = 255;
        image.data[pixel + 3] = 174;
      } else {
        const light = (x + y) % 8 < 4;
        image.data[pixel] = light ? 255 : 0;
        image.data[pixel + 1] = light ? 255 : 0;
        image.data[pixel + 2] = light ? 255 : 0;
        image.data[pixel + 3] = light ? 242 : 230;
      }
    }
  }
  rasterContext.putImageData(image, 0, 0);

  return { canvas: raster, drawHeight, drawWidth, kind: 'raster' };
}

// Document-space edge segments cached per immutable Selection so pan and zoom
// project cached edge coordinates instead of rescanning every mask pixel.
// Each segment occupies 3 Int32 slots: [x, y, kind], where kind is:
//   0: left border   (sx, sy) -> (sx, sy + zoom)
//   1: top border    (sx, sy) -> (sx + zoom, sy)
//   2: right edge    (sx + zoom, sy) -> (sx + zoom, sy + zoom)
//   3: bottom edge   (sx, sy + zoom) -> (sx + zoom, sy + zoom)
const selectionEdgeSegmentsCache = new WeakMap<Selection, Int32Array | 'exceeds-segment-budget'>();

// ── 4. Selection boundary and marching ants ───────────────────────────────

function extractSelectionEdgeSegments(selection: Selection): Int32Array | 'exceeds-segment-budget' {
  const cached = selectionEdgeSegmentsCache.get(selection);
  if (cached !== undefined) {
    return cached;
  }

  const bounds = selection.bounds;
  if (!bounds) {
    const empty = new Int32Array(0);
    selectionEdgeSegmentsCache.set(selection, empty);
    return empty;
  }

  const minX = Math.max(0, bounds.x - 1);
  const minY = Math.max(0, bounds.y - 1);
  const maxX = Math.min(selection.width - 1, bounds.x + bounds.w - 1);
  const maxY = Math.min(selection.height - 1, bounds.y + bounds.h - 1);
  let capacity = 1024 * 3;
  let buffer = new Int32Array(capacity);
  let offset = 0;
  let segments = 0;

  const pushSegment = (x: number, y: number, kind: number): boolean => {
    segments += 1;
    if (segments > MAX_SELECTION_BOUNDARY_SEGMENTS) {
      return false;
    }
    if (offset + 3 > capacity) {
      capacity = Math.min((MAX_SELECTION_BOUNDARY_SEGMENTS + 1) * 3, capacity * 2);
      const grown = new Int32Array(capacity);
      grown.set(buffer);
      buffer = grown;
    }
    buffer[offset] = x;
    buffer[offset + 1] = y;
    buffer[offset + 2] = kind;
    offset += 3;
    return true;
  };

  for (let y = minY; y <= maxY; y += 1) {
    const rowOffset = y * selection.width;
    const nextRowOffset = (y + 1) * selection.width;
    const hasDownRow = y + 1 < selection.height;
    for (let x = minX; x <= maxX; x += 1) {
      const value = (selection.data[rowOffset + x] ?? 0) >= 0.5;
      const right = x + 1 < selection.width ? (selection.data[rowOffset + x + 1] ?? 0) >= 0.5 : false;
      const down = hasDownRow ? (selection.data[nextRowOffset + x] ?? 0) >= 0.5 : false;

      if (value && x === 0 && !pushSegment(x, y, 0)) {
        selectionEdgeSegmentsCache.set(selection, 'exceeds-segment-budget');
        return 'exceeds-segment-budget';
      }
      if (value && y === 0 && !pushSegment(x, y, 1)) {
        selectionEdgeSegmentsCache.set(selection, 'exceeds-segment-budget');
        return 'exceeds-segment-budget';
      }
      if (value !== right && !pushSegment(x, y, 2)) {
        selectionEdgeSegmentsCache.set(selection, 'exceeds-segment-budget');
        return 'exceeds-segment-budget';
      }
      if (value !== down && !pushSegment(x, y, 3)) {
        selectionEdgeSegmentsCache.set(selection, 'exceeds-segment-budget');
        return 'exceeds-segment-budget';
      }
    }
  }

  const packed = buffer.slice(0, offset);
  selectionEdgeSegmentsCache.set(selection, packed);
  return packed;
}

/**
 * Extracts the selection edge once per mask and projects it into screen space
 * on pan/zoom without rescanning mask pixels. Pathological pixel-noise masks
 * switch after a fixed segment budget to a faithful, visible-resolution raster
 * boundary so a hover preview cannot create an unbounded Path2D or
 * misrepresent the mask as its bounds.
 */
const selectionBoundaryCache: { plane: WeakRef<Float32Array>; key: string; boundary: SelectionBoundary }[] = [];

export function selectionBoundary(
  selection: Selection,
  viewport: { zoom: number; panX: number; panY: number },
  canvasSize: { width: number; height: number },
  appearance: 'committed' | 'preview',
): SelectionBoundary {
  // A reduced preview grid is attached per Selection object, not per coverage
  // plane, so it is resolved before the plane-keyed reuse below.
  const reducedGrid = getReducedSelectionPreviewGrid(selection);
  if (reducedGrid) {
    return reducedGridSelectionBoundary(selection, reducedGrid, viewport, canvasSize, appearance);
  }

  const b = selection.bounds;
  const key = [selection.width, selection.height, b?.x, b?.y, b?.w, b?.h,
    viewport.zoom, viewport.panX, viewport.panY, canvasSize.width, canvasSize.height, appearance].join(':');
  const index = selectionBoundaryCache.findIndex(entry => entry.plane.deref() === selection.data && entry.key === key);
  if (index >= 0) {
    const [entry] = selectionBoundaryCache.splice(index, 1);
    selectionBoundaryCache.unshift(entry!);
    return entry!.boundary;
  }
  const boundary = buildSelectionBoundary(selection, viewport, canvasSize, appearance);
  // Selection planes are immutable. Four recent views reuse their edges without retaining photo-sized masks.
  selectionBoundaryCache.unshift({ plane: new WeakRef(selection.data), key, boundary });
  if (selectionBoundaryCache.length > 4) selectionBoundaryCache.pop();
  return boundary;
}

function buildSelectionBoundary(
  selection: Selection,
  viewport: { zoom: number; panX: number; panY: number },
  canvasSize: { width: number; height: number },
  appearance: 'committed' | 'preview',
): SelectionBoundary {
  const path = createPath2D();
  const bounds = selection.bounds;
  if (!bounds) {
    return { kind: 'path', path };
  }

  // Multi-megapixel selections never take the per-pixel edge scan: zoomed-in
  // views extract only the visible window and zoomed-out views build an
  // incremental raster boundary that the render loop advances in slices.
  if (
    bounds.w * bounds.h > LARGE_SELECTION_AREA_THRESHOLD
    && canvasSize.width > 0
    && canvasSize.height > 0
    && viewport.zoom > 0
  ) {
    if (viewport.zoom >= 1) {
      return zoomedLargeSelectionPathBoundary(selection, bounds, viewport, canvasSize, appearance);
    }
    return createAnimatedRasterBoundary({
      selection,
      sourceWidth: selection.width,
      sourceHeight: selection.height,
      sourceData: selection.data,
      sourceBounds: bounds,
      zoomX: viewport.zoom,
      zoomY: viewport.zoom,
      panX: viewport.panX,
      panY: viewport.panY,
      canvasSize,
      appearance,
    });
  }

  const extracted = extractSelectionEdgeSegments(selection);
  if (extracted === 'exceeds-segment-budget') {
    return rasterSelectionBoundary(selection, viewport, canvasSize, appearance);
  }

  const { panX, panY, zoom } = viewport;
  for (let index = 0; index < extracted.length; index += 3) {
    const sx = panX + extracted[index]! * zoom;
    const sy = panY + extracted[index + 1]! * zoom;
    const kind = extracted[index + 2]!;
    if (kind === 0) {
      path.moveTo(sx, sy);
      path.lineTo(sx, sy + zoom);
    } else if (kind === 1) {
      path.moveTo(sx, sy);
      path.lineTo(sx + zoom, sy);
    } else if (kind === 2) {
      const px = sx + zoom;
      path.moveTo(px, sy);
      path.lineTo(px, sy + zoom);
    } else {
      const py = sy + zoom;
      path.moveTo(sx, py);
      path.lineTo(sx + zoom, py);
    }
  }

  return { kind: 'path', path };
}

export function drawMarchingAnts(
  context: CanvasRenderingContext2D,
  boundary: SelectionBoundary,
  phase: number,
  appearance: 'committed' | 'preview' = 'committed',
): void {
  if (boundary.kind === 'animated-raster') {
    paintAnimatedRasterPhase(boundary.state, phase);
    context.save();
    context.imageSmoothingEnabled = false;
    context.drawImage(boundary.state.canvas, 0, 0, boundary.state.drawWidth, boundary.state.drawHeight);
    context.restore();
    return;
  }

  if (boundary.kind === 'raster') {
    context.save();
    context.imageSmoothingEnabled = false;
    context.drawImage(boundary.canvas, 0, 0, boundary.drawWidth, boundary.drawHeight);
    context.restore();
    return;
  }

  const drawSegments = (strokeStyle: string, offset: number, dash: readonly [number, number]) => {
    context.save();
    context.strokeStyle = strokeStyle;
    context.lineWidth = 1;
    context.setLineDash([...dash]);
    context.lineDashOffset = -phase + offset;
    context.stroke(boundary.path);
    context.restore();
  };

  if (appearance === 'preview') {
    drawSegments('rgba(14,14,16,0.35)', 0, [3, 5]);
    drawSegments('rgba(122,168,255,0.68)', 4, [3, 5]);
  } else {
    drawSegments('rgba(0,0,0,0.9)', 0, [4, 4]);
    drawSegments('rgba(255,255,255,0.95)', 4, [4, 4]);
  }
}
