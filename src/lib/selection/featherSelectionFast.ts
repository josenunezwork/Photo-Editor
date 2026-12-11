import {
  cloneSelection,
  createSelectionFromNormalizedMask,
  featherSelection,
  type Selection,
} from '@/model/Selection';
import {
  attachUniformSelectionBlockSummary,
  ensureSelectionBlockSummary,
  SELECTION_BLOCK_OUTSIDE,
} from '@/model/selectionBlockSummary';

/**
 * Below this sigma the exact Gaussian is as fast or faster and exact. Measured
 * on a near-frame ellipse (scripts/bench/featherSelection/measure.ts), 24 MP:
 * exact 166 ms at r10 and 303 ms at r25 against about 280-380 ms for the box path
 * at every radius, so the crossover is near r25 (sigma 7); the exact path also
 * skips uniform chunks that the box passes cannot. Boxes are also coarser at small sigma.
 */
export const FEATHER_FAST_MIN_SIGMA = 7;

/** Kovesi's box sizes that approximate a Gaussian of the given sigma with n boxes. */
function boxesForGauss(sigma: number, n: number): number[] {
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl -= 1;
  const wu = wl + 2;
  const mIdeal = (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4);
  const m = Math.round(mIdeal);
  const radii: number[] = [];
  for (let i = 0; i < n; i += 1) radii.push(((i < m ? wl : wu) - 1) / 2);
  return radii;
}

/** Horizontal running-sum box blur with clamp-to-edge borders over a w x h plane. */
function boxBlurH(src: Float32Array, dst: Float32Array, w: number, h: number, r: number): void {
  const norm = 1 / (2 * r + 1);
  for (let y = 0; y < h; y += 1) {
    const off = y * w;
    let sum = 0;
    for (let t = -r; t <= r; t += 1) {
      sum += src[off + (t < 0 ? 0 : t >= w ? w - 1 : t)]!;
    }
    dst[off] = sum * norm;
    for (let x = 1; x < w; x += 1) {
      const add = x + r >= w ? w - 1 : x + r;
      const sub = x - r - 1 < 0 ? 0 : x - r - 1;
      sum += src[off + add]! - src[off + sub]!;
      dst[off + x] = sum * norm;
    }
  }
}

/** Vertical running-sum box blur, streamed row-major over a per-column Float64 accumulator. */
function boxBlurV(src: Float32Array, dst: Float32Array, w: number, h: number, r: number, colSums: Float64Array): void {
  const norm = 1 / (2 * r + 1);
  colSums.fill(0);
  for (let t = -r; t <= r; t += 1) {
    const row = (t < 0 ? 0 : t >= h ? h - 1 : t) * w;
    for (let x = 0; x < w; x += 1) colSums[x]! += src[row + x]!;
  }
  for (let x = 0; x < w; x += 1) dst[x] = colSums[x]! * norm;
  for (let y = 1; y < h; y += 1) {
    const addRow = (y + r >= h ? h - 1 : y + r) * w;
    const subRow = (y - r - 1 < 0 ? 0 : y - r - 1) * w;
    const dstRow = y * w;
    if (addRow === subRow) {
      for (let x = 0; x < w; x += 1) dst[dstRow + x] = colSums[x]! * norm;
    } else {
      for (let x = 0; x < w; x += 1) {
        const s = colSums[x]! + src[addRow + x]! - src[subRow + x]!;
        colSums[x] = s;
        dst[dstRow + x] = s * norm;
      }
    }
  }
}

/**
 * Select > Feather for the interactive path: same contract as `featherSelection`
 * (sigma = radius / 3.5, radius <= 0 clones, empty selection gives an empty one,
 * edge lock replicates the canvas border), but the blur is three running-sum
 * boxes over the active bounds padded by the boxes' reach, so cost does not grow
 * with radius. Small sigma and edgeLock = false keep the exact Gaussian.
 */
