/**
 * Multigrid solve of the Healing membrane for the interactive brush.
 *
 * The plain solve in `heal.ts` relaxes every covered pixel at full resolution
 * from one flat value, so a wide brush spends most of a pointer frame carrying
 * the slow, smooth part of the answer across the patch. Here each cycle smooths
 * the full-size grid briefly, hands what is left (the residual) to a half-size
 * grid, recursively, and adds the upsampled correction back. The smooth part is
 * settled on grids where it is cheap; the full-size grid only settles detail.
 *
 * The result is the same harmonic membrane to within the stopping tolerance,
 * not the same bytes: callers whose output is pinned keep the plain solve.
 */

/** Change in a cycle's last sweep below which the membrane counts as settled (linear light, 0..1). */
const SETTLED = 0.000015;
/** Bound on cycles for masks the half-size grids represent badly (thin slivers). */
const MAX_CYCLES = 24;
const PRE_SWEEPS = 2;
const POST_SWEEPS = 2;
/** A grid this small is relaxed directly; halving it again gains nothing. */
const SMALLEST_EDGE = 6;

export interface HealMembraneSolveStats { cycles: number; }

interface Level {
  width: number;
  /** Interleaved three-channel unknown; fixed pixels hold the boundary (zero below the top level). */
  u: Float32Array;
  /** Right-hand side in the unknown's units; all zero at the top level. */
  f: Float32Array;
  /** Red-black list of `pixel * 3` for the pixels a sweep may change. */
  free: Uint32Array;
  /** Free pixels of the next level, as that level's pixel index, in raster order. */
  coarseFree: Uint32Array;
}

/** Covered pixels off the outer edge. The edge itself is always boundary. */
function freeMask(mask: ArrayLike<number>, width: number, height: number): Uint8Array {
  const free = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    if (mask[y * width + x]) free[y * width + x] = 1;
  }
  return free;
}

function redBlack(free: Uint8Array, width: number, height: number): Uint32Array {
  const offsets = new Uint32Array(Math.max(0, (width - 2) * (height - 2)));
  let count = 0;
  for (let parity = 0; parity < 2; parity++) for (let y = 1; y < height - 1; y++) {
    for (let x = 1 + ((y + parity) & 1); x < width - 1; x += 2) {
      if (free[y * width + x]) offsets[count++] = (y * width + x) * 3;
    }
  }
  return offsets.subarray(0, count);
}

function sweep(level: Level, sweeps: number): number {
  const { u, f, free } = level;
  const row = level.width * 3;
  let change = 0;
  for (let pass = 0; pass < sweeps; pass++) {
    change = 0;
    for (let i = 0; i < free.length; i++) {
      const index = free[i]!;
      for (let c = 0; c < 3; c++) {
        const k = index + c;
        const previous = u[k]!;
        const next = (u[k - 3]! + u[k + 3]! + u[k - row]! + u[k + row]!) * 0.25 + f[k]!;
        u[k] = next;
        const delta = next > previous ? next - previous : previous - next;
        if (delta > change) change = delta;
      }
    }
  }
  return change;
}

