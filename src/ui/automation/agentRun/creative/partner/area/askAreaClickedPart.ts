import type { Selection } from '@/model/Selection';
import { getSelectionBlockSummary, SELECTION_BLOCK_INSIDE, SELECTION_BLOCK_OUTSIDE, SELECTION_BLOCK_SIZE } from '@/model/selectionBlockSummary';
import type { AskAreaPoint } from './askAreaBrushRaster';

/**
 * How one Point click's mask is cut down to the object under the click, and how much of the photo a mark covers.
 *
 * The object finder's first candidate for a click is often the clicked thing together with a separate thing beside
 * it: a click on a spoon lying next to a mug answered with the mug and the spoon as two separate parts (measured on a
 * generated mug-and-spoon photo, 2026-12-14; its own score for that candidate was 0.13). One click means one object,
 * so a Point mark keeps only the connected part under the click. A part attached to the object (a mug's handle, a
 * lamp's base joined through its stem) is connected to it and stays.
 */

/** The part search works on a grid at most this long on its long edge; one cell is the finest cut it makes, and two
 * parts less than a cell apart count as one. */
export const ASK_AREA_PART_GRID_EDGE = 512;
/** A click that landed just outside the mask (its edge, a feathered rim) takes the nearest part within this share of the grid's long edge. */
export const ASK_AREA_PART_CLICK_REACH = 0.02;
/** Above this share of the photo a mark is said to cover most of it, before Send. */
export const ASK_AREA_MOSTLY_PHOTO = 0.5;

/** 4-connected steps from each cell to the nearest non-zero cell of `seed` (a large number when there is none). */
export function askAreaGridDistance(seed: Uint8Array, width: number, height: number): Int32Array {
  const n = width * height;
  const d = new Int32Array(n).fill(0x3fffffff);
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  for (let i = 0; i < n; i++) if (seed[i]) { d[i] = 0; queue[tail++] = i; }
  while (head < tail) {
    const i = queue[head++]!;
    const x = i % width, next = d[i]! + 1;
    if (x > 0 && d[i - 1]! > next) { d[i - 1] = next; queue[tail++] = i - 1; }
    if (x < width - 1 && d[i + 1]! > next) { d[i + 1] = next; queue[tail++] = i + 1; }
    if (i >= width && d[i - width]! > next) { d[i - width] = next; queue[tail++] = i - width; }
    if (i + width < n && d[i + width]! > next) { d[i + width] = next; queue[tail++] = i + width; }
  }
  return d;
}

/**
 * Clears from a document-sized mask the grid cells that were in the mark (`before`) and are not kept (`kept`), and
 * every cell outside the kept mark that lies nearer the dropped part than the kept part, so the feather ramp round a
 * dropped part goes with it instead of floating as a faint halo. The kept part's own ramp is nearer to it and stays.
 */
export function clearDroppedAskAreaCells(mask: Float32Array, docWidth: number, docHeight: number, kept: Uint8Array, before: Uint8Array, width: number, height: number): Float32Array {
  const fromKept = askAreaGridDistance(kept, width, height);
  const droppedCells = new Uint8Array(width * height);
  for (let i = 0; i < droppedCells.length; i++) droppedCells[i] = before[i] && !kept[i] ? 1 : 0;
  const fromDropped = askAreaGridDistance(droppedCells, width, height);
  const clear = new Uint8Array(width * height);
  for (let i = 0; i < clear.length; i++) clear[i] = !kept[i] && fromDropped[i]! < fromKept[i]! ? 1 : 0;
  const out = mask.slice();
  for (let y = 0; y < docHeight; y++) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / docHeight)) * width;
    for (let x = 0; x < docWidth; x++) {
      const s = sy + Math.min(width - 1, Math.floor(((x + 0.5) * width) / docWidth));
      if (clear[s]) out[y * docWidth + x] = 0;
    }
  }
  return out;
}

/** The 8-connected part of `grid` holding `start`, as a 0/1 grid, and its cell count. */
function partOf(grid: Uint8Array, width: number, height: number, start: number): { part: Uint8Array; size: number } {
  const part = new Uint8Array(width * height);
  const stack = [start];
  part[start] = 1;
  let size = 0;
  while (stack.length) {
    const i = stack.pop()!;
    size++;
    const x = i % width, y = (i - x) / width;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= height) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        if (nx < 0 || nx >= width || (dx === 0 && dy === 0)) continue;
        const j = ny * width + nx;
        if (grid[j] && !part[j]) { part[j] = 1; stack.push(j); }
      }
    }
  }
  return { part, size };
}

/**
 * The marked cell nearest the click (straight-line distance) within `reach` cells, or -1. Rings are searched outwards
 * until the ring itself is farther than the best cell found, so a nearer cell on a later ring still wins.
 */
