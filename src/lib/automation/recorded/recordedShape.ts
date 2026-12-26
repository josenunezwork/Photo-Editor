/**
 * The area of an adjustment, to the pixel. One that is no plain box, such as an oval, a lasso or a soft edge, keeps its
 * shape beside that box: how much of each cell of a grid over it is taken. On another photo the shape is stretched over
 * the box as it lies there, so the area repeats as it was drawn.
 */

import { RECORDED_AUTOMATION_LIMITS, type RecordedShapeV1, type RecordedStepV1 } from './recordedAutomationTypes';

interface Mask {
  readonly width: number;
  readonly height: number;
  readonly data: ArrayLike<number>;
  /** Nothing outside of it is taken. */
  readonly bounds?: Readonly<{ x: number; y: number; w: number; h: number }> | null;
}
interface Edges { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

export interface RecordedAreaV1 {
  /** In the photo's pixels. */
  readonly box: Edges;
  /** Absent when the area fills its box. */
  readonly shape?: RecordedShapeV1;
}

/** Less of a pixel than this is nothing, and all but this is the whole pixel. */
const HAIR = 1 / 510;
const { maxShapeCells, maxShapeChars } = RECORDED_AUTOMATION_LIMITS;

/** The box around the pixels that hold more than `least`, of those `within`. */
export function recordedEdgesV1({ bounds, data, height, width }: Mask, least: number, within?: Edges): Edges | null {
  const { x0, x1, y0, y1 } = within ?? (bounds ? { x0: bounds.x, y0: bounds.y, x1: bounds.x + bounds.w, y1: bounds.y + bounds.h } : { x0: 0, y0: 0, x1: width, y1: height });
  let left = x1, right = x0, top = y1, bottom = y0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0, at = y * width + x0; x < x1; x += 1, at += 1) {
      if (!(data[at]! > least)) continue;
      if (x < left) left = x;
      if (x >= right) right = x + 1;
      if (y < top) top = y;
      bottom = y + 1;
    }
  }
  return right > left ? { x0: left, y0: top, x1: right, y1: bottom } : null;
}

function isFull({ data, width }: Mask, { x0, x1, y0, y1 }: Edges): boolean {
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) if (!(data[y * width + x]! >= 1 - HAIR)) return false;
  return true;
}

/** Whether its edge is as sharp as a marquee or a lasso draws one: no pixel that is taken in part lies among others that are. */
function isSharp({ data, width }: Mask, { x0, x1, y0, y1 }: Edges): boolean {
  const isPart = (at: number) => data[at]! > HAIR && data[at]! < 1 - HAIR;
  for (let y = y0 + 1; y < y1 - 1; y += 1) {
    for (let x = x0 + 1, at = y * width + x; x < x1 - 1; x += 1, at += 1) {
      if (isPart(at) && isPart(at - 1) && isPart(at + 1) && isPart(at - width) && isPart(at + width)) return false;
    }
  }
  return true;
}

/** Neighbouring cells that are alike as one run: how many, and how much of each is taken. */
function runsOf(cells: Uint8Array): string {
  let bytes = '';
  for (let at = 0, end = 0; at < cells.length; at = end) {
    end = at + 1;
    while (end < cells.length && end - at < 255 && cells[end] === cells[at]) end += 1;
    bytes += String.fromCharCode(end - at, cells[at]!);
  }
  return btoa(bytes);
}

/** The cell in which each pixel along a side starts, and the part of the pixel that lies in it. The rest lies in the next cell. */
function pixelsOnCells(length: number, count: number) {
  const cell = Uint32Array.from({ length }, (_, at) => Math.floor((at * count) / length));
  return { cell, part: Float64Array.from(cell, (first, at) => Math.min(1, ((first + 1) * length) / count - at)) };
}

/** On as fine a grid as fits into `maxChars`. `full` is what a pixel holds that is taken whole. */
function shapeOf({ data, width }: Mask, { x0, x1, y0, y1 }: Edges, full: number, maxCells: number, maxChars: number): RecordedShapeV1 {
  const w = x1 - x0, h = y1 - y0, scale = Math.min(1, maxCells / Math.max(w, h));
  const columns = Math.max(1, Math.round(w * scale)), rows = Math.max(1, Math.round(h * scale));
  const across = pixelsOnCells(w, columns), down = pixelsOnCells(h, rows), taken = new Float64Array(columns * rows);
  for (let y = 0; y < h; y += 1) {
    const row = down.cell[y]! * columns, above = down.part[y]!, from = (y + y0) * width + x0;
    for (let x = 0; x < w; x += 1) {
      const value = data[from + x]!;
      if (!(value > 0)) continue;
      const cell = row + across.cell[x]!, left = value * across.part[x]!, right = value - left;
      taken[cell]! += left * above;
      if (right > 0) taken[cell + 1]! += right * above;
      if (above === 1) continue;
      taken[cell + columns]! += left * (1 - above);
      if (right > 0) taken[cell + columns + 1]! += right * (1 - above);
    }
  }
  const whole = (full * w * h) / (columns * rows), cells = Uint8Array.from(taken, (sum) => Math.round((sum / whole) * 255)), runs = runsOf(cells);
  return runs.length <= maxChars ? { columns, rows, runs }
    : shapeOf({ width: columns, height: rows, data: cells }, { x0: 0, y0: 0, x1: columns, y1: rows }, 255, Math.max(columns, rows) >> 1, maxChars);
}

