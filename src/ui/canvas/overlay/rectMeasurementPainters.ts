/** Canvas-2D painters for a rectangle on the photo and the chip that reads out its size. */
import { dimensionText } from '@/lib/shell/copyFormat';
import type { RectShape } from '@/model/Selection';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { crispLine, drawReadout, strokeCased } from '@/ui/canvas/overlay/markPainters';
import type { OverlayPaintFrame } from '@/ui/canvas/overlay/overlayPaintFrame';
import { rectMeasurementPlacement, type RectMeasurementBox } from '@/ui/canvas/overlay/rectMeasurementPlacement';

export function drawRect({ context, canvasInk, toScreen }: OverlayPaintFrame, rect: RectShape): void {
  const a = toScreen({ x: rect.x, y: rect.y });
  const b = toScreen({ x: rect.x + rect.w, y: rect.y + rect.h });
  context.beginPath();
  const x = crispLine(a.x, canvasInk);
  const y = crispLine(a.y, canvasInk);
  context.rect(x, y, crispLine(b.x, canvasInk) - x, crispLine(b.y, canvasInk) - y);
  strokeCased(context, canvasInk);
}

export function drawSizeChip(context: CanvasRenderingContext2D, size: { w: number; h: number }, place: (box: RectMeasurementBox) => LocalPoint): void {
  if (size.w < 1 || size.h < 1) {
    return;
  }

  drawReadout(context, dimensionText(Math.round(size.w), Math.round(size.h)), place);
}

export const drawRectMeasurement = ({ context, canvasSize, viewport, toScreen }: OverlayPaintFrame, rect: RectShape) => drawSizeChip(context, rect, (box) => rectMeasurementPlacement(
  toScreen({ x: rect.x, y: rect.y }),
  { height: rect.h * viewport.zoom, width: rect.w * viewport.zoom },
  box,
  canvasSize,
));
