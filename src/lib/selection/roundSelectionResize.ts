import {
  boundsFromMask, createSelectionFromNormalizedMask, growSelection, shrinkSelection, type Selection,
} from '@/model/Selection';
import { ensureSelectionBlockSummary } from '@/model/selectionBlockSummary';

const STRIP = 64;
const EMPTY = 0, SOLID = 1, MIXED = 2;

/**
 * Largest (grow) or smallest (shrink) value within `reach` steps along one diagonal, in place. The strips follow the
 * diagonal, so each is a plain vertical running maximum and never reads a pixel another strip has written.
 */
function spreadAlongDiagonal(data: Float32Array, width: number, height: number, reach: number, slope: 1 | -1, grow: boolean): void {
  const span = reach * 2 + 1;
  const outside = grow ? 0 : 1;
  // Shrink runs as the maximum of the negated values.
  const sign = grow ? 1 : -1;
  const strip = new Float32Array(STRIP * height), states = new Uint8Array(height), results = new Uint8Array(height);
  const suffix = new Float32Array(STRIP * span), prefix = new Float32Array(STRIP);
  // One pixel at the winning value settles its whole window; the yielding value never changes a result.
  const wins = grow ? 1 : 0, yields = 1 - wins;
  const winState = grow ? SOLID : EMPTY, yieldState = grow ? EMPTY : SOLID;
  const firstU = slope === 1 ? -(height - 1) : 0, lastU = slope === 1 ? width - 1 : width + height - 2;
  for (let u = firstU; u <= lastU; u += STRIP) {
    let plain = true;
    for (let y = 0; y < height; y += 1) {
      const x0 = u + slope * y, c0 = Math.max(0, -x0), c1 = Math.min(STRIP, width - x0), row = y * width + x0;
      if (c0 >= c1) { states[y] = yieldState; continue; }
      const first = data[row + c0]!;
      let c = c0 + 1;
      if (first === 0 || first === 1) while (c < c1 && data[row + c] === first) c += 1;
      if (c === c1 && first === yields) { states[y] = yieldState; continue; }
      plain = false;
      if (c === c1 && first === wins && c0 === 0 && c1 === STRIP) { states[y] = winState; continue; }
      states[y] = MIXED;
      const at = y * STRIP;
      if (c0 > 0 || c1 < STRIP) strip.fill(outside * sign, at, at + STRIP);
      for (c = c0; c < c1; c += 1) strip[at + c] = data[row + c]! * sign;
    }
    if (plain) continue;

    let winning = 0, mixed = 0;
    const enter = (y: number, by: 1 | -1) => {
      if (y < 0 || y >= height) return;
      if (states[y] === winState) winning += by;
      else if (states[y] === MIXED) mixed += by;
    };
    for (let y = 0; y < reach; y += 1) enter(y, 1);
    for (let y = 0; y < height; y += 1) {
      enter(y + reach, 1);
      enter(y - reach - 1, -1);
      results[y] = winning > 0 ? winState : mixed > 0 ? MIXED : yieldState;
      if (results[y] === winState && states[y] !== winState) {
        const x0 = u + slope * y, c0 = Math.max(0, -x0), c1 = Math.min(STRIP, width - x0);
        if (c0 < c1) data.fill(wins, y * width + x0 + c0, y * width + x0 + c1);
      }
    }

    // Row y sees rows y-reach..y+reach: its block's tail (suffix) and the next block's head (prefix). A row with a
    // mixed result has no winning row in sight, so only mixed rows are ever read from the strip.
    for (let block = 0; block < height; block += span) {
      const top = block - reach, end = Math.min(height, block + span);
      let from = block, to = end - 1;
      while (from < end && results[from] !== MIXED) from += 1;
      if (from === end) continue;
      while (results[to] !== MIXED) to -= 1;
      suffix.fill(outside * sign, (span - 1) * STRIP, span * STRIP);
      for (let row = span - 1; row >= from - block; row -= 1) {
        const y = top + row, at = row * STRIP;
        if (row < span - 1) suffix.copyWithin(at, at + STRIP, at + STRIP * 2);
        if (y < 0 || y >= height || states[y] !== MIXED) continue;
        for (let c = 0, read = y * STRIP; c < STRIP; c += 1) { const v = strip[read + c]!; if (v > suffix[at + c]!) suffix[at + c] = v; }
      }
      prefix.fill(outside * sign);
      for (let y = block; y <= to; y += 1) {
        const entering = y + reach;
        if (y > block && entering < height && states[entering] === MIXED) {
          for (let c = 0, read = entering * STRIP; c < STRIP; c += 1) { const v = strip[read + c]!; if (v > prefix[c]!) prefix[c] = v; }
        }
        if (results[y] !== MIXED) continue;
        const x0 = u + slope * y, at = (y - block) * STRIP;
        for (let c = Math.max(0, -x0), stop = Math.min(STRIP, width - x0); c < stop; c += 1) {
          const a = suffix[at + c]!, b = prefix[c]!;
          data[y * width + x0 + c] = (a > b ? a : b) * sign;
        }
      }
    }
  }
}

