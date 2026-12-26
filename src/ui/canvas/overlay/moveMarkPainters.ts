/** Canvas-2D painters for the Move tool: layer outlines and the lines a dragged layer lines up on. */
import type { SnapGap, SnapLine } from '@/lib/layer/layerSnapLines';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { inkAlpha, inkCasing, type CanvasInk } from '@/ui/canvas/overlay/canvasInk';
import { crispLine, markWidth, strokeCased } from '@/ui/canvas/overlay/markPainters';
import { overlayPulse, overlayPulseLevel } from '@/ui/canvas/overlay/overlayMotion';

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

const SNAP_DOT_RADIUS = 3;
/** Extra width of a line that has just caught, in the same ink. Even, so it covers whole pixels round the line. */
const SNAP_LIGHT_WIDTH = 4;

/** The lines of the last paint, so one that was not in it lights once and a held one stays quiet. */
let paintedSnapLines: ReadonlySet<string> = new Set();

const snapPulseKey = ({ axis, position }: SnapLine) => 'snap-line:' + axis + position.toString();

/** Lines a box lines up on: a dot at each end of what the line joins, and a light as it catches that fades once. */
export function drawSnapLines(context: CanvasRenderingContext2D, toScreen: ToScreen, lines: readonly SnapLine[], canvasInk: CanvasInk): void {
  const painted = new Set<string>();
  const width = markWidth(canvasInk);
  for (const line of lines) {
    const key = snapPulseKey(line);
    painted.add(key);
    if (!paintedSnapLines.has(key)) overlayPulse(key);
    const light = overlayPulseLevel(key);
    const vertical = line.axis === 'x';
    const from = toScreen(vertical ? { x: line.position, y: line.from } : { x: line.from, y: line.position });
    const to = toScreen(vertical ? { x: line.position, y: line.to } : { x: line.to, y: line.position });
    const across = crispLine(vertical ? from.x : from.y, canvasInk);
    context.beginPath();
    context.moveTo(vertical ? across : from.x - SNAP_LINE_OVERHANG, vertical ? from.y - SNAP_LINE_OVERHANG : across);
    context.lineTo(vertical ? across : to.x + SNAP_LINE_OVERHANG, vertical ? to.y + SNAP_LINE_OVERHANG : across);
    if (light > 0) {
      context.setLineDash([5, 3]);
      context.lineWidth = width + SNAP_LIGHT_WIDTH + 2;
      context.strokeStyle = inkCasing(canvasInk, 0.55 * light);
      context.stroke();
    }
    strokeCased(context, canvasInk, { dash: [5, 3] });
    if (light > 0) {
      // Over the line's own casing, or the lit line would show as three thin ones.
      context.setLineDash([5, 3]);
      context.lineWidth = width + SNAP_LIGHT_WIDTH;
      context.strokeStyle = inkAlpha(canvasInk.ink, light);
      context.stroke();
      context.setLineDash([]);
    }
    for (const end of [from, to]) {
      context.beginPath();
      context.arc(vertical ? across : end.x, vertical ? end.y : across, SNAP_DOT_RADIUS, 0, Math.PI * 2);
      context.fillStyle = canvasInk.ink;
      context.fill();
      // Under what is already drawn: a ring across the held Transform handle would read as another mark.
      context.globalCompositeOperation = 'destination-over';
      context.lineWidth = 2.5;
      context.strokeStyle = inkCasing(canvasInk, 0.65);
      context.stroke();
      context.globalCompositeOperation = 'source-over';
    }
  }
  context.lineWidth = 1;
  paintedSnapLines = painted;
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
    strokeCased(context, canvasInk, { dash: [3, 3] });
    context.beginPath();
    line(start, middle - GAP_TICK, start, middle + GAP_TICK);
    line(end, middle - GAP_TICK, end, middle + GAP_TICK);
    strokeCased(context, canvasInk);
  }
}
