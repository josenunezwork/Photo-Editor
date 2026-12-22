/** Canvas-2D painters for the Move tool: layer outlines and the lines a dragged layer lines up on. */
import type { SnapLine } from '@/lib/layer/layerSnapLines';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { inkAlpha, inkCasing, type CanvasInk } from '@/ui/canvas/overlay/canvasInk';

type ToScreen = (point: LocalPoint) => LocalPoint;

/** Strokes the current path twice, so the ink separates from any photo. */
function strokeCased(context: CanvasRenderingContext2D, canvasInk: CanvasInk, alpha: number): void {
  const width = canvasInk.light ? 2 : 1;
  context.lineWidth = width + 2;
  context.strokeStyle = inkCasing(canvasInk, 0.5 * alpha);
  context.stroke();
  context.lineWidth = width;
  context.strokeStyle = inkAlpha(canvasInk.ink, alpha);
  context.stroke();
}

/**
 * Plain outlines without handles: Move only moves, so a handle would promise a
 * resize. The layer a press would pick up is dashed; the selected ones are solid.
 */
export function drawMoveOutlines(
  context: CanvasRenderingContext2D,
  toScreen: ToScreen,
  outlines: readonly (readonly LocalPoint[])[],
  canvasInk: CanvasInk,
  { delta = { x: 0, y: 0 }, hover = false }: { readonly delta?: LocalPoint; readonly hover?: boolean } = {},
): void {
  context.save();
  context.setLineDash(hover ? [4, 3] : []);
  for (const outline of outlines) {
    context.beginPath();
    outline.forEach((point, index) => {
      const { x, y } = toScreen({ x: point.x + delta.x, y: point.y + delta.y });
      if (index === 0) context.moveTo(Math.round(x) + 0.5, Math.round(y) + 0.5);
      else context.lineTo(Math.round(x) + 0.5, Math.round(y) + 0.5);
    });
    context.closePath();
    strokeCased(context, canvasInk, 1);
  }
  context.restore();
}

/** Screen px a line runs past what it joins, so it shows beside a layer's own outline. */
const SNAP_LINE_OVERHANG = 8;

export function drawSnapLines(context: CanvasRenderingContext2D, toScreen: ToScreen, lines: readonly SnapLine[], canvasInk: CanvasInk): void {
  context.save();
  context.setLineDash([]);
  for (const line of lines) {
    const vertical = line.axis === 'x';
    const from = toScreen(vertical ? { x: line.position, y: line.from } : { x: line.from, y: line.position });
    const to = toScreen(vertical ? { x: line.position, y: line.to } : { x: line.to, y: line.position });
    const across = Math.round(vertical ? from.x : from.y) + 0.5;
    context.beginPath();
    context.moveTo(vertical ? across : from.x - SNAP_LINE_OVERHANG, vertical ? from.y - SNAP_LINE_OVERHANG : across);
    context.lineTo(vertical ? across : to.x + SNAP_LINE_OVERHANG, vertical ? to.y + SNAP_LINE_OVERHANG : across);
    strokeCased(context, canvasInk, 1);
  }
  context.restore();
}
