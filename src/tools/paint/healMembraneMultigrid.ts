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

/** Byte-membrane solve: last-cycle change (8-bit levels) below which it counts as settled. */
const BYTE_SETTLED = 0.0005;
/** Bound on byte-membrane cycles; thin or ragged masks settle in far fewer. */
const BYTE_MAX_CYCLES = 60;
/** What a settled solve leaves over at a pixel is near 0.001; from here on the surface shows, or has run away. */
const BYTE_UNSETTLED = 0.05;

interface ByteLevel {
  width: number;
  height: number;
  /** Interleaved three-channel unknown; fixed pixels hold the boundary (zero below the top level). */
  u: Float64Array;
  /** Right-hand side, `n·u − Σ neighbours` units; all zero at the top level. */
  b: Float64Array;
  /** One byte per pixel: 1 = free (solved), 0 = fixed. */
  free: Uint8Array;
  /** Red-black list of free pixels whose four neighbours all exist. */
  inner: Uint32Array;
  /** Red-black list of free pixels on the outer edge (fewer than four neighbours). */
  edge: Uint32Array;
}

/** Number of times {@link solveByteHealMembrane} ran; tests read it to prove a route reaches it. */
export const byteHealMembraneCalls = { count: 0 };

function byteLevel(free: Uint8Array, width: number, height: number): ByteLevel {
  const inner: number[] = [];
  const edge: number[] = [];
  for (let parity = 0; parity < 2; parity++) for (let y = 0; y < height; y++) {
    for (let x = (y + parity) & 1; x < width; x += 2) {
      const p = y * width + x;
      if (!free[p]) continue;
      if (x > 0 && x < width - 1 && y > 0 && y < height - 1) inner.push(p);
      else edge.push(p);
    }
  }
  return {
    width, height, free,
    u: new Float64Array(width * height * 3),
    b: new Float64Array(width * height * 3),
    inner: Uint32Array.from(inner),
    edge: Uint32Array.from(edge),
  };
}

/** Red-black Gauss–Seidel on `n·u − Σ neighbours = b`; edge pixels use only the neighbours they have. */
function byteSweep(level: ByteLevel, sweeps: number): number {
  const { u, b, inner, edge, width, height } = level;
  const row = width * 3;
  let change = 0;
  for (let pass = 0; pass < sweeps; pass++) {
    change = 0;
    // Inner pixels (red then black), then edge pixels: any fixed order is a
    // Gauss–Seidel sweep; the edge list is short.
    const half = inner.length;
    for (let i = 0; i < half; i++) {
      const k = inner[i]! * 3;
      for (let c = 0; c < 3; c++) {
        const at = k + c;
        const next = (u[at - 3]! + u[at + 3]! + u[at - row]! + u[at + row]! + b[at]!) * 0.25;
        const delta = next - u[at]!;
        u[at] = next;
        const magnitude = delta < 0 ? -delta : delta;
        if (magnitude > change) change = magnitude;
      }
    }
    for (let i = 0; i < edge.length; i++) {
      const p = edge[i]!;
      const x = p % width;
      const y = (p - x) / width;
      const k = p * 3;
      for (let c = 0; c < 3; c++) {
        const at = k + c;
        let sum = b[at]!;
        let n = 0;
        if (x > 0) { sum += u[at - 3]!; n++; }
        if (x < width - 1) { sum += u[at + 3]!; n++; }
        if (y > 0) { sum += u[at - row]!; n++; }
        if (y < height - 1) { sum += u[at + row]!; n++; }
        if (n === 0) continue;
        const next = sum / n;
        const delta = next - u[at]!;
        u[at] = next;
        const magnitude = delta < 0 ? -delta : delta;
        if (magnitude > change) change = magnitude;
      }
    }
  }
  return change;
}

