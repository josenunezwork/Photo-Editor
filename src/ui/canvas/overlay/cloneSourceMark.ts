import type { BrushCursorMetrics } from '@/lib/shell/brushCursor';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';

import { drawBrushRing } from './brushRing';
import { inkAlpha, inkCasing, type CanvasInk } from './canvasInk';

const ARM = 8;
const GAP = 2;
/** Clear of the rulers, so a mark held at the edge never sits under one. */
const EDGE_INSET = 32;
const LEADER_MIN = 2;

interface SurfaceSize {
  readonly width: number;
  readonly height: number;
}

/** Where the mark is drawn: on the source, or at the nearest edge with the way to it when the view has left it behind. */
export function sourceMarkPlacement(source: LocalPoint, surface: SurfaceSize): { at: LocalPoint; towards: number | null } {
  if (source.x >= 0 && source.y >= 0 && source.x <= surface.width && source.y <= surface.height) return { at: source, towards: null };
  const at = {
    x: Math.min(Math.max(source.x, EDGE_INSET), Math.max(EDGE_INSET, surface.width - EDGE_INSET)),
    y: Math.min(Math.max(source.y, EDGE_INSET), Math.max(EDGE_INSET, surface.height - EDGE_INSET)),
  };
  return { at, towards: Math.atan2(source.y - at.y, source.x - at.x) };
}

/** A wide casing under a thin ink line, so the mark reads on a white backdrop and on a dark product. */
function strokeCased(context: CanvasRenderingContext2D, ink: CanvasInk, alpha: number, trace: () => void): void {
  context.beginPath();
  trace();
  context.lineWidth = 3;
  context.strokeStyle = inkCasing(ink, 0.75 * alpha);
  context.stroke();
  context.lineWidth = 1;
  context.strokeStyle = inkAlpha(ink.ink, alpha);
  context.stroke();
}

/** The Clone and Healing source: an open cross on the point being copied, or an arrow at the edge towards it. */
export function drawSourceMark(context: CanvasRenderingContext2D, source: LocalPoint, surface: SurfaceSize, ink: CanvasInk): void {
  const { at, towards } = sourceMarkPlacement(source, surface);
  context.setLineDash([]);
  if (towards === null) {
    strokeCased(context, ink, 1, () => {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        context.moveTo(at.x + dx * GAP, at.y + dy * GAP);
        context.lineTo(at.x + dx * ARM, at.y + dy * ARM);
      }
    });
    return;
  }
  const point = (angle: number, length: number) => [at.x + Math.cos(towards + angle) * length, at.y + Math.sin(towards + angle) * length] as const;
  strokeCased(context, ink, 1, () => {
    context.moveTo(...point(2.5, ARM));
    context.lineTo(...point(0, ARM));
    context.lineTo(...point(-2.5, ARM));
  });
}

/** The brush's own ring drawn where it copies from, with a dashed leader back to the pointer. */
export function drawSourceRing(
  context: CanvasRenderingContext2D,
  source: LocalPoint,
  pointer: LocalPoint,
  metrics: BrushCursorMetrics,
  ink: CanvasInk,
): void {
  if (Math.hypot(source.x - pointer.x, source.y - pointer.y) > LEADER_MIN) {
    context.setLineDash([4, 4]);
    strokeCased(context, ink, 0.6, () => {
      context.moveTo(pointer.x, pointer.y);
      context.lineTo(source.x, source.y);
    });
  }
  drawBrushRing(context, source, metrics, (alpha) => inkAlpha(ink.ink, alpha));
}
