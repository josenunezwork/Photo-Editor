import { createSelectionFromNormalizedMask, type Selection, type SelectionBounds } from '@/model/Selection';

/** Where the selection's own rectangle goes: its new center and size in document pixels, turned by `angle` radians. */
export interface SelectionTransformBox {
  readonly cx: number;
  readonly cy: number;
  readonly w: number;
  readonly h: number;
  readonly angle: number;
}

export interface DocumentPoint { readonly x: number; readonly y: number }

/** Which side or corner is held: -1, 0 or 1 on each of the box's own axes. */
export interface SelectionTransformHandle { readonly hx: -1 | 0 | 1; readonly hy: -1 | 0 | 1 }

const MIN_BOX_SIDE = 1;
const MAX_SAMPLES_PER_AXIS = 4;
/** The outline drawn while transforming is traced on a grid no finer than this along the longer side. */
const OUTLINE_GRID_MAX = 1024;

export function selectionTransformBox(bounds: SelectionBounds): SelectionTransformBox {
  return { cx: bounds.x + bounds.w / 2, cy: bounds.y + bounds.h / 2, w: bounds.w, h: bounds.h, angle: 0 };
}

export function selectionTransformIsIdentity(bounds: SelectionBounds, box: SelectionTransformBox): boolean {
  const start = selectionTransformBox(bounds);
  return box.cx === start.cx && box.cy === start.cy && box.w === start.w && box.h === start.h && box.angle % (Math.PI * 2) === 0;
}

function rotated(x: number, y: number, angle: number): DocumentPoint {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}

/** The point `(hx, hy)` of the box, from its center (0, 0) to its corners (±1, ±1), in document pixels. */
export function selectionTransformPoint(box: SelectionTransformBox, hx: number, hy: number): DocumentPoint {
  const offset = rotated(hx * box.w / 2, hy * box.h / 2, box.angle);
  return { x: box.cx + offset.x, y: box.cy + offset.y };
}

export function selectionTransformContains(box: SelectionTransformBox, point: DocumentPoint): boolean {
  const local = rotated(point.x - box.cx, point.y - box.cy, -box.angle);
  return Math.abs(local.x) <= box.w / 2 && Math.abs(local.y) <= box.h / 2;
}

/** Drags one handle to `pointer`. The opposite side stays put, or the center does with `fromCenter`. */
export function resizeSelectionTransform(
  start: SelectionTransformBox,
  { hx, hy }: SelectionTransformHandle,
  pointer: DocumentPoint,
  { proportional, fromCenter }: { readonly proportional: boolean; readonly fromCenter: boolean },
): SelectionTransformBox {
  const anchor = fromCenter ? { x: start.cx, y: start.cy } : selectionTransformPoint(start, -hx, -hy);
  const local = rotated(pointer.x - anchor.x, pointer.y - anchor.y, -start.angle);
  const reach = fromCenter ? 2 : 1;
  let w = hx === 0 ? start.w : Math.max(MIN_BOX_SIDE, hx * local.x * reach);
  let h = hy === 0 ? start.h : Math.max(MIN_BOX_SIDE, hy * local.y * reach);
  if (proportional) {
    const scale = Math.max(hx === 0 ? 0 : w / start.w, hy === 0 ? 0 : h / start.h, MIN_BOX_SIDE / Math.min(start.w, start.h));
    w = start.w * scale;
    h = start.h * scale;
  }
  if (fromCenter) return { ...start, w, h };
  const center = rotated(hx * w / 2, hy * h / 2, start.angle);
  return { ...start, w, h, cx: anchor.x + center.x, cy: anchor.y + center.y };
}

/** Turns the box by the angle the pointer has swept around its center; `snap` holds it to steps of 15°. */
export function turnSelectionTransform(start: SelectionTransformBox, from: DocumentPoint, to: DocumentPoint, snap: boolean): SelectionTransformBox {
  const swept = Math.atan2(to.y - start.cy, to.x - start.cx) - Math.atan2(from.y - start.cy, from.x - start.cx);
  const step = Math.PI / 12;
  const angle = snap ? Math.round((start.angle + swept) / step) * step : start.angle + swept;
  return { ...start, angle: Math.atan2(Math.sin(angle), Math.cos(angle)) };
}

/**
 * The selection with its mask moved, scaled and turned into `box`. Partial coverage is resampled, so soft edges stay
 * soft; what lands outside the document is cut off. `bounds` is null when nothing is left inside it.
 */
