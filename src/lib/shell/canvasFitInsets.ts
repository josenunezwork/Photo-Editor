import type { CanvasSize, Viewport } from '@/model/EditorValueTypes';

export interface CanvasFitInsets { top: number; bottom: number; left?: number; /** These are the margins themselves, also where they are smaller than Fit's own. */ isExact?: boolean }
export type InsetCanvasSize = CanvasSize & {
  fitInsets?: CanvasFitInsets;
  /** A short-lived overlay contributes to an explicit Fit without moving an existing fitted view. */
  transientFitBottom?: number;
};
export interface CanvasSeatRect { left: number; right: number; top: number; bottom: number }
export const CANVAS_SEAT_GAP = 8;
/** The bottom-centre seat: 12 px from the canvas edge, at most 640 px wide. */
const CANVAS_DRAFT_EDGE = 12;
const CANVAS_DRAFT_MAX_WIDTH = 640;
/** Narrower than this, a gap beside the bottom-row controls cannot hold the bar on one row. */
const CANVAS_DRAFT_MIN_ROW_WIDTH = 520;
/** The Kept pill alone is short: a gap this wide holds it. */
export const KEPT_PILL_ROW_WIDTH = 240;
/**
 * Ask's stage for one photo: its card and the line under it are this high, and the photo has this much over it. With the
 * seat's edge and gap the two margins come to what Fit keeps anyway, so the photo is as large with Ask as without.
 */
export const ASK_STAGE = { top: 16, height: 76, width: 820 } as const;

/**
 * The engine's result bar over a photo: its distance from the canvas edge and from the photo, the one line that hangs
 * under it, and the least room at each side for its drafts and corrections.
 */
export const RESULT_BAR_SEAT = { edge: 8, gap: 6, line: 34, side: 200 } as const;
/**
 * Where the sides have no room, the drafts, the line and the corrections all hang under the bar: beside one another in a
 * row as wide as the canvas allows (`room`), or under one another at the bar's own width where even that is too narrow.
 */
export function resultBarStack(canvasWidth: number): { height: number; room: number | null } {
  const room = canvasWidth - 2 * RESULT_BAR_SEAT.edge;
  return room >= 474 ? { height: 102, room } : { height: 148, room: null };
}
/** Pixels free on each side of that bar, or null where the canvas is too narrow for anything to stand there. */
export function resultBarSideRoom(canvasWidth: number, barWidth: number): number | null {
  const { edge, gap, side } = RESULT_BAR_SEAT;
  const free = Math.floor(Math.max(edge, (canvasWidth - barWidth) / 2) - edge - gap);
  return free >= side ? free : null;
}
/**
 * What Fit keeps clear over the photo for that bar, its line and a row of drafts under it: a third of a short canvas at most.
 * Drafts under one another, or beside a photo that must not shrink, get only the height it leaves free: it can start at `lowest`.
 */
export function resultBarRoom(bar: { width: number; height: number }, canvas: { width: number; height: number }, lowest: number, shrinks: boolean): number {
  const { edge, gap, line } = RESULT_BAR_SEAT;
  const most = Math.round(canvas.height / 3);
  const least = Math.min(edge + bar.height + line + gap, most);
  if (resultBarSideRoom(canvas.width, bar.width) !== null) return least;
  const { height, room } = resultBarStack(canvas.width);
  return Math.max(least, Math.min(least + height - line, room !== null && shrinks ? most : lowest));
}

/** Reserve only visible chrome that crosses this canvas, including portals outside its DOM tree. */
export function canvasFitInsets(canvas: CanvasSeatRect, top: readonly CanvasSeatRect[], bottom: readonly CanvasSeatRect[]): CanvasFitInsets {
  const crosses = (box: CanvasSeatRect) => box.right > canvas.left && box.left < canvas.right
    && box.bottom > canvas.top && box.top < canvas.bottom && box.bottom > box.top;
  return {
    top: Math.max(0, ...top.filter(crosses).map(box => box.bottom - canvas.top + CANVAS_SEAT_GAP)),
    bottom: Math.max(0, ...bottom.filter(crosses).map(box => canvas.bottom - box.top + CANVAS_SEAT_GAP)),
  };
}

/** Where the floating draft bar sits, relative to the canvas box. */
export interface CanvasDraftSeat { bottom: number; centerX: number; width: number }

/**
 * The bottom-centre seat. The bar takes the bottom row when a gap there beside the other bottom-row controls (the
 * view bar, the bell, Jobs) is wide enough; otherwise it is centred and lifted just above them. `leftInset` is the
 * vertical ruler, which the bar clears.
 */
