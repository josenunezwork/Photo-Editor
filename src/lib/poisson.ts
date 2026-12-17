/**
 * Poisson / harmonic fill — gradient-domain hole filling.
 *
 * This is the math behind Photoshop's healing brush and "Paste seamlessly":
 * instead of copying pixels, it reconstructs the masked region by solving
 * Laplace's equation ∇²f = 0 on the hole interior with the surrounding pixels as
 * a fixed (Dirichlet) boundary. The solution is the smoothest possible surface
 * that exactly matches the boundary colour — perfect for erasing scratches,
 * power lines, or small objects sitting on a smooth/gradient background, where a
 * texture-copy fill would look busy.
 *
 * Small holes and explicit SOR calls solve per RGB channel with Gauss–Seidel +
 * successive over-relaxation (SOR) on the hole's 1-px-padded bounding box
 * (bit-identical to a full-image SOR solve). Large holes route to the existing
 * WASM-SIMD multigrid solver (`heal_membrane_linear_rgba` via lazy registration,
 * keeping `healWasm.ts` out of boot chunks and avoiding import-time side effects
 * on `heal.ts`) with half-sample mirror reflection so holes touching the image
 * edge keep exact Neumann boundary conditions. When WASM is not registered yet,
 * large holes use the JS multigrid solver (`solveByteHealMembrane`); when WASM
 * fails to load or is disabled, they fall back to SOR. Pure, deterministic
 * (no RNG), no GPU.
 */
import { solveByteHealMembrane } from '@/tools/paint/healMembraneMultigrid';

export interface PoissonImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface PoissonOptions {
  /** Solver sweeps. Default: auto (~1.5 × the larger region dimension, capped). */
  iterations?: number;
  /** SOR relaxation factor in (1, 2). Higher converges faster but less stably. Default 1.9. */
  omega?: number;
}

/** Contract implemented by `src/lib/pixelOps/healWasm.ts`, registered lazily without static import. */
export interface PoissonWasmRuntime {
  healMembraneLinearWasm(
    source: ArrayLike<number>,
    destination: ArrayLike<number>,
    mask: Uint8Array,
    width: number,
    height: number,
    tables: Float32Array,
  ): Uint8ClampedArray | null;
}

export interface MirroredHarmonicWasmResult {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly ox: number;
  readonly oy: number;
}

/** Minimum masked pixels before routing `solveLaplaceFill` to the multigrid fast path. */
export const POISSON_FAST_PATH_MIN_HOLE_PIXELS = 4096;
/**
 * Minimum default SOR pixel-sweeps (`holeCount * defaultIterations`) before routing to multigrid.
 * Small holes and capped <=320 px patches stay on bit-identical SOR; large holes in full-size
 * rasters (120×120+ in 2000×2000, or 300×300+ in any raster) take O(n) multigrid.
 */
export const POISSON_FAST_PATH_MIN_WORK = 20_000_000;

/** Live solver path counts; tests read these to prove which solver executed. */
export const poissonSolverCalls = { wasm: 0, jsMultigrid: 0, sor: 0 };

let wasmRuntime = null as PoissonWasmRuntime | null;
let wasmLoadPromise = null as Promise<boolean> | null;
let wasmLoadFailed = false;
let identityTablesCache = null as Float32Array | null;

/**
 * 511-float identity table for `heal_membrane_linear_rgba` (256 byte-to-unit values + 255
 * round-to-nearest thresholds) so the WASM multigrid kernel solves directly in byte units.
 */
export function poissonByteIdentityTables(): Float32Array {
  if (identityTablesCache) return identityTablesCache;
  const tables = new Float32Array(511);
  for (let i = 0; i < 256; i += 1) tables[i] = i / 255;
  for (let k = 0; k < 255; k += 1) tables[256 + k] = (k + 0.5) / 255;
  return (identityTablesCache = tables);
}

