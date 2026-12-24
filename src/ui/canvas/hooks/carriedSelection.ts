import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';

/** The selection moved by whole pixels. What passes the canvas edge is cut off; null when nothing is left. */
export function shiftSelectionPastEdges(selection: Selection, delta: LocalPoint): Selection | null {
  const { bounds, width, height } = selection;
  if (!bounds || (delta.x === 0 && delta.y === 0)) return selection;
  const left = Math.max(0, bounds.x + delta.x);
  const top = Math.max(0, bounds.y + delta.y);
  const right = Math.min(width, bounds.x + bounds.w + delta.x);
  const bottom = Math.min(height, bounds.y + bounds.h + delta.y);
  if (right <= left || bottom <= top) return null;
  const data = new Float32Array(width * height);
  for (let y = top; y < bottom; y += 1) {
    const from = (y - delta.y) * width - delta.x;
    data.set(selection.data.subarray(from + left, from + right), y * width + left);
  }
  return createSelectionFromNormalizedMask(width, height, data, selection.feather, { x: left, y: top, w: right - left, h: bottom - top });
}

/** Keeps at least one pixel of the outline on the canvas, so a move never drops the selection. */
export function keepSelectionOnCanvas({ bounds, width, height }: Selection, delta: LocalPoint): LocalPoint {
  if (!bounds) return { x: 0, y: 0 };
  // `|| 0` turns -0 into 0, which would otherwise read as a change.
  const keep = (value: number, low: number, size: number, limit: number) =>
    Math.min(limit - 1 - low, Math.max(1 - low - size, Math.round(value))) || 0;
  return { x: keep(delta.x, bounds.x, bounds.w, width), y: keep(delta.y, bounds.y, bounds.h, height) };
}
