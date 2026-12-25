import { cloneSelection, createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import { ensureSelectionBlockSummary } from '@/model/selectionBlockSummary';

const TILE = 32;
const EMPTY = 0, SOLID = 1, MIXED = 2;
/** Coverage levels a soft pixel is counted in; a result within one level of the source keeps the source's own value. */
const LEVELS = 32;

/**
 * Every pixel follows the majority of the (2r+1)-pixel square round it, so corners round and
 * bumps, holes and teeth narrower than the radius go, while a straight edge stays on its pixel.
 *
 * The vote is taken per coverage level t: with `count` pixels at or above t in the window, the level's answer is
 * `(count - half the window) / side` taken as 0 below -1/4 and 1 above 1/4: exact on a straight edge, antialiased round
 * a corner, and a speck beside an edge leaves no faint trace.
 * The result is the mean over all levels, so a soft edge keeps its own ramp. Rows and columns beyond the photo repeat
 * its last one: a selection that touches the photo's edge stays there. Returns `source` itself when no pixel changes.
 */
function followMajority(source: Selection, r: number): { result: Selection; flipped: boolean } {
  const { width, height, data: src, bounds } = source;
  if (r === 0 || !bounds) return { result: source, flipped: false };
  let changed = false, flipped = false;
  const side = r * 2 + 1;
  const lastX = width - 1, lastY = height - 1;
  const cols = Math.ceil(width / TILE), rows = Math.ceil(height / TILE);

  // Tile states, with prefix sums that say at once whether a tile's whole window is empty or solid.
  const states = new Uint8Array(cols * rows);
  let hasSoft = false;
  for (let ty = 0; ty < rows; ty += 1) {
    const y1 = Math.min(height, (ty + 1) * TILE);
    for (let tx = 0; tx < cols; tx += 1) {
      const x0 = tx * TILE, x1 = Math.min(width, x0 + TILE);
      let empty = true, solid = true;
      for (let y = ty * TILE; y < y1 && (empty || solid || !hasSoft); y += 1) {
        for (let i = y * width + x0, end = y * width + x1; i < end; i += 1) {
          const v = src[i]!;
          if (v > 0) empty = false;
          if (!(v >= 1)) { solid = false; if (v > 0) hasSoft = true; }
        }
      }
      states[ty * cols + tx] = empty ? EMPTY : solid ? SOLID : MIXED;
    }
  }
  const stride = cols + 1;
  const notEmpty = new Int32Array(stride * (rows + 1)), notSolid = new Int32Array(stride * (rows + 1));
  for (let ty = 0; ty < rows; ty += 1) {
    for (let tx = 0; tx < cols; tx += 1) {
      const at = (ty + 1) * stride + tx + 1, state = states[ty * cols + tx]!;
      notEmpty[at] = notEmpty[at - 1]! + notEmpty[at - stride]! - notEmpty[at - stride - 1]! + (state === EMPTY ? 0 : 1);
      notSolid[at] = notSolid[at - 1]! + notSolid[at - stride]! - notSolid[at - stride - 1]! + (state === SOLID ? 0 : 1);
    }
  }

  // Per column, over the window's rows: pixels above 0, pixels at 1, and the soft ones by level.
  const above = new Int32Array(width), full = new Int32Array(width);
  const soft = hasSoft ? new Uint16Array(width * LEVELS) : null;
  const countRow = (y: number, sign: 1 | -1, against: number) => {
    const row = y * width, stateRow = Math.floor(y / TILE) * cols;
    for (let tx = 0; tx < cols; tx += 1) {
      const state = states[stateRow + tx]!;
      // A uniform tile entering while the same kind leaves changes nothing.
      if (state === EMPTY || (against >= 0 && state === SOLID && states[against + tx] === SOLID)) continue;
      const x0 = tx * TILE, x1 = Math.min(width, x0 + TILE);
      if (state === SOLID) {
        for (let x = x0; x < x1; x += 1) { above[x] = above[x]! + sign; full[x] = full[x]! + sign; }
        continue;
      }
      for (let x = x0; x < x1; x += 1) {
        const v = src[row + x]!;
        if (v >= 1) { above[x] = above[x]! + sign; full[x] = full[x]! + sign; } else if (v > 0) {
          above[x] = above[x]! + sign;
          const at = x * LEVELS + Math.floor(v * LEVELS);
          soft![at] = soft![at]! + sign;
        }
      }
    }
  };

  // The soft pixels of the whole window by level, brought to column `softX` only when a pixel needs them.
  const levels = new Int32Array(LEVELS);
  let softX = -1;
  const countSoftColumn = (x: number, sign: 1 | -1) => {
    const column = x < 0 ? 0 : x > lastX ? lastX : x;
    if (above[column] === full[column]) return;
    for (let b = 0, at = column * LEVELS; b < LEVELS; b += 1) levels[b] = levels[b]! + sign * soft![at + b]!;
  };
  const stepSoftColumns = (enter: number, leave: number) => {
    if (above[enter] === full[enter]) countSoftColumn(leave, -1);
    else if (above[leave] === full[leave]) countSoftColumn(enter, 1);
    else for (let b = 0, a = enter * LEVELS, c = leave * LEVELS; b < LEVELS; b += 1) levels[b] = levels[b]! + soft![a + b]! - soft![c + b]!;
  };
  const vote = (count: number) => {
    const share = (count / side - r) * 2 - 0.5;
    return share <= 0 ? 0 : share >= 1 ? 1 : share;
  };

  const out = new Float32Array(width * height);
  let minX = width, minY = height, maxX = -1, maxY = -1;
  const mark = (x0: number, x1: number, y0: number, y1: number) => {
    if (x0 < minX) minX = x0;
    if (x1 > maxX) maxX = x1;
    if (y0 < minY) minY = y0;
    if (y1 > maxY) maxY = y1;
  };
  // A majority never lies outside the selection's own box.
  const firstY = Math.max(0, bounds.y), endY = Math.min(height, bounds.y + bounds.h);
  const firstTx = Math.max(0, Math.floor(bounds.x / TILE)), endTx = Math.min(cols, Math.ceil((bounds.x + bounds.w) / TILE));
  for (let dy = -r; dy <= r; dy += 1) countRow(Math.min(lastY, Math.max(0, firstY + dy)), 1, -1);

  const runs: number[] = [];
  for (let y = firstY; y < endY; y += 1) {
    if (y > firstY) {
      const enter = Math.min(lastY, y + r), leave = Math.max(0, y - r - 1);
      if (enter !== leave) {
        countRow(enter, 1, Math.floor(leave / TILE) * cols);
        countRow(leave, -1, Math.floor(enter / TILE) * cols);
      }
    }
    if (y === firstY || y % TILE === 0) {
      runs.length = 0;
      const ty = Math.floor(y / TILE), y1 = Math.min(endY, (ty + 1) * TILE);
      const top = Math.floor(Math.max(0, ty * TILE - r) / TILE) * stride;
      const bottom = (Math.floor(Math.min(lastY, (ty + 1) * TILE - 1 + r) / TILE) + 1) * stride;
      for (let tx = firstTx; tx < endTx; tx += 1) {
        const left = Math.floor(Math.max(0, tx * TILE - r) / TILE);
        const right = Math.floor(Math.min(lastX, (tx + 1) * TILE - 1 + r) / TILE) + 1;
        const within = (sums: Int32Array) => sums[bottom + right]! - sums[top + right]! - sums[bottom + left]! + sums[top + left]!;
        if (within(notEmpty) === 0) continue;
        const x0 = tx * TILE, x1 = Math.min(width, x0 + TILE);
        if (within(notSolid) === 0) {
          for (let fy = y; fy < y1; fy += 1) out.fill(1, fy * width + x0, fy * width + x1);
          mark(x0, x1 - 1, y, y1 - 1);
        } else if (runs.length > 0 && runs[runs.length - 1] === x0) runs[runs.length - 1] = x1;
        else runs.push(x0, x1);
      }
    }
    const row = y * width;
    for (let i = 0; i < runs.length; i += 2) {
      const x0 = runs[i]!, x1 = runs[i + 1]!;
      let countAbove = 0, countFull = 0, first = -1, last = -1;
      for (let x = x0 - r; x <= x0 + r; x += 1) {
        const column = x < 0 ? 0 : x > lastX ? lastX : x;
        countAbove += above[column]!;
        countFull += full[column]!;
      }
      softX = -1;
      for (let x = x0; x < x1; x += 1) {
        if (x > x0) {
          const enter = x + r > lastX ? lastX : x + r, leave = x - r - 1 < 0 ? 0 : x - r - 1;
          countAbove += above[enter]! - above[leave]!;
          countFull += full[enter]! - full[leave]!;
        }
        const most = vote(countAbove), least = vote(countFull);
        let value = most;
        if (most !== least) {
          if (softX < 0 || x - softX > r) {
            levels.fill(0);
            for (let at = x - r; at <= x + r; at += 1) countSoftColumn(at, 1);
          } else {
            for (let at = softX + 1; at <= x; at += 1) stepSoftColumns(at + r > lastX ? lastX : at + r, at - r - 1 < 0 ? 0 : at - r - 1);
          }
          softX = x;
          let count = countAbove, sum = 0;
          for (let b = 0; b < LEVELS; b += 1) {
            const here = levels[b]!;
            sum += vote(count - here / 2);
            count -= here;
          }
          value = sum / LEVELS;
          const own = src[row + x]!;
          if (Math.abs(value - own) <= 1 / LEVELS) value = own;
        }
        const before = src[row + x]!;
        if (value !== before) {
          changed = true;
          if (Math.abs(value - before) > 0.5) flipped = true;
        }
        if (value > 0) {
          out[row + x] = value;
          if (first < 0) first = x;
          last = x;
        }
      }
      if (first >= 0) mark(first, last, y, y);
    }
  }

  if (!changed) return { result: source, flipped };
  const result = createSelectionFromNormalizedMask(width, height, out, source.feather,
    maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 });
  return { result, flipped };
}

/**
 * Select > Smooth. One vote leaves a corner's curve meeting the straight edge at a slight angle; a second at a third of
 * the radius runs the two together. Soft edges, where no pixel changes sides, have no such angle and skip it.
 */
export function smoothSelection(source: Selection, radius: number): Selection {
  const r = Math.max(0, Math.round(radius));
  const { result: voted, flipped } = followMajority(source, r);
  const result = flipped && r >= 5 ? followMajority(voted, Math.round(r / 3)).result : voted;
  // Always a new selection, as every other adjustment returns, never the source itself.
  const smooth = result === source ? cloneSelection(source) : result;
  ensureSelectionBlockSummary(smooth);
  return smooth;
}
