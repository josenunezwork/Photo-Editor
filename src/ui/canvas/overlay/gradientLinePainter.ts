import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import type { CanvasInk } from './canvasInk';
import { drawHandle, strokeCased } from './markPainters';

/** The line a Gradient drag is drawing; the end being dragged is the filled one. The HTML handles take its place on release. */
export function drawGradientLine(context: CanvasRenderingContext2D, start: LocalPoint, end: LocalPoint, canvasInk: CanvasInk): void {
  context.beginPath();
  context.moveTo(start.x, start.y);
  context.lineTo(end.x, end.y);
  strokeCased(context, canvasInk);
  drawHandle(context, 'round', start, canvasInk);
  drawHandle(context, 'round', end, canvasInk, 'active');
}