/** Residual `b + Σ neighbours − n·u` at a free pixel. */
function byteResidual(level: ByteLevel, p: number, c: number): number {
  const { u, b, width, height } = level;
  const row = width * 3;
  const x = p % width;
  const y = (p - x) / width;
  const at = p * 3 + c;
  let sum = b[at]!;
  let n = 0;
  if (x > 0) { sum += u[at - 3]!; n++; }
  if (x < width - 1) { sum += u[at + 3]!; n++; }
  if (y > 0) { sum += u[at - row]!; n++; }
  if (y < height - 1) { sum += u[at + row]!; n++; }
  return sum - n * u[at]!;
}

function byteCycle(levels: ByteLevel[], depth: number): number {
  const level = levels[depth]!;
  const next = levels[depth + 1];
  if (!next) {
    let change = 1;
    for (let pass = 0; pass < 96 && change > 1e-9; pass++) change = byteSweep(level, 1);
    return change;
  }
  byteSweep(level, PRE_SWEEPS);
  const { width, height, free } = level;
  const coarseWidth = next.width;
  next.u.fill(0);
  next.b.fill(0);
  // Coarse right-hand side = sum of the children's residuals (a coarse pixel is
  // twice as wide, so the unscaled operator's right-hand side is four means).
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = y * width + x;
    if (!free[p]) continue;
    const coarse = (y >> 1) * coarseWidth + (x >> 1);
    if (!next.free[coarse]) continue;
    for (let c = 0; c < 3; c++) next.b[coarse * 3 + c] = next.b[coarse * 3 + c]! + byteResidual(level, p, c);
  }
  byteCycle(levels, depth + 1);
  // Bilinear correction at pixel centres; fixed coarse pixels hold zero.
  const correction = next.u;
  const coarseRow = coarseWidth * 3;
  const maxX = coarseWidth - 1;
  const maxY = next.height - 1;
  const { u } = level;
  for (let y = 0; y < height; y++) {
    const yy = (y - 1) >> 1;
    const y0 = yy < 0 ? 0 : yy > maxY ? maxY : yy;
    const y1 = yy + 1 > maxY ? maxY : yy + 1;
    const ty = y & 1 ? 0.25 : 0.75;
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (!free[p]) continue;
      const xx = (x - 1) >> 1;
      const x0 = xx < 0 ? 0 : xx > maxX ? maxX : xx;
      const x1 = xx + 1 > maxX ? maxX : xx + 1;
      const tx = x & 1 ? 0.25 : 0.75;
      const a = y0 * coarseRow + x0 * 3;
      const bb = y0 * coarseRow + x1 * 3;
      const d = y1 * coarseRow + x0 * 3;
      const e = y1 * coarseRow + x1 * 3;
      for (let c = 0; c < 3; c++) {
        const top = correction[a + c]! + (correction[bb + c]! - correction[a + c]!) * tx;
        const bottom = correction[d + c]! + (correction[e + c]! - correction[d + c]!) * tx;
        u[p * 3 + c] = u[p * 3 + c]! + top + (bottom - top) * ty;
      }
    }
  }
  return byteSweep(level, POST_SWEEPS);
}

/**
 * Multigrid solve of the sRGB Healing-brush membrane (byte units, no bias).
 *
 * Solves Laplace's equation with the pixels around the mask as the boundary: every
 * masked pixel is free, including masked pixels on the outer edge, which
 * average only the neighbours they have; unmasked pixels are the fixed
 * boundary. `membrane` (interleaved RGB) holds the boundary values and the
 * starting guess on entry and the solution on exit. Unlike the linear-light
 * solve above, edge pixels are not forced to be boundary, so a stroke that
 * reaches the layer edge keeps the plain solve's behaviour there.
 *
 * `source` (interleaved RGB, in `n·u − Σ neighbours` units) bends the membrane
 * inside the mask. Omitted, the solve is the harmonic one above, byte for byte.
 */
