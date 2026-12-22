/** Canvas-2D painters for the Move tool: layer outlines and the lines a dragged layer lines up on. */
import type { SnapLine } from '@/lib/layer/layerSnapLines';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import type { CanvasInk } from '@/ui/canvas/overlay/canvasInk';
import { crispLine, strokeCased } from '@/ui/canvas/overlay/markPainters';

type ToScreen = (point: LocalPoint) => LocalPoint;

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
  for (const outline of outlines) {
    context.beginPath();
    outline.forEach((point, index) => {
      const { x, y } = toScreen({ x: point.x + delta.x, y: point.y + delta.y });
      if (index === 0) context.moveTo(crispLine(x, canvasInk), crispLine(y, canvasInk));
      else context.lineTo(crispLine(x, canvasInk), crispLine(y, canvasInk));
    });
    context.closePath();
    strokeCased(context, canvasInk, hover ? { dash: [4, 3] } : {});
  }
}

/** Screen px a line runs past what it joins, so it shows beside a layer's own outline. */
const SNAP_LINE_OVERHANG = 8;

export function drawSnapLines(context: CanvasRenderingContext2D, toScreen: ToScreen, lines: readonly SnapLine[], canvasInk: CanvasInk): void {
  for (const line of lines) {
    const vertical = line.axis === 'x';
    const from = toScreen(vertical ? { x: line.position, y: line.from } : { x: line.from, y: line.position });
    const to = toScreen(vertical ? { x: line.position, y: line.to } : { x: line.to, y: line.position });
    const across = crispLine(vertical ? from.x : from.y, canvasInk);
    context.beginPath();
    context.moveTo(vertical ? across : from.x - SNAP_LINE_OVERHANG, vertical ? from.y - SNAP_LINE_OVERHANG : across);
    context.lineTo(vertical ? across : to.x + SNAP_LINE_OVERHANG, vertical ? to.y + SNAP_LINE_OVERHANG : across);
    strokeCased(context, canvasInk);
  }
}
