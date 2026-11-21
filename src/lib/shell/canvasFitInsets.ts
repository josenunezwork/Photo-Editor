import type { CanvasSize, Viewport } from '@/model/EditorValueTypes';

export interface CanvasFitInsets { top: number; bottom: number }
export type InsetCanvasSize = CanvasSize & {
  fitInsets?: CanvasFitInsets;
  /** A short-lived overlay contributes to an explicit Fit without moving an existing fitted view. */
  transientFitBottom?: number;
};
export interface CanvasSeatRect { left: number; right: number; top: number; bottom: number }
export const CANVAS_SEAT_GAP = 8;
export const CANVAS_DRAFT_TOP = 48;

/** Reserve only visible chrome that crosses this canvas, including portals outside its DOM tree. */
export function canvasFitInsets(canvas: CanvasSeatRect, top: readonly CanvasSeatRect[], bottom: readonly CanvasSeatRect[]): CanvasFitInsets {
  const crosses = (box: CanvasSeatRect) => box.right > canvas.left && box.left < canvas.right
    && box.bottom > canvas.top && box.top < canvas.bottom && box.bottom > box.top;
  return {
    top: Math.max(0, ...top.filter(crosses).map(box => box.bottom - canvas.top + CANVAS_SEAT_GAP)),
    bottom: Math.max(0, ...bottom.filter(crosses).map(box => canvas.bottom - box.top + CANVAS_SEAT_GAP)),
  };
}

/** A manual view keeps its pixels fixed; use a full-width gutter only when the bar fits there. */
export function manualDraftTop(photo: CanvasSeatRect, canvas: CanvasSeatRect, height: number, bottomInset: number, topInset = 0): number {
  const firstClearRow = topInset + CANVAS_SEAT_GAP;
  if (photo.top - canvas.top >= firstClearRow + height + CANVAS_SEAT_GAP) return firstClearRow;
  const below = Math.max(firstClearRow, photo.bottom - canvas.top + CANVAS_SEAT_GAP);
  if (below + height + CANVAS_SEAT_GAP <= canvas.bottom - canvas.top - bottomInset) return below;
  return Math.max(firstClearRow, CANVAS_DRAFT_TOP);
}

export function sameCanvasInsets(left: CanvasFitInsets | undefined, right: CanvasFitInsets | undefined): boolean {
  return (left?.top ?? 0) === (right?.top ?? 0) && (left?.bottom ?? 0) === (right?.bottom ?? 0);
}

/** Keep the normal fit margin unless measured controls need more space on that edge. */
export function canvasFitMargins(size: InsetCanvasSize, margin: number): CanvasFitInsets {
  return { top: Math.max(margin, size.fitInsets?.top ?? 0), bottom: Math.max(margin, size.fitInsets?.bottom ?? 0) };
}

export function photoSeatRect(canvas: CanvasSeatRect, viewport: Viewport, width: number, height: number): CanvasSeatRect {
  const left = canvas.left + viewport.panX;
  const top = canvas.top + viewport.panY;
  return { left, top, right: left + width * viewport.zoom, bottom: top + height * viewport.zoom };
}