/** The stage's seat: centred under the photo, as wide as what stands in the corners of the bottom row allows. Null where that leaves too little. */
export function askStageSeat(canvas: CanvasSeatRect, leftInset: number, seats: readonly CanvasSeatRect[]): CanvasDraftSeat | null {
  const middle = (canvas.left + leftInset + canvas.right) / 2, bottom = canvas.bottom - CANVAS_DRAFT_EDGE, top = bottom - ASK_STAGE.height;
  const inRow = seats.filter(seat => seat.bottom > seat.top && seat.top < bottom && seat.bottom > top && seat.right > canvas.left && seat.left < canvas.right);
  const half = Math.min(ASK_STAGE.width / 2, canvas.right - CANVAS_DRAFT_EDGE - middle, ...inRow.map(seat => Math.max(seat.left - middle, middle - seat.right) - CANVAS_SEAT_GAP));
  return half * 2 < CANVAS_DRAFT_MIN_ROW_WIDTH ? null : { bottom: CANVAS_DRAFT_EDGE, centerX: middle - canvas.left, width: half * 2 };
}

export function canvasDraftSeat(canvas: CanvasSeatRect, leftInset: number, height: number, seats: readonly CanvasSeatRect[], leastRow = CANVAS_DRAFT_MIN_ROW_WIDTH): CanvasDraftSeat {
  const lo = canvas.left + leftInset + CANVAS_DRAFT_EDGE;
  const hi = Math.max(lo, canvas.right - CANVAS_DRAFT_EDGE);
  const rowBottom = canvas.bottom - CANVAS_DRAFT_EDGE;
  const rowTop = rowBottom - height;
  const inRow = seats.filter(seat => seat.bottom > seat.top && seat.right > seat.left
    && seat.top < rowBottom && seat.bottom > rowTop && seat.right > lo && seat.left < hi)
    .sort((x, y) => x.left - y.left);
  const centred = (from: number, to: number, bottom: number): CanvasDraftSeat => {
    const width = Math.min(CANVAS_DRAFT_MAX_WIDTH, to - from);
    return { bottom, centerX: (from + to) / 2 - canvas.left, width };
  };
  if (!inRow.length) return centred(lo, hi, CANVAS_DRAFT_EDGE);
  let best = { from: lo, to: lo };
  let cursor = lo;
  for (const seat of [...inRow, { left: hi + CANVAS_SEAT_GAP, right: hi, top: 0, bottom: 0 }]) {
    const to = seat.left - CANVAS_SEAT_GAP;
    if (to - cursor > best.to - best.from) best = { from: cursor, to };
    cursor = Math.max(cursor, seat.right + CANVAS_SEAT_GAP);
  }
  if (best.to - best.from >= leastRow) return centred(best.from, best.to, CANVAS_DRAFT_EDGE);
  return centred(lo, hi, Math.max(...inRow.map(seat => canvas.bottom - seat.top)) + CANVAS_SEAT_GAP);
}

/** The seat as a box in page pixels. */
export function canvasDraftRect(canvas: CanvasSeatRect, seat: CanvasDraftSeat, height: number): CanvasSeatRect {
  const left = canvas.left + seat.centerX - seat.width / 2;
  const bottom = canvas.bottom - seat.bottom;
  return { left, right: left + seat.width, top: bottom - height, bottom };
}

/** True when two boxes come closer than the seat gap. */
export function seatsTouch(a: CanvasSeatRect, b: CanvasSeatRect): boolean {
  return a.left < b.right + CANVAS_SEAT_GAP && b.left < a.right + CANVAS_SEAT_GAP
    && a.top < b.bottom + CANVAS_SEAT_GAP && b.top < a.bottom + CANVAS_SEAT_GAP;
}

export function sameCanvasInsets(left: CanvasFitInsets | undefined, right: CanvasFitInsets | undefined): boolean {
  return (left?.top ?? 0) === (right?.top ?? 0)
    && (left?.bottom ?? 0) === (right?.bottom ?? 0)
    && (left?.left ?? 0) === (right?.left ?? 0)
    && (left?.isExact ?? false) === (right?.isExact ?? false);
}

/** Keep the normal fit margin unless measured controls need more space on that edge. */
export function canvasFitMargins(size: InsetCanvasSize, margin: number): CanvasFitInsets {
  if (size.fitInsets?.isExact) return { top: size.fitInsets.top, bottom: size.fitInsets.bottom };
  return { top: Math.max(margin, size.fitInsets?.top ?? 0), bottom: Math.max(margin, size.fitInsets?.bottom ?? 0) };
}

export function photoSeatRect(canvas: CanvasSeatRect, viewport: Viewport, width: number, height: number): CanvasSeatRect {
  const left = canvas.left + viewport.panX;
  const top = canvas.top + viewport.panY;
  return { left, top, right: left + width * viewport.zoom, bottom: top + height * viewport.zoom };
}