export function solveByteHealMembrane(
  membrane: Float64Array,
  mask: ArrayLike<number>,
  width: number,
  height: number,
  stats?: HealMembraneSolveStats,
  source?: ArrayLike<number>,
): void {
  byteHealMembraneCalls.count += 1;
  solveByteGrids(membrane, mask, width, height, false, stats, source);
  settleByteHealMembrane(membrane, mask, width, height, source, stats);
}

/**
 * Solves again a membrane that did not settle, and leaves a settled one as it is.
 *
 * Where the masked area ends, to the right or below, on a multiple of a high power of two, every coarse grid puts that
 * end half a cell too far out, and the corrections grow instead of shrinking: a hole 1023 pixels wide came out white.
 */
export function settleByteHealMembrane(
  membrane: Float64Array, mask: ArrayLike<number>, width: number, height: number, source?: ArrayLike<number>, stats?: HealMembraneSolveStats,
): void {
  const size = width * height;
  const solved: ByteLevel = { width, height, u: membrane, b: source ? Float64Array.from(source) : new Float64Array(size * 3),
    free: new Uint8Array(0), inner: new Uint32Array(0), edge: new Uint32Array(0) };
  let settled = true;
  for (let p = 0; p < size && settled; p++) if (mask[p]) {
    for (let c = 0; c < 3; c++) if (!(Math.abs(byteResidual(solved, p, c)) < BYTE_UNSETTLED)) settled = false;
  }
  if (settled) return;
  for (let p = 0; p < size; p++) if (mask[p]) membrane.fill(0, p * 3, p * 3 + 3);
  solveByteGrids(membrane, mask, width, height, true, stats, source);
}

/** With `careful`, a coarse pixel beside a fixed one to its right or below is fixed too, so no grid reaches too far out. */
function solveByteGrids(
  membrane: Float64Array, mask: ArrayLike<number>, width: number, height: number, careful: boolean,
  stats?: HealMembraneSolveStats, source?: ArrayLike<number>,
): void {
  if (stats) stats.cycles = 0;
  let free = new Uint8Array(width * height);
  let any = false;
  for (let p = 0; p < free.length; p++) if (mask[p]) { free[p] = 1; any = true; }
  if (!any) return;
  const top = byteLevel(free, width, height);
  top.u = membrane;
  if (source) top.b.set(source);
  const levels: ByteLevel[] = [top];
  let levelWidth = width;
  let levelHeight = height;
  while (Math.min(levelWidth, levelHeight) > SMALLEST_EDGE) {
    // A coarse pixel is free only when every child it covers is free.
    const reach = careful ? 3 : 2;
    const coarseWidth = (levelWidth + 1) >> 1;
    const coarseHeight = (levelHeight + 1) >> 1;
    const coarseFree = new Uint8Array(coarseWidth * coarseHeight);
    let count = 0;
    for (let cy = 0; cy < coarseHeight; cy++) for (let cx = 0; cx < coarseWidth; cx++) {
      let all = true;
      for (let j = 0; j < reach && all; j++) for (let i = 0; i < reach; i++) {
        const x = cx * 2 + i;
        const y = cy * 2 + j;
        if (x < levelWidth && y < levelHeight && !free[y * levelWidth + x]) { all = false; break; }
      }
      if (all) { coarseFree[cy * coarseWidth + cx] = 1; count++; }
    }
    if (count === 0) break;
    levels.push(byteLevel(coarseFree, coarseWidth, coarseHeight));
    free = coarseFree;
    levelWidth = coarseWidth;
    levelHeight = coarseHeight;
  }
  if (levels.length === 1) {
    // No coarse grid can represent the mask (slivers): relax directly.
    let change = 1;
    for (let pass = 0; pass < 4 * Math.max(width, height) + 64 && change > BYTE_SETTLED * 0.1; pass++) change = byteSweep(top, 1);
    if (stats) stats.cycles = 1;
    return;
  }
  for (let pass = 1; pass <= BYTE_MAX_CYCLES; pass++) {
    if (stats) stats.cycles = pass;
    if (byteCycle(levels, 0) < BYTE_SETTLED) break;
  }
}