/**
 * Select > Grow and Shrink. Photoshop's Expand cuts a rectangle's corners into an octagon rather than keeping them
 * square, so the square pass covers part of the radius and the two diagonals the rest; straight edges still move by
 * exactly `radius`. Below 3 px the two shapes are the same. `growSelection` and `shrinkSelection` stay square: cut-out
 * and Ask code uses them to close gaps.
 */
function resizeSelectionRound(source: Selection, radius: number, grow: boolean): Selection {
  const r = Math.max(0, Math.round(radius));
  const { width, height, bounds } = source;
  const reach = Math.min(Math.round(r * (1 - Math.SQRT1_2)), Math.floor((r - 1) / 2));
  const square = r - reach * 2;
  if (reach < 1 || !bounds) return grow ? growSelection(source, r) : shrinkSelection(source, r, true);

  // The work window: the selection and its reach, plus room beyond the photo for the steps between the passes.
  const pad = reach * 2;
  const x0 = Math.max(bounds.x - r, -pad), y0 = Math.max(bounds.y - r, -pad);
  const w = Math.min(bounds.x + bounds.w + r, width + pad) - x0, h = Math.min(bounds.y + bounds.h + r, height + pad) - y0;
  const inX0 = Math.max(0, x0), inX1 = Math.min(width, x0 + w), inY0 = Math.max(0, y0), inY1 = Math.min(height, y0 + h);
  const work = new Float32Array(w * h);
  // Shrink counts what lies beyond the photo as selected, so a side on the photo's edge stays there.
  if (!grow) work.fill(1);
  for (let y = inY0; y < inY1; y += 1) work.set(source.data.subarray(y * width + inX0, y * width + inX1), (y - y0) * w + inX0 - x0);
  const framed = createSelectionFromNormalizedMask(w, h, work);
  const { data } = grow ? growSelection(framed, square) : shrinkSelection(framed, square, true);
  spreadAlongDiagonal(data, w, h, reach, 1, grow);
  spreadAlongDiagonal(data, w, h, reach, -1, grow);

  const out = new Float32Array(width * height);
  for (let y = inY0; y < inY1; y += 1) {
    const from = (y - y0) * w - x0;
    out.set(data.subarray(from + inX0, from + inX1), y * width + inX0);
  }
  const result = createSelectionFromNormalizedMask(width, height, out, source.feather, boundsFromMask(width, height, out));
  ensureSelectionBlockSummary(result);
  return result;
}

export const growSelectionRound = (source: Selection, radius: number): Selection => resizeSelectionRound(source, radius, true);
export const shrinkSelectionRound = (source: Selection, radius: number): Selection => resizeSelectionRound(source, radius, false);