export function featherSelectionFast(selection: Selection, radius: number, edgeLock = true): Selection {
  const sigma = Math.max(0, radius) / 3.5;
  if (sigma <= 0) return cloneSelection(selection);
  if (sigma < FEATHER_FAST_MIN_SIGMA || !edgeLock) return featherSelection(selection, radius, edgeLock);

  const { width, height } = selection;
  const b = selection.bounds;
  const x0b = b ? Math.max(0, b.x) : 0;
  const y0b = b ? Math.max(0, b.y) : 0;
  const x1b = b ? Math.min(width, b.x + b.w) : 0;
  const y1b = b ? Math.min(height, b.y + b.h) : 0;
  if (!b || width <= 0 || height <= 0 || x1b <= x0b || y1b <= y0b) {
    const empty = createSelectionFromNormalizedMask(width, height, new Float32Array(selection.data.length), radius, null);
    attachUniformSelectionBlockSummary(empty, SELECTION_BLOCK_OUTSIDE);
    return empty;
  }

  const radii = boxesForGauss(sigma, 3).filter((r) => r >= 1);
  const reach = radii.reduce((a, r) => a + r, 0);
  // Edge lock extends the canvas border outward forever, so the halo of a mask touching a canvas
  // side lives beyond it too. Each pass must see that halo, so on those sides the window grows
  // past the canvas by the full reach and is filled by replicating the border pixel; the window
  // border itself is then constant and a per-pass clamp is exact. Other sides stay inside the canvas.
  const wx0 = x0b === 0 ? -reach : Math.max(0, x0b - reach);
  const wx1 = x1b === width ? width + reach : Math.min(width, x1b + reach);
  const wy0 = y0b === 0 ? -reach : Math.max(0, y0b - reach);
  const wy1 = y1b === height ? height + reach : Math.min(height, y1b + reach);
  const ww = wx1 - wx0;
  const wh = wy1 - wy0;

  const a = new Float32Array(ww * wh);
  const inX0 = Math.max(0, wx0);
  const inX1 = Math.min(width, wx1);
  for (let y = 0; y < wh; y += 1) {
    const sy = Math.min(height - 1, Math.max(0, wy0 + y));
    const rowOff = sy * width;
    const dst = y * ww;
    a.set(selection.data.subarray(rowOff + inX0, rowOff + inX1), dst + (inX0 - wx0));
    if (wx0 < 0) a.fill(selection.data[rowOff]!, dst, dst + -wx0);
    if (wx1 > width) a.fill(selection.data[rowOff + width - 1]!, dst + (width - wx0), dst + ww);
  }
  const t = new Float32Array(ww * wh);
  const colSums = new Float64Array(ww);
  for (const r of radii) {
    boxBlurH(a, t, ww, wh, r);
    boxBlurV(t, a, ww, wh, r, colSums);
  }

  const out = new Float32Array(width * height);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = Math.max(0, -wy0); y < wh && wy0 + y < height; y += 1) {
    const src = y * ww;
    const dst = (wy0 + y) * width;
    let first = -1;
    let last = -1;
    for (let x = Math.max(0, -wx0); x < ww && wx0 + x < width; x += 1) {
      let v = a[src + x]!;
      // Running sums leave float residue where the exact result is zero; flush it.
      if (v < 1e-6) continue;
      if (v > 1) v = 1;
      out[dst + wx0 + x] = v;
      if (first < 0) first = x;
      last = x;
    }
    if (first >= 0) {
      if (wx0 + first < minX) minX = wx0 + first;
      if (wx0 + last > maxX) maxX = wx0 + last;
      if (wy0 + y < minY) minY = wy0 + y;
      if (wy0 + y > maxY) maxY = wy0 + y;
    }
  }
  const bounds = maxX < minX || maxY < minY
    ? null
    : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  const result = createSelectionFromNormalizedMask(width, height, out, radius, bounds);
  ensureSelectionBlockSummary(result);
  return result;
}