function nearestMarked(grid: Uint8Array, width: number, height: number, cx: number, cy: number, reach: number): number {
  let best = -1, bestD = Infinity;
  for (let r = 0; r <= reach && r * r <= bestD; r++) {
    for (let y = Math.max(0, cy - r); y <= Math.min(height - 1, cy + r); y++) {
      for (let x = Math.max(0, cx - r); x <= Math.min(width - 1, cx + r); x++) {
        if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r || !grid[y * width + x]) continue;
        const d = (x - cx) ** 2 + (y - cy) ** 2;
        if (d < bestD) { bestD = d; best = y * width + x; }
      }
    }
  }
  return best;
}

/**
 * A Point mark (document-sized, 0..1) cut down to the connected part under `click` (document pixels): every other
 * separate part is cleared with its feather ramp. The mask comes back unchanged (the same array) when it is one part,
 * or when no part lies under or right beside the click. `dropped` counts the grid cells cleared.
 */
export function keepClickedAskAreaPart(mask: Float32Array, docWidth: number, docHeight: number, click: AskAreaPoint): { mask: Float32Array; dropped: number } {
  if (!(docWidth >= 1 && docHeight >= 1) || mask.length !== docWidth * docHeight) return { mask, dropped: 0 };
  const scale = Math.min(1, ASK_AREA_PART_GRID_EDGE / Math.max(docWidth, docHeight));
  const width = Math.max(1, Math.round(docWidth * scale)), height = Math.max(1, Math.round(docHeight * scale));
  // A cell is marked when any document pixel in it is: a thin stem or handle narrower than a cell still joins its
  // object, and a click on any marked pixel lands on a marked cell.
  const grid = new Uint8Array(width * height);
  const cellX = new Int32Array(docWidth);
  for (let x = 0; x < docWidth; x++) cellX[x] = Math.min(width - 1, Math.floor(((x + 0.5) * width) / docWidth));
  for (let y = 0; y < docHeight; y++) {
    const row = Math.min(height - 1, Math.floor(((y + 0.5) * height) / docHeight)) * width;
    const at = y * docWidth;
    for (let x = 0; x < docWidth; x++) if (mask[at + x]! >= 0.5) grid[row + cellX[x]!] = 1;
  }
  let marked = 0;
  for (let i = 0; i < grid.length; i++) marked += grid[i]!;
  if (marked === 0) return { mask, dropped: 0 };
  const cx = Math.min(width - 1, Math.max(0, Math.floor(((Math.floor(click.x) + 0.5) * width) / docWidth)));
  const cy = Math.min(height - 1, Math.max(0, Math.floor(((Math.floor(click.y) + 0.5) * height) / docHeight)));
  const reach = Math.max(2, Math.round(ASK_AREA_PART_CLICK_REACH * Math.max(width, height)));
  const start = nearestMarked(grid, width, height, cx, cy, reach);
  if (start < 0) return { mask, dropped: 0 };
  const { part, size } = partOf(grid, width, height, start);
  if (size === marked) return { mask, dropped: 0 };
  return { mask: clearDroppedAskAreaCells(mask, docWidth, docHeight, part, grid, width, height), dropped: marked - size };
}

const coverageByMask = new WeakMap<Float32Array, number>();

/** Share of the photo a mark covers (pixels at one half or more). Remembered per mask, which is never edited in place. */
export function askAreaMarkCoverage(mask: Float32Array, selection?: Selection | null): number {
  const known = coverageByMask.get(mask);
  if (known !== undefined) return known;
  const summary = selection && selection.data === mask ? getSelectionBlockSummary(selection) : null;
  let n = 0;
  if (
    summary
    && summary.width === selection!.width
    && summary.height === selection!.height
    && summary.width * summary.height === mask.length
  ) {
    const { width, height, cols, rows, states } = summary;
    for (let by = 0; by < rows; by += 1) {
      const y0 = by * SELECTION_BLOCK_SIZE;
      const y1 = Math.min(height, y0 + SELECTION_BLOCK_SIZE);
      const bh = y1 - y0;
      const blockRow = by * cols;
      for (let bx = 0; bx < cols; bx += 1) {
        const state = states[blockRow + bx]!;
        if (state === SELECTION_BLOCK_OUTSIDE) continue;
        const x0 = bx * SELECTION_BLOCK_SIZE;
        const x1 = Math.min(width, x0 + SELECTION_BLOCK_SIZE);
        if (state === SELECTION_BLOCK_INSIDE) {
          n += (x1 - x0) * bh;
          continue;
        }
        for (let y = y0; y < y1; y += 1) {
          const row = y * width;
          for (let x = x0; x < x1; x += 1) {
            if (mask[row + x]! >= 0.5) n += 1;
          }
        }
      }
    }
  } else {
    for (let i = 0; i < mask.length; i += 1) {
      if (mask[i]! >= 0.5) n += 1;
    }
  }
  const share = mask.length ? n / mask.length : 0;
  coverageByMask.set(mask, share);
  return share;
}

/** The mark covers most of the photo, so Ask says so before Send. */
export function askAreaMarkCoversMostOfPhoto(mask: Float32Array | null): boolean {
  return mask !== null && askAreaMarkCoverage(mask) > ASK_AREA_MOSTLY_PHOTO;
}