/** Connects the lazy `healWasm` runtime without statically importing it into callers of `poisson.ts`. */
export function registerPoissonWasmRuntime(runtime: PoissonWasmRuntime | null): void {
  wasmRuntime = runtime;
  if (runtime === null) {
    wasmLoadPromise = null;
    wasmLoadFailed = false;
  } else {
    wasmLoadFailed = false;
  }
}

/** Preloads `src/lib/pixelOps/healWasm.ts` and compiles `heal.wasm` for `solveLaplaceFill`. */
export function preloadPoissonWasm(): Promise<boolean> {
  if (wasmRuntime) return Promise.resolve(true);
  if (wasmLoadFailed) return Promise.resolve(false);
  wasmLoadPromise ??= import('@/lib/pixelOps/healWasm')
    .then(async (mod) => {
      const ok = await mod.loadHealWasm();
      if (ok) {
        wasmRuntime = { healMembraneLinearWasm: mod.healMembraneLinearWasm };
        return true;
      }
      wasmLoadFailed = true;
      return false;
    })
    .catch(() => {
      wasmLoadFailed = true;
      return false;
    });
  return wasmLoadPromise;
}

/** Test hook: reset the registered WASM runtime, load latch, and solver call counters. */
export function resetPoissonWasmForTests(): void {
  wasmRuntime = null;
  wasmLoadPromise = null;
  wasmLoadFailed = false;
  poissonSolverCalls.wasm = 0;
  poissonSolverCalls.jsMultigrid = 0;
  poissonSolverCalls.sor = 0;
}

/**
 * Runs `heal_membrane_linear_rgba` in byte space over a cropped `(bw × bh)` bounding box.
 * Because `heal_membrane_linear_rgba` treats its outer 1-px border as fixed Dirichlet, any image
 * edge touched by the hole is half-sample mirror-reflected so the interior 4-neighbour stencil
 * reduces to the exact 2- or 3-neighbour Neumann stencil on the touched edge. Returns `null` if
 * opposite edges are both touched (reflection cannot close the axis) or WASM is unavailable.
 */
export function solveMirroredHarmonicWasm(
  dstBbox: Uint8ClampedArray,
  maskBbox: Uint8Array,
  bw: number,
  bh: number,
  mirrorLeft: boolean,
  mirrorTop: boolean,
  mirrorRight: boolean,
  mirrorBottom: boolean,
  runtime: PoissonWasmRuntime,
): MirroredHarmonicWasmResult | null {
  if ((mirrorLeft && mirrorRight) || (mirrorTop && mirrorBottom)) return null;
  const tables = poissonByteIdentityTables();
  if (!mirrorLeft && !mirrorTop && !mirrorRight && !mirrorBottom) {
    const src = new Uint8ClampedArray(bw * bh * 4);
    const healed = runtime.healMembraneLinearWasm(src, dstBbox, maskBbox, bw, bh, tables);
    return healed ? { data: healed, width: bw, ox: 0, oy: 0 } : null;
  }
  const mw = (mirrorLeft ? bw : 0) + bw + (mirrorRight ? bw : 0);
  const mh = (mirrorTop ? bh : 0) + bh + (mirrorBottom ? bh : 0);
  const ox = mirrorLeft ? bw : 0;
  const oy = mirrorTop ? bh : 0;
  const src = new Uint8ClampedArray(mw * mh * 4);
  const dst = new Uint8ClampedArray(mw * mh * 4);
  const mMask = new Uint8Array(mw * mh);
  for (let y = 0; y < mh; y += 1) {
    const sy = y < oy ? oy - 1 - y : y >= oy + bh ? 2 * (oy + bh) - 1 - y : y - oy;
    const sRow = sy * bw;
    const dRow = y * mw;
    for (let x = 0; x < mw; x += 1) {
      const sx = x < ox ? ox - 1 - x : x >= ox + bw ? 2 * (ox + bw) - 1 - x : x - ox;
      const sp = sRow + sx;
      const dp = dRow + x;
      mMask[dp] = maskBbox[sp]!;
      const so = sp * 4;
      const doff = dp * 4;
      dst[doff] = dstBbox[so]!;
      dst[doff + 1] = dstBbox[so + 1]!;
      dst[doff + 2] = dstBbox[so + 2]!;
      dst[doff + 3] = 255;
    }
  }
  const healed = runtime.healMembraneLinearWasm(src, dst, mMask, mw, mh, tables);
  return healed ? { data: healed, width: mw, ox, oy } : null;
}