function cycle(levels: Level[], depth: number): number {
  const level = levels[depth]!;
  const next = levels[depth + 1];
  if (!next) {
    // Few enough unknowns that plain sweeps reach rounding error at once.
    let change = 1;
    for (let pass = 0; pass < 64 && change > 1e-7; pass++) change = sweep(level, 1);
    return change;
  }
  sweep(level, PRE_SWEEPS);

  const { u, f, width } = level;
  const row = width * 3;
  const coarseWidth = next.width;
  const coarseRow = coarseWidth * 3;
  // A half-size pixel is twice as wide, so its right-hand side is the sum (not
  // the mean) of its four pixels' residuals.
  next.u.fill(0);
  for (let i = 0; i < level.coarseFree.length; i++) {
    const coarsePixel = level.coarseFree[i]!;
    const cx = coarsePixel % coarseWidth;
    const cy = (coarsePixel - cx) / coarseWidth;
    const base = (cy * 2 * width + cx * 2) * 3;
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let child = 0; child < 4; child++) {
        const k = base + c + (child & 1) * 3 + (child >> 1) * row;
        sum += (u[k - 3]! + u[k + 3]! + u[k - row]! + u[k + row]!) * 0.25 + f[k]! - u[k]!;
      }
      next.f[coarsePixel * 3 + c] = sum;
    }
  }
  cycle(levels, depth + 1);

  // Add the correction, sampled bilinearly at pixel centres. Fixed half-size
  // pixels hold zero, so the correction fades to nothing at the boundary.
  const correction = next.u;
  const maxX = coarseWidth - 1;
  const maxY = correction.length / coarseRow - 1;
  const { free } = level;
  for (let i = 0; i < free.length; i++) {
    const offset = free[i]!;
    const pixel = offset / 3;
    const x = pixel % width;
    const y = (pixel - x) / width;
    // Centres sit a quarter of a half-size pixel either side of its centre.
    const x0 = (x - 1) >> 1;
    const y0 = (y - 1) >> 1;
    const x1 = x0 < maxX ? x0 + 1 : maxX;
    const y1 = y0 < maxY ? y0 + 1 : maxY;
    const tx = x & 1 ? 0.25 : 0.75;
    const ty = y & 1 ? 0.25 : 0.75;
    const a = y0 * coarseRow + x0 * 3;
    const b = y0 * coarseRow + x1 * 3;
    const d = y1 * coarseRow + x0 * 3;
    const e = y1 * coarseRow + x1 * 3;
    for (let c = 0; c < 3; c++) {
      const top = correction[a + c]! + (correction[b + c]! - correction[a + c]!) * tx;
      const bottom = correction[d + c]! + (correction[e + c]! - correction[d + c]!) * tx;
      u[offset + c] = u[offset + c]! + top + (bottom - top) * ty;
    }
  }
  return sweep(level, POST_SWEEPS);
}

/**
 * Solves Laplace's equation in place over the `mask` pixels of an interleaved
 * three-channel `membrane`. Pixels outside the mask, and masked pixels on the
 * outer edge, are the fixed boundary and are never written.
 */
export function solveHealMembraneMultigrid(
  membrane: Float32Array,
  mask: ArrayLike<number>,
  width: number,
  height: number,
  stats?: HealMembraneSolveStats,
): void {
  if (stats) stats.cycles = 0;
  const levels: Level[] = [];
  let free = freeMask(mask, width, height);
  let levelWidth = width;
  let levelHeight = height;
  let u = membrane;
  for (;;) {
    const offsets = redBlack(free, levelWidth, levelHeight);
    if (offsets.length === 0) break;
    const level: Level = { width: levelWidth, u, f: new Float32Array(u.length), free: offsets, coarseFree: new Uint32Array(0) };
    levels.push(level);
    if (Math.min(levelWidth, levelHeight) <= SMALLEST_EDGE) break;
    // A half-size pixel is free only when all four of its pixels are: a partly
    // fixed one would need a boundary value the residual problem does not have.
    const coarseWidth = levelWidth >> 1;
    const coarseHeight = levelHeight >> 1;
    const coarseFree = new Uint8Array(coarseWidth * coarseHeight);
    const list = new Uint32Array(coarseFree.length);
    let count = 0;
    for (let cy = 1; cy < coarseHeight - 1; cy++) for (let cx = 1; cx < coarseWidth - 1; cx++) {
      const at = cy * 2 * levelWidth + cx * 2;
      if (free[at] && free[at + 1] && free[at + levelWidth] && free[at + levelWidth + 1]) {
        coarseFree[cy * coarseWidth + cx] = 1;
        list[count++] = cy * coarseWidth + cx;
      }
    }
    if (count === 0) break;
    level.coarseFree = list.subarray(0, count);
    free = coarseFree;
    levelWidth = coarseWidth;
    levelHeight = coarseHeight;
    u = new Float32Array(coarseWidth * coarseHeight * 3);
  }
  if (levels.length === 0) return;
  for (let pass = 1; pass <= MAX_CYCLES; pass++) {
    if (stats) stats.cycles = pass;
    if (cycle(levels, 0) < SETTLED) break;
  }
}