function measure(mask: Mask): RecordedAreaV1 | null {
  const all = recordedEdgesV1(mask, HAIR);
  if (!all) return null;
  // A box that ends between two pixels takes a part of its outermost ones.
  const box = recordedEdgesV1(mask, 0.5, all);
  if (box && box.x0 - all.x0 <= 1 && box.y0 - all.y0 <= 1 && all.x1 - box.x1 <= 1 && all.y1 - box.y1 <= 1
    && isFull(mask, { x0: box.x0 + 1, y0: box.y0 + 1, x1: box.x1 - 1, y1: box.y1 - 1 })) return { box };
  return { box: all, shape: { ...shapeOf(mask, all, 1, maxShapeCells, maxShapeChars), ...(isSharp(mask, all) ? { sharp: true } : {}) } };
}

/** Several steps are made on one selection, and it is measured once. */
const measured = new WeakMap<Mask, RecordedAreaV1 | null>();

/** Where a selection lies and which shape it has; null when nothing is selected. */
export function recordedAreaV1(selection: Mask): RecordedAreaV1 | null {
  if (!(selection.data.length >= selection.width * selection.height)) return null;
  let area = measured.get(selection);
  if (area === undefined) measured.set(selection, area = measure(selection));
  return area;
}

/** The cells of a stored shape, row by row, each 0 to 255; null when they do not fill it. */
export function recordedShapeCellsV1({ columns, rows, runs }: RecordedShapeV1): Uint8Array | null {
  let bytes: string;
  try { bytes = atob(runs); } catch { return null; }
  const cells = new Uint8Array(columns * rows);
  let filled = 0;
  for (let at = 0; at + 1 < bytes.length; at += 2) {
    const count = bytes.charCodeAt(at);
    if (count === 0 || filled + count > cells.length) return null;
    cells.fill(bytes.charCodeAt(at + 1), filled, filled + count);
    filled += count;
  }
  return bytes.length % 2 === 0 && filled === cells.length ? cells : null;
}

/** The same steps, with their shapes on grids coarse enough to be kept together. */
export function recordedShapesWithinV1(steps: readonly RecordedStepV1[]): RecordedStepV1[] {
  const room = Math.floor(RECORDED_AUTOMATION_LIMITS.maxShapesChars / steps.filter((step) => step.kind === 'role-layer' && step.shape).length);
  return steps.map((step) => {
    if (step.kind !== 'role-layer' || !step.shape || step.shape.runs.length <= room) return step;
    const { columns, rows } = step.shape, data = recordedShapeCellsV1(step.shape);
    const coarser = data && shapeOf({ width: columns, height: rows, data }, { x0: 0, y0: 0, x1: columns, y1: rows }, 255, Math.max(columns, rows) >> 1, room);
    return coarser ? { ...step, shape: { ...step.shape, ...coarser } } : step;
  });
}

/**
 * What the shape leaves of `alpha`, the mask of its box on a photo of this size. `box` is that box in ten-thousandths of
 * the photo. Null when the shape cannot be read.
 */
export function drawRecordedShapeV1(alpha: Uint8Array, size: Readonly<{ width: number; height: number }>,
  box: Readonly<{ left: number; top: number; right: number; bottom: number }>, shape: RecordedShapeV1): Uint8Array | null {
  const cells = recordedShapeCellsV1(shape), { columns, rows } = shape;
  if (!cells) return null;
  // Pixels to a cell. Between two cells an edge fades over that many, and one that was sharp is made so again.
  const wide = ((box.right - box.left) * size.width) / 10_000 / columns, high = ((box.bottom - box.top) * size.height) / 10_000 / rows;
  // The box is rounded, so a cell of one pixel can measure a hair more: that one is right as it is.
  const sharpens = shape.sharp === true && Math.max(wide, high) > 1.05;
  // One more cell on every side: nothing beside a sharp edge, and beside a soft one what is there.
  const line = columns + 2, grid = new Uint8Array(line * (rows + 2));
  for (let row = sharpens ? 1 : 0; row < rows + (sharpens ? 1 : 2); row += 1) {
    const from = Math.min(rows - 1, Math.max(0, row - 1)) * columns, to = row * line;
    grid.set(cells.subarray(from, from + columns), to + 1);
    if (!sharpens) grid[to] = cells[from]!;
    if (!sharpens) grid[to + columns + 1] = cells[from + columns - 1]!;
  }
  /** For each pixel along a side, the cell whose middle lies before it, and how far it is from there to the next. */
  const between = (length: number, from: number, to: number, count: number) => Array.from({ length }, (_, at) => {
    const place = ((((at + 0.5) / length) * 10_000 - from) / (to - from)) * count + 0.5, cell = Math.min(count, Math.max(0, Math.floor(place)));
    return { cell, share: Math.min(1, Math.max(0, place - cell)) };
  });
  const across = between(size.width, box.left, box.right, columns), down = between(size.height, box.top, box.bottom, rows);
  const out = new Uint8Array(alpha.length);
  for (let y = 0, at = 0; y < size.height; y += 1) {
    const { cell: row, share: below } = down[y]!;
    for (let x = 0; x < size.width; x += 1, at += 1) {
      if (alpha[at] === 0) continue;
      const { cell, share } = across[x]!, first = row * line + cell;
      const a = grid[first]!, b = grid[first + 1]!, c = grid[first + line]!, d = grid[first + line + 1]!;
      let taken = (a * (1 - share) + b * share) * (1 - below) + (c * (1 - share) + d * share) * below;
      if (sharpens && taken > 0 && taken < 255) {
        // How much changes from this pixel to the next: across a sharp edge, all of it.
        const change = Math.hypot(((b - a) * (1 - below) + (d - c) * below) / wide, ((c - a) * (1 - share) + (d - b) * share) / high);
        if (change < 255) taken = Math.min(255, Math.max(0, ((taken - 127.5) * 255) / Math.max(1, change) + 127.5));
      }
      out[at] = Math.round((alpha[at]! / 255) * taken);
    }
  }
  return out;
}
