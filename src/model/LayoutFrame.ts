import type { Size } from './types';

/**
 * A named, non-rendering digital deliverable inside a document. Layout frames
 * are guide metadata: they never crop pixels or move layers.
 */
export interface LayoutFrame {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  columns: number;
  gutter: number;
  margin: { top: number; right: number; bottom: number; left: number };
  safeArea: { top: number; right: number; bottom: number; left: number };
  visible: boolean;
}

export function normalizeLayoutFrames(value: readonly LayoutFrame[] | undefined, canvas: Size): LayoutFrame[] {
  if (!value) return [];
  const ids = new Set<string>();
  const finite = (input: number, fallback: number, min: number, max: number) =>
    Number.isFinite(input) ? Math.min(max, Math.max(min, Math.round(input))) : fallback;

  return value.flatMap((frame) => {
    if (!frame || typeof frame.id !== 'string' || !frame.id.trim() || ids.has(frame.id)) return [];
    ids.add(frame.id);
    const x = finite(frame.x, 0, 0, Math.max(0, canvas.w - 1));
    const y = finite(frame.y, 0, 0, Math.max(0, canvas.h - 1));
    const width = finite(frame.width, canvas.w - x, 1, Math.max(1, canvas.w - x));
    const height = finite(frame.height, canvas.h - y, 1, Math.max(1, canvas.h - y));
    const margin = frame.margin ?? { top: 0, right: 0, bottom: 0, left: 0 };
    const safeArea = frame.safeArea ?? { top: 0, right: 0, bottom: 0, left: 0 };
    const inset = (candidate: number, limit: number) => finite(candidate, 0, 0, Math.floor(limit / 2));
    const normalizedMargin = { top: inset(margin.top, height), right: inset(margin.right, width), bottom: inset(margin.bottom, height), left: inset(margin.left, width) };
    const columns = finite(frame.columns, 1, 1, 24);
    const contentWidth = Math.max(1, width - normalizedMargin.left - normalizedMargin.right);
    // Never emit negative columns: a gutter is bounded by the available
    // content width, not the full frame width.
    const gutter = finite(frame.gutter, 0, 0, maxLayoutGutter(columns, contentWidth));
    return [{
      id: frame.id,
      name: frame.name?.trim() || 'Layout frame',
      x,
      y,
      width,
      height,
      columns,
      gutter,
      margin: normalizedMargin,
      safeArea: { top: inset(safeArea.top, height), right: inset(safeArea.right, width), bottom: inset(safeArea.bottom, height), left: inset(safeArea.left, width) },
      visible: frame.visible !== false,
    }];
  });
}

/** The widest gutter that still leaves every column a pixel. */
export function maxLayoutGutter(columns: number, contentWidth: number): number {
  return columns > 1 ? Math.max(0, Math.floor((contentWidth - columns) / (columns - 1))) : 0;
}

/** Translate frames into a cropped document, retaining their inset semantics. */
export function cropLayoutFrames(frames: readonly LayoutFrame[], crop: { x: number; y: number; w: number; h: number }): LayoutFrame[] {
  const cropRight = crop.x + crop.w;
  const cropBottom = crop.y + crop.h;
  return normalizeLayoutFrames(frames.flatMap((frame) => {
    const left = Math.max(frame.x, crop.x);
    const top = Math.max(frame.y, crop.y);
    const right = Math.min(frame.x + frame.width, cropRight);
    const bottom = Math.min(frame.y + frame.height, cropBottom);
    if (right <= left || bottom <= top) return [];
    return [{ ...frame, x: left - crop.x, y: top - crop.y, width: right - left, height: bottom - top }];
  }), { w: crop.w, h: crop.h });
}

/** Move frames with a canvas anchor just like ordinary layer offsets. */
export function shiftLayoutFramesForCanvas(frames: readonly LayoutFrame[], offset: { x: number; y: number }, canvas: Size): LayoutFrame[] {
  // Canvas shrink is a geometric intersection, never an edge-clamp that
  // resurrects a frame completely outside the retained pixels.
  return cropLayoutFrames(frames.map((frame) => ({ ...frame, x: frame.x + offset.x, y: frame.y + offset.y })), { x: 0, y: 0, w: canvas.w, h: canvas.h });
}

export function flipLayoutFrames(frames: readonly LayoutFrame[], axis: 'horizontal' | 'vertical', canvas: Size): LayoutFrame[] {
  return normalizeLayoutFrames(frames.map((frame) => axis === 'horizontal'
    ? { ...frame, x: canvas.w - frame.x - frame.width, margin: { ...frame.margin, left: frame.margin.right, right: frame.margin.left }, safeArea: { ...frame.safeArea, left: frame.safeArea.right, right: frame.safeArea.left } }
    : { ...frame, y: canvas.h - frame.y - frame.height, margin: { ...frame.margin, top: frame.margin.bottom, bottom: frame.margin.top }, safeArea: { ...frame.safeArea, top: frame.safeArea.bottom, bottom: frame.safeArea.top } }), canvas);
}

export function rotateLayoutFrames90(frames: readonly LayoutFrame[], clockwise: boolean, canvas: Size): LayoutFrame[] {
  return normalizeLayoutFrames(frames.map((frame) => clockwise
    ? { ...frame, x: canvas.h - frame.y - frame.height, y: frame.x, width: frame.height, height: frame.width, margin: { top: frame.margin.left, right: frame.margin.top, bottom: frame.margin.right, left: frame.margin.bottom }, safeArea: { top: frame.safeArea.left, right: frame.safeArea.top, bottom: frame.safeArea.right, left: frame.safeArea.bottom } }
    : { ...frame, x: frame.y, y: canvas.w - frame.x - frame.width, width: frame.height, height: frame.width, margin: { top: frame.margin.right, right: frame.margin.bottom, bottom: frame.margin.left, left: frame.margin.top }, safeArea: { top: frame.safeArea.right, right: frame.safeArea.bottom, bottom: frame.safeArea.left, left: frame.safeArea.top } }), { w: canvas.h, h: canvas.w });
}

export interface LayoutColumnRect { x: number; y: number; width: number; height: number; }
/** Pure grid geometry used by the overlay and export-oriented callers. */
export function layoutFrameColumns(frame: LayoutFrame): LayoutColumnRect[] {
  const x = frame.x + frame.margin.left;
  const y = frame.y + frame.margin.top;
  const width = frame.width - frame.margin.left - frame.margin.right;
  const height = frame.height - frame.margin.top - frame.margin.bottom;
  if (!(width > 0) || !(height > 0)) return [];
  // Keep the declared column count and permit fractional guide geometry. This
  // is more truthful than inventing a 1px column that spills outside a 1px
  // content box at 24 columns.
  const gutter = Math.min(frame.gutter, frame.columns > 1 ? width / (frame.columns - 1) : 0);
  const columnWidth = (width - gutter * (frame.columns - 1)) / frame.columns;
  if (!(columnWidth > 0) || !Number.isFinite(columnWidth)) return [];
  return Array.from({ length: frame.columns }, (_, index) => ({ x: x + index * (columnWidth + gutter), y, width: columnWidth, height }));
}