/**
 * Gauss–Seidel + SOR solver on the 1-px-padded bounding box `[bx0..bx0+bw-1] × [by0..by0+bh-1]`.
 * Visiting hole pixels in raster order on the padded box preserves every neighbour index and
 * IEEE-754 operation order of the full-image SOR solve while avoiding full-raster float buffers.
 */
function solveSorBbox(
  data: Uint8ClampedArray,
  mask: Uint8Array,
  width: number,
  bx0: number,
  by0: number,
  bw: number,
  bh: number,
  holeCount: number,
  iterations: number,
  omega: number,
  outData: Uint8ClampedArray,
): void {
  const subMask = new Uint8Array(bw * bh);
  const holeIndices = new Int32Array(holeCount);
  const holeInterior = new Uint8Array(holeCount);
  let hIdx = 0;
  for (let ly = 0; ly < bh; ly += 1) {
    const gRow = (by0 + ly) * width + bx0;
    const lRow = ly * bw;
    for (let lx = 0; lx < bw; lx += 1) {
      if (!mask[gRow + lx]) continue;
      const lp = lRow + lx;
      subMask[lp] = 1;
      holeIndices[hIdx] = lp;
      if (lx > 0 && lx < bw - 1 && ly > 0 && ly < bh - 1) holeInterior[hIdx] = 1;
      hIdx += 1;
    }
  }

  const f = new Float64Array(bw * bh);
  for (let c = 0; c < 3; c += 1) {
    for (let ly = 0; ly < bh; ly += 1) {
      const gRow = (by0 + ly) * width + bx0;
      const lRow = ly * bw;
      for (let lx = 0; lx < bw; lx += 1) f[lRow + lx] = data[(gRow + lx) * 4 + c]!;
    }

    // Seed hole pixels with the mean boundary value for a faster start.
    let boundarySum = 0;
    let boundaryCount = 0;
    for (let k = 0; k < holeCount; k += 1) {
      const p = holeIndices[k]!;
      const x = p % bw;
      const y = (p / bw) | 0;
      if (x > 0 && !subMask[p - 1]) { boundarySum += f[p - 1]!; boundaryCount += 1; }
      if (x < bw - 1 && !subMask[p + 1]) { boundarySum += f[p + 1]!; boundaryCount += 1; }
      if (y > 0 && !subMask[p - bw]) { boundarySum += f[p - bw]!; boundaryCount += 1; }
      if (y < bh - 1 && !subMask[p + bw]) { boundarySum += f[p + bw]!; boundaryCount += 1; }
    }
    const seed = boundaryCount > 0 ? boundarySum / boundaryCount : f[holeIndices[0]!]!;
    for (let k = 0; k < holeCount; k += 1) f[holeIndices[k]!] = seed;

    // Gauss–Seidel with SOR. Boundary (known) pixels stay fixed; for hole pixels
    // on the image edge, missing neighbours are dropped (Neumann-like), so the
    // averaging count adapts. Interior pixels always average four neighbours
    // (`* 0.25` is IEEE-754 bit-exact with `/ 4`) without per-step modulo checks.
    for (let iter = 0; iter < iterations; iter += 1) {
      for (let k = 0; k < holeCount; k += 1) {
        const p = holeIndices[k]!;
        if (holeInterior[k] === 1) {
          const gaussSeidel = (f[p - 1]! + f[p + 1]! + f[p - bw]! + f[p + bw]!) * 0.25;
          f[p] = f[p]! + omega * (gaussSeidel - f[p]!);
          continue;
        }
        const x = p % bw;
        const y = (p / bw) | 0;
        let sum = 0;
        let n = 0;
        if (x > 0) { sum += f[p - 1]!; n += 1; }
        if (x < bw - 1) { sum += f[p + 1]!; n += 1; }
        if (y > 0) { sum += f[p - bw]!; n += 1; }
        if (y < bh - 1) { sum += f[p + bw]!; n += 1; }
        if (n > 0) {
          const gaussSeidel = sum / n;
          f[p] = f[p]! + omega * (gaussSeidel - f[p]!);
        }
      }
    }

    for (let k = 0; k < holeCount; k += 1) {
      const p = holeIndices[k]!;
      const lx = p % bw;
      const ly = (p / bw) | 0;
      const v = Math.round(f[p]!);
      outData[((by0 + ly) * width + bx0 + lx) * 4 + c] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
}

function solveJsMultigridBbox(
  data: Uint8ClampedArray,
  mask: Uint8Array,
  width: number,
  bx0: number,
  by0: number,
  bw: number,
  bh: number,
  outData: Uint8ClampedArray,
): void {
  const subMask = new Uint8Array(bw * bh);
  const surface = new Float64Array(bw * bh * 3);
  for (let ly = 0; ly < bh; ly += 1) {
    const gRow = (by0 + ly) * width + bx0;
    const lRow = ly * bw;
    for (let lx = 0; lx < bw; lx += 1) {
      const gp = gRow + lx;
      const lp = lRow + lx;
      subMask[lp] = mask[gp] ? 1 : 0;
      const go = gp * 4;
      const lo = lp * 3;
      surface[lo] = data[go]!;
      surface[lo + 1] = data[go + 1]!;
      surface[lo + 2] = data[go + 2]!;
    }
  }
  const sum = [0, 0, 0];
  let boundaryCount = 0;
  for (let ly = 0; ly < bh; ly += 1) {
    const lRow = ly * bw;
    for (let lx = 0; lx < bw; lx += 1) {
      const lp = lRow + lx;
      if (!subMask[lp]) continue;
      if (lx > 0 && !subMask[lp - 1]) { for (let c = 0; c < 3; c += 1) sum[c] = sum[c]! + surface[(lp - 1) * 3 + c]!; boundaryCount += 1; }
      if (lx < bw - 1 && !subMask[lp + 1]) { for (let c = 0; c < 3; c += 1) sum[c] = sum[c]! + surface[(lp + 1) * 3 + c]!; boundaryCount += 1; }
      if (ly > 0 && !subMask[lp - bw]) { for (let c = 0; c < 3; c += 1) sum[c] = sum[c]! + surface[(lp - bw) * 3 + c]!; boundaryCount += 1; }
      if (ly < bh - 1 && !subMask[lp + bw]) { for (let c = 0; c < 3; c += 1) sum[c] = sum[c]! + surface[(lp + bw) * 3 + c]!; boundaryCount += 1; }
    }
  }
  if (boundaryCount > 0) {
    const m0 = sum[0]! / boundaryCount;
    const m1 = sum[1]! / boundaryCount;
    const m2 = sum[2]! / boundaryCount;
    for (let lp = 0; lp < bw * bh; lp += 1) {
      if (!subMask[lp]) continue;
      const lo = lp * 3;
      surface[lo] = m0;
      surface[lo + 1] = m1;
      surface[lo + 2] = m2;
    }
  }
  solveByteHealMembrane(surface, subMask, bw, bh);
  for (let ly = 0; ly < bh; ly += 1) {
    const gRow = (by0 + ly) * width + bx0;
    const lRow = ly * bw;
    for (let lx = 0; lx < bw; lx += 1) {
      const lp = lRow + lx;
      if (!subMask[lp]) continue;
      const go = (gRow + lx) * 4;
      const lo = lp * 3;
      for (let c = 0; c < 3; c += 1) {
        const v = Math.round(surface[lo + c]!);
        outData[go + c] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
  }
}

/**
 * Fill the masked region of `image` by solving Laplace's equation with the
 * surrounding pixels as the boundary. `mask` is one byte per pixel; non-zero =
 * hole. Returns a new image; the input is not mutated.
 */
export function solveLaplaceFill(image: PoissonImage, mask: Uint8Array, options: PoissonOptions = {}): PoissonImage {
  const { width, height, data } = image;
  const out: PoissonImage = { width, height, data: new Uint8ClampedArray(data) };

  let hx0 = width;
  let hy0 = height;
  let hx1 = -1;
  let hy1 = -1;
  let holeCount = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (!mask[row + x]) continue;
      holeCount += 1;
      if (x < hx0) hx0 = x;
      if (x > hx1) hx1 = x;
      if (y < hy0) hy0 = y;
      if (y > hy1) hy1 = y;
    }
  }
  if (holeCount === 0) return out;

  const bx0 = Math.max(0, hx0 - 1);
  const by0 = Math.max(0, hy0 - 1);
  const bx1 = Math.min(width - 1, hx1 + 1);
  const by1 = Math.min(height - 1, hy1 + 1);
  const bw = bx1 - bx0 + 1;
  const bh = by1 - by0 + 1;

  const defaultIterations = Math.max(1, Math.floor(Math.min(1500, 1.5 * Math.max(width, height))));
  const hasExplicitSor = options.iterations !== undefined || options.omega !== undefined;
  const canFastPath =
    !hasExplicitSor
    && holeCount < width * height
    && holeCount >= POISSON_FAST_PATH_MIN_HOLE_PIXELS
    && holeCount * defaultIterations >= POISSON_FAST_PATH_MIN_WORK;

  if (canFastPath) {
    const touchesLeft = hx0 === 0;
    const touchesTop = hy0 === 0;
    const touchesRight = hx1 === width - 1;
    const touchesBottom = hy1 === height - 1;
    const canMirror = !(touchesLeft && touchesRight) && !(touchesTop && touchesBottom);

    if (wasmRuntime) {
      if (canMirror) {
        const dstBbox = new Uint8ClampedArray(bw * bh * 4);
        const maskBbox = new Uint8Array(bw * bh);
        for (let ly = 0; ly < bh; ly += 1) {
          const gRow = (by0 + ly) * width + bx0;
          dstBbox.set(data.subarray(gRow * 4, (gRow + bw) * 4), ly * bw * 4);
          for (let lx = 0; lx < bw; lx += 1) maskBbox[ly * bw + lx] = mask[gRow + lx] ? 1 : 0;
        }
        const solved = solveMirroredHarmonicWasm(
          dstBbox,
          maskBbox,
          bw,
          bh,
          touchesLeft,
          touchesTop,
          touchesRight,
          touchesBottom,
          wasmRuntime,
        );
        if (solved) {
          for (let ly = 0; ly < bh; ly += 1) {
            const gRow = (by0 + ly) * width + bx0;
            const hRow = (solved.oy + ly) * solved.width + solved.ox;
            for (let lx = 0; lx < bw; lx += 1) {
              const gp = gRow + lx;
              if (!mask[gp]) continue;
              // Copy RGB only so destination alpha (including partial transparency) is never overwritten.
              const ho = (hRow + lx) * 4;
              const go = gp * 4;
              out.data[go] = solved.data[ho]!;
              out.data[go + 1] = solved.data[ho + 1]!;
              out.data[go + 2] = solved.data[ho + 2]!;
            }
          }
          poissonSolverCalls.wasm += 1;
          return out;
        }
        // WASM disabled, unavailable, or exceeded cap: fall through to SOR reference.
      } else {
        solveJsMultigridBbox(data, mask, width, bx0, by0, bw, bh, out.data);
        poissonSolverCalls.jsMultigrid += 1;
        return out;
      }
    } else if (!wasmLoadFailed) {
      solveJsMultigridBbox(data, mask, width, bx0, by0, bw, bh, out.data);
      poissonSolverCalls.jsMultigrid += 1;
      return out;
    }
  }

  const omega = Math.min(1.99, Math.max(1, options.omega ?? 1.9));
  const iterations = Math.max(1, Math.floor(options.iterations ?? defaultIterations));
  solveSorBbox(data, mask, width, bx0, by0, bw, bh, holeCount, iterations, omega, out.data);
  poissonSolverCalls.sor += 1;
  return out;
}
