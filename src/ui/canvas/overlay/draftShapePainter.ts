import { headedLines } from '@/lib/vector/lineHeads';
import type { VectorLineHeads } from '@/model/VectorContent';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import type { OverlayPolyline } from './overlayPainters';

export interface DraftShapePaint {
  readonly fill: string | null;
  readonly stroke: { readonly color: string; readonly width: number; readonly heads?: VectorLineHeads } | null;
}

/**
 * The shape being drawn, in the paint it will keep. The layer stops at the photo's edge, so this does too.
 * Round caps and joins are what a new stroke gets.
 */
export function paintDraftShape(
  context: CanvasRenderingContext2D,
  toScreen: (point: LocalPoint) => LocalPoint,
  polylines: readonly OverlayPolyline[],
  { fill, stroke }: DraftShapePaint,
  { zoom, size }: { readonly zoom: number; readonly size: { readonly width: number; readonly height: number } },
): void {
  if (!fill && !stroke) return;
  const corner = toScreen({ x: 0, y: 0 });
  context.save();
  context.beginPath();
  context.rect(corner.x, corner.y, size.width * zoom, size.height * zoom);
  context.clip();
  context.setLineDash([]);
  const headed = stroke && headedLines(polylines, stroke);
  const trace = (lines: readonly Pick<OverlayPolyline, 'closed' | 'points'>[]) => {
    context.beginPath();
    for (const { closed, points } of lines) {
      points.forEach((point, index) => {
        const at = toScreen(point);
        if (index === 0) context.moveTo(at.x, at.y);
        else context.lineTo(at.x, at.y);
      });
      if (closed) context.closePath();
    }
  };
  if (fill) {
    trace(polylines);
    context.fillStyle = fill;
    context.fill();
  }
  if (stroke && stroke.width > 0) {
    context.strokeStyle = stroke.color;
    context.lineWidth = stroke.width * zoom;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    const heads = headed?.heads.map((points) => ({ closed: true, points })) ?? [];
    if (heads.length > 0) {
      trace(heads);
      context.fillStyle = stroke.color;
      context.fill();
      // The line runs on under its heads; in a see-through paint the overlap would show, so it is kept out of them here.
      context.rect(corner.x, corner.y, size.width * zoom, size.height * zoom);
      if (context.globalAlpha < 1) context.clip('evenodd');
    }
    trace(headed ? headed.shafts.map((points) => ({ closed: false, points })) : polylines);
    context.stroke();
  }
  context.restore();
}