export function transformSelectionMask(selection: Selection, box: SelectionTransformBox): Selection {
  const { bounds, width, height, data } = selection;
  if (!bounds || selectionTransformIsIdentity(bounds, box)) return selection;
  const out = new Float32Array(width * height);
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([hx, hy]) => selectionTransformPoint(box, hx!, hy!));
  const xs = corners.map((corner) => corner.x), ys = corners.map((corner) => corner.y);
  const left = Math.max(0, Math.floor(Math.min(...xs)) - 1), right = Math.min(width, Math.ceil(Math.max(...xs)) + 1);
  const top = Math.max(0, Math.floor(Math.min(...ys)) - 1), bottom = Math.min(height, Math.ceil(Math.max(...ys)) + 1);
  // Document pixel → source pixel: undo the turn about the box's center, then the scale about the bounds' center.
  const scaleX = bounds.w / box.w, scaleY = bounds.h / box.h;
  const cos = Math.cos(box.angle), sin = Math.sin(box.angle);
  const xx = cos * scaleX, xy = sin * scaleX, yx = -sin * scaleY, yy = cos * scaleY;
  const originX = bounds.x + bounds.w / 2, originY = bounds.y + bounds.h / 2;
  // Shrinking averages several samples a pixel, so a thin part fades instead of dropping out.
  const samples = Math.min(MAX_SAMPLES_PER_AXIS, Math.max(1, Math.ceil(Math.max(scaleX, scaleY) - 1e-6)));
  const lastX = width - 1, lastY = height - 1;
  let minX = width, minY = height, maxX = -1, maxY = -1;

  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      let sum = 0;
      for (let row = 0; row < samples; row += 1) {
        const dy = y + (row + 0.5) / samples - box.cy;
        for (let column = 0; column < samples; column += 1) {
          const dx = x + (column + 0.5) / samples - box.cx;
          const sourceX = originX + xx * dx + xy * dy - 0.5;
          const sourceY = originY + yx * dx + yy * dy - 0.5;
          const x0 = Math.floor(sourceX), y0 = Math.floor(sourceY);
          if (x0 < -1 || y0 < -1 || x0 > lastX || y0 > lastY) continue;
          const fx = sourceX - x0, fy = sourceY - y0;
          const inX0 = x0 >= 0, inX1 = x0 < lastX;
          if (y0 >= 0) {
            const at = y0 * width + x0;
            if (inX0) sum += data[at]! * (1 - fx) * (1 - fy);
            if (inX1) sum += data[at + 1]! * fx * (1 - fy);
          }
          if (y0 < lastY) {
            const at = (y0 + 1) * width + x0;
            if (inX0) sum += data[at]! * (1 - fx) * fy;
            if (inX1) sum += data[at + 1]! * fx * fy;
          }
        }
      }
      const value = Math.min(1, sum / (samples * samples));
      // Float dust from the turn is not coverage; it would only stretch the bounds.
      if (value < 1e-4) continue;
      out[y * width + x] = value > 0.9999 ? 1 : value;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return createSelectionFromNormalizedMask(width, height, out, selection.feather,
    maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 });
}

/** The half-coverage outline as an SVG path in the bounds' own unit square (0 to 1 both ways), for a cheap live preview. */
export function selectionOutlinePath(selection: Selection): string {
  const { bounds, width, data } = selection;
  if (!bounds) return '';
  const cell = Math.max(1, Math.max(bounds.w, bounds.h) / OUTLINE_GRID_MAX);
  const columns = Math.max(1, Math.round(bounds.w / cell)), rows = Math.max(1, Math.round(bounds.h / cell));
  const inside = new Uint8Array((columns + 2) * (rows + 2));
  const stride = columns + 2;
  for (let row = 0; row < rows; row += 1) {
    const sourceY = bounds.y + Math.min(bounds.h - 1, Math.floor((row + 0.5) * bounds.h / rows));
    for (let column = 0; column < columns; column += 1) {
      const sourceX = bounds.x + Math.min(bounds.w - 1, Math.floor((column + 0.5) * bounds.w / columns));
      if (data[sourceY * width + sourceX]! >= 0.5) inside[(row + 1) * stride + column + 1] = 1;
    }
  }
  const parts: string[] = [];
  const unit = (value: number, count: number) => Number((value / count).toFixed(5)).toString();
  for (let line = 0; line <= rows; line += 1) {
    for (let column = 0; column < columns; column += 1) {
      const edge = (at: number) => inside[line * stride + at + 1] !== inside[(line + 1) * stride + at + 1];
      if (!edge(column)) continue;
      const from = column;
      while (column + 1 < columns && edge(column + 1)) column += 1;
      parts.push(`M${unit(from, columns)} ${unit(line, rows)}H${unit(column + 1, columns)}`);
    }
  }
  for (let line = 0; line <= columns; line += 1) {
    for (let row = 0; row < rows; row += 1) {
      const edge = (at: number) => inside[(at + 1) * stride + line] !== inside[(at + 1) * stride + line + 1];
      if (!edge(row)) continue;
      const from = row;
      while (row + 1 < rows && edge(row + 1)) row += 1;
      parts.push(`M${unit(line, columns)} ${unit(from, rows)}V${unit(row + 1, rows)}`);
    }
  }
  return parts.join('');
}
