/** Canvas-2D painters for the Move tool: layer outlines and the lines a dragged layer lines up on. */
import type { SnapGap, SnapLine } from '@/lib/layer/layerSnapLines';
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

/** Half the bar that closes each end of an equal space. */
const GAP_TICK = 4;

/** Equal spaces: one measure per gap, closed at both ends, so it reads as a distance and not as a line to sit on. */
export function drawSnapGaps(context: CanvasRenderingContext2D, toScreen: ToScreen, gaps: readonly SnapGap[], canvasInk: CanvasInk): void {
  for (const { at, axis, from, to } of gaps) {
    const along = axis === 'x';
    const a = toScreen(along ? { x: from, y: at } : { x: at, y: from });
    const b = toScreen(along ? { x: to, y: at } : { x: at, y: to });
    const start = crispLine(along ? a.x : a.y, canvasInk), end = crispLine(along ? b.x : b.y, canvasInk);
    const middle = crispLine(along ? a.y : a.x, canvasInk);
    const line = (from0: number, from1: number, to0: number, to1: number) => {
      context.moveTo(along ? from0 : from1, along ? from1 : from0);
      context.lineTo(along ? to0 : to1, along ? to1 : to0);
    };
    context.beginPath();
    line(start, middle, end, middle);
    line(start, middle - GAP_TICK, start, middle + GAP_TICK);
    line(end, middle - GAP_TICK, end, middle + GAP_TICK);
    strokeCased(context, canvasInk);
  }
}
