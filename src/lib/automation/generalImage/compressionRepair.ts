import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { Size } from '@/lib/marketplace/types';
import type { PixelRect, Raster, RgbCrop } from './layerProgramTypes';

/**
 * Phase-locked JPEG artefact measurement and $0 repair. Nothing here invents detail: every pass only
 * redistributes values that are already in the photo, and only where its own artefact was measured.
 */
export interface CompressionArtefactReport {
  /** True when an 8×8 grid or 4:2:0 chroma bleed was measured; repair is the identity otherwise. */
  readonly detected: boolean;
  /** Pixel coordinates congruent to the first pixel of a block, modulo eight; null unless both axes agree. */
  readonly gridPhase: Readonly<{ x: number | null; y: number | null }>;
  /** Mean over both axes of the peak-phase low-activity luma step over the other phases (1 = no grid). */
  readonly blockiness: number;
  /** Laplacian energy 2–4 px beside strong luma edges over the same energy on flat ground (1 = none). */
  readonly ringing: number;
  /** Share of chroma gradient energy lying 1–3 px off sharp luma edges rather than on them (0 = crisp). */
  readonly chromaBleed: number;
}

/** Steps at or above this are treated as real structure, never as a block seam. */
const STRUCTURE_STEP = 24;
const MIN_PHASE_SAMPLES = 64;
const MIN_PHASE_RATIO = 1.25;
const MIN_PHASE_EXCESS = 0.4;
const STRONG_EDGE = 32;
const LUMA_EDGE = 24;
const CHROMA_STEP = 2;
const BLEED_BAND = 3;
const RING_BAND = 4;
const MIN_RINGING = 1.5;
const MIN_BLEED = 0.4;
const MIN_BLEED_SAMPLES = 32;

export interface Planes {
  readonly width: number;
  readonly height: number;
  readonly y: Float32Array;
  readonly cb: Float32Array;
  readonly cr: Float32Array;
  readonly opaque: Uint8Array;
}

/** JPEG (JFIF, BT.601 full-range) Y'CbCr, the space the encoder quantized in. */
export function toPlanes(image: Raster): Planes {
  const { width, height, data } = image;
  const n = width * height;
  const y = new Float32Array(n), cb = new Float32Array(n), cr = new Float32Array(n), opaque = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const r = data[i * 4]!, g = data[i * 4 + 1]!, b = data[i * 4 + 2]!;
    y[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    cb[i] = -0.168736 * r - 0.331264 * g + 0.5 * b;
    cr[i] = 0.5 * r - 0.418688 * g - 0.081312 * b;
    opaque[i] = data[i * 4 + 3] === 255 ? 1 : 0;
  }
  return { width, height, y, cb, cr, opaque };
}

export interface AxisPhase {
  readonly phase: number | null;
  readonly ratio: number;
  readonly excess: number;
}

/**
 * Low-activity luma steps by position modulo eight along one axis. `along` = 1 measures vertical seams
 * (steps between columns), `along` = width measures horizontal seams.
 */
function measureAxis(planes: Planes, horizontal: boolean): AxisPhase {
  const { width, height, y, opaque } = planes;
  const sums = new Float64Array(8), counts = new Uint32Array(8);
  const step = horizontal ? 1 : width;
  const length = horizontal ? width : height;
  const lines = horizontal ? height : width;
  const lineStep = horizontal ? width : 1;
  for (let line = 0; line < lines; line += 1) {
    const base = line * lineStep;
    for (let t = 2; t < length - 1; t += 1) {
      const i = base + t * step;
      if (!opaque[i - 2 * step] || !opaque[i - step] || !opaque[i] || !opaque[i + step]) continue;
      const d0 = Math.abs(y[i]! - y[i - step]!);
      const dl = Math.abs(y[i - step]! - y[i - 2 * step]!);
      const dr = Math.abs(y[i + step]! - y[i]!);
      if (d0 >= STRUCTURE_STEP || dl >= STRUCTURE_STEP || dr >= STRUCTURE_STEP) continue;
      sums[t & 7]! += d0;
      counts[t & 7]! += 1;
    }
  }
  return axisPhase(sums, counts);
}

function axisPhase(sums: Float64Array, counts: Uint32Array): AxisPhase {
  const means = Array.from(sums, (sum, phase) => sum / Math.max(1, counts[phase]!));
  const peak = means.indexOf(Math.max(...means));
  let others = 0;
  for (let phase = 0; phase < 8; phase += 1) if (phase !== peak) others += means[phase]!;
  others /= 7;
  // The +0.5 floor keeps a near-flat photo's rounding jitter from reading as a large ratio.
  const ratio = (means[peak]! + 0.5) / (others + 0.5);
  const excess = means[peak]! - others;
  const enough = counts.every(count => count >= MIN_PHASE_SAMPLES);
  return { phase: enough && ratio >= MIN_PHASE_RATIO && excess >= MIN_PHASE_EXCESS ? peak : null, ratio, excess };
}

/** Calls of `measureAxes`, and how many of them took the per-axis fallback; read by its test. */
export const measureAxesCalls = { count: 0, fallback: 0 };

/**
 * Both axes of `measureAxis` in one row-major pass (the vertical axis no longer walks columns with a stride of
 * `width`). The horizontal sums keep their order. The vertical sums are added row by row instead of column by
 * column, which leaves them bit-identical: toPlanes' luma is a float32 that is 0 or at least 0.114, so every step is
 * a multiple of 2^-27 below `STRUCTURE_STEP`, and float64 adds such values exactly while the total stays under 2^26.
 * Frames large enough to break that bound measure each axis with `measureAxis` instead. Only for toPlanes' planes.
 */
export function measureAxes(planes: Planes): readonly [AxisPhase, AxisPhase] {
  const { width, height, y, opaque } = planes;
  measureAxesCalls.count += 1;
  if (STRUCTURE_STEP * width * Math.ceil(height / 8) >= 2 ** 26) {
    measureAxesCalls.fallback += 1;
    return [measureAxis(planes, true), measureAxis(planes, false)];
  }
  const hSums = new Float64Array(8), hCounts = new Uint32Array(8);
  const vSums = new Float64Array(8), vCounts = new Uint32Array(8);
  for (let yy = 0; yy < height; yy += 1) {
    const row = yy * width;
    for (let x = 2; x < width - 1; x += 1) {
      const i = row + x;
      if (!opaque[i - 2] || !opaque[i - 1] || !opaque[i] || !opaque[i + 1]) continue;
      const d0 = Math.abs(y[i]! - y[i - 1]!);
      if (d0 >= STRUCTURE_STEP) continue;
      const dl = Math.abs(y[i - 1]! - y[i - 2]!);
      if (dl >= STRUCTURE_STEP) continue;
      const dr = Math.abs(y[i + 1]! - y[i]!);
      if (dr >= STRUCTURE_STEP) continue;
      hSums[x & 7]! += d0;
      hCounts[x & 7]! += 1;
    }
    if (yy < 2 || yy >= height - 1) continue;
    const above2 = row - 2 * width, above = row - width, below = row + width;
    let sum = 0, count = 0;
    for (let x = 0; x < width; x += 1) {
      if (!opaque[above2 + x] || !opaque[above + x] || !opaque[row + x] || !opaque[below + x]) continue;
      const v = y[row + x]!, va = y[above + x]!;
      const d0 = Math.abs(v - va);
      if (d0 >= STRUCTURE_STEP) continue;
      if (Math.abs(va - y[above2 + x]!) >= STRUCTURE_STEP) continue;
      if (Math.abs(y[below + x]! - v) >= STRUCTURE_STEP) continue;
      sum += d0;
      count += 1;
    }
    vSums[yy & 7]! += sum;
    vCounts[yy & 7]! += count;
  }
  return [axisPhase(hSums, hCounts), axisPhase(vSums, vCounts)];
}

/** Full-frame propagation passes (two per plane) run by `edgeDistance` and `lumaEdgeDistances`; read by their tests. */
export const edgeDistancePasses = { count: 0 };
/** Calls of `edgeDistance` (the per-plane helper the repair passes use); read by its test. */
export const edgeDistanceCalls = { count: 0 };

/**
 * Chessboard distance (capped) to the nearest pixel whose own step reaches `threshold`. Only opaque pixels can seed,
 * but distance spreads through every pixel. Two raster passes (forward, then backward) give the exact chessboard
 * transform; starting every pixel at `cap + 1` and only lowering it clamps the result there.
 */
export function edgeDistance(planes: Planes, plane: Float32Array, threshold: number, cap: number): Uint8Array {
  const { width, height, opaque } = planes;
  edgeDistanceCalls.count += 1;
  const n = width * height;
  const dist = new Uint8Array(n).fill(cap + 1);
  for (let yy = 0; yy < height; yy += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = yy * width + x;
      if (!opaque[i]) continue;
      const v = plane[i]!;
      const step = Math.max(
        x > 0 && opaque[i - 1] ? Math.abs(v - plane[i - 1]!) : 0,
        x + 1 < width && opaque[i + 1] ? Math.abs(plane[i + 1]! - v) : 0,
        yy > 0 && opaque[i - width] ? Math.abs(v - plane[i - width]!) : 0,
        yy + 1 < height && opaque[i + width] ? Math.abs(plane[i + width]! - v) : 0,
      );
      if (step >= threshold) dist[i] = 0;
    }
  }
  propagateDistance(dist, width, height);
  return dist;
}

/** Calls of `propagateDistance` (each runs two passes); read by its test. */
export const propagateDistanceCalls = { count: 0 };

/**
 * The forward then backward chessboard raster passes of `edgeDistance`, in place over a seeded plane (0 at seeds,
 * cap + 1 elsewhere). Counts both passes in `edgeDistancePasses`. The first row and the first and last columns of each
 * pass are peeled out so the interior loop has no bounds tests; the three neighbours of the row already swept slide
 * through locals, and a pixel is written only when it lowers. A seed is never lowered (every candidate is at least 1),
 * so the result equals the plain per-pixel `Math.min` sweep byte for byte.
 */
export function propagateDistance(dist: Uint8Array, width: number, height: number): void {
  propagateDistanceCalls.count += 1;
  edgeDistancePasses.count += 1;
  const last = width - 1;
  // Forward: left, up-left, up, up-right.
  let left = dist[0]!;
  for (let x = 1; x < width; x += 1) {
    const cur = dist[x]!, c = left + 1;
    if (c < cur) { dist[x] = c; left = c; } else left = cur;
  }
  for (let yy = 1; yy < height; yy += 1) {
    const row = yy * width, up = row - width;
    let u = dist[up]!, ur = width > 1 ? dist[up + 1]! : 255;
    let m = u < ur ? u : ur;
    let cur = dist[row]!;
    if (m + 1 < cur) { cur = m + 1; dist[row] = cur; }
    left = cur;
    let ul = u;
    u = ur;
    for (let x = 1; x < last; x += 1) {
      ur = dist[up + x + 1]!;
      m = left < ul ? left : ul;
      if (u < m) m = u;
      if (ur < m) m = ur;
      cur = dist[row + x]!;
      if (m + 1 < cur) { cur = m + 1; dist[row + x] = cur; }
      left = cur;
      ul = u;
      u = ur;
    }
    if (last >= 1) {
      m = left < ul ? left : ul;
      if (u < m) m = u;
      cur = dist[row + last]!;
      if (m + 1 < cur) dist[row + last] = m + 1;
    }
  }
  edgeDistancePasses.count += 1;
  // Backward: right, down-right, down, down-left.
  const bottom = (height - 1) * width;
  let right = dist[bottom + last]!;
  for (let x = last - 1; x >= 0; x -= 1) {
    const cur = dist[bottom + x]!, c = right + 1;
    if (c < cur) { dist[bottom + x] = c; right = c; } else right = cur;
  }
  for (let yy = height - 2; yy >= 0; yy -= 1) {
    const row = yy * width, down = row + width;
    let d = dist[down + last]!, dl = width > 1 ? dist[down + last - 1]! : 255;
    let m = d < dl ? d : dl;
    let cur = dist[row + last]!;
    if (m + 1 < cur) { cur = m + 1; dist[row + last] = cur; }
    right = cur;
    let dr = d;
    d = dl;
    for (let x = last - 1; x > 0; x -= 1) {
      dl = dist[down + x - 1]!;
      m = right < dr ? right : dr;
      if (d < m) m = d;
      if (dl < m) m = dl;
      cur = dist[row + x]!;
      if (m + 1 < cur) { cur = m + 1; dist[row + x] = cur; }
      right = cur;
      dr = d;
      d = dl;
    }
    if (last >= 1) {
      m = right < dr ? right : dr;
      if (d < m) m = d;
      cur = dist[row]!;
      if (m + 1 < cur) dist[row] = m + 1;
    }
  }
}

/** Calls of `propagateDistancePair` (each propagates two planes, so it adds 2 to `propagateDistanceCalls`); read by its test. */
export const propagateDistancePairCalls = { count: 0 };

/**
 * `propagateDistance` over two planes of the same size in one forward and one backward sweep: each plane keeps its own
 * sliding locals and gets exactly `propagateDistance`'s per-pixel minimum, so both planes equal two separate calls byte
 * for byte. Counts as two `propagateDistance` calls and four passes, as the two separate calls did.
 */
export function propagateDistancePair(a: Uint8Array, b: Uint8Array, width: number, height: number): void {
  propagateDistancePairCalls.count += 1;
  propagateDistanceCalls.count += 2;
  edgeDistancePasses.count += 2;
  const last = width - 1;
  // Forward: left, up-left, up, up-right.
  let leftA = a[0]!, leftB = b[0]!;
  for (let x = 1; x < width; x += 1) {
    const curA = a[x]!, cA = leftA + 1;
    if (cA < curA) { a[x] = cA; leftA = cA; } else leftA = curA;
    const curB = b[x]!, cB = leftB + 1;
    if (cB < curB) { b[x] = cB; leftB = cB; } else leftB = curB;
  }
  for (let yy = 1; yy < height; yy += 1) {
    const row = yy * width, up = row - width;
    let uA = a[up]!, urA = width > 1 ? a[up + 1]! : 255;
    let uB = b[up]!, urB = width > 1 ? b[up + 1]! : 255;
    let mA = uA < urA ? uA : urA, mB = uB < urB ? uB : urB;
    let curA = a[row]!, curB = b[row]!;
    if (mA + 1 < curA) { curA = mA + 1; a[row] = curA; }
    if (mB + 1 < curB) { curB = mB + 1; b[row] = curB; }
    leftA = curA; leftB = curB;
    let ulA = uA, ulB = uB;
    uA = urA; uB = urB;
    for (let x = 1; x < last; x += 1) {
      const i = row + x, k = up + x + 1;
      urA = a[k]!;
      mA = leftA < ulA ? leftA : ulA;
      if (uA < mA) mA = uA;
      if (urA < mA) mA = urA;
      curA = a[i]!;
      if (mA + 1 < curA) { curA = mA + 1; a[i] = curA; }
      leftA = curA; ulA = uA; uA = urA;
      urB = b[k]!;
      mB = leftB < ulB ? leftB : ulB;
      if (uB < mB) mB = uB;
      if (urB < mB) mB = urB;
      curB = b[i]!;
      if (mB + 1 < curB) { curB = mB + 1; b[i] = curB; }
      leftB = curB; ulB = uB; uB = urB;
    }
    if (last >= 1) {
      mA = leftA < ulA ? leftA : ulA;
      if (uA < mA) mA = uA;
      curA = a[row + last]!;
      if (mA + 1 < curA) a[row + last] = mA + 1;
      mB = leftB < ulB ? leftB : ulB;
      if (uB < mB) mB = uB;
      curB = b[row + last]!;
      if (mB + 1 < curB) b[row + last] = mB + 1;
    }
  }
  edgeDistancePasses.count += 2;
  // Backward: right, down-right, down, down-left.
  const bottom = (height - 1) * width;
  let rightA = a[bottom + last]!, rightB = b[bottom + last]!;
  for (let x = last - 1; x >= 0; x -= 1) {
    const curA = a[bottom + x]!, cA = rightA + 1;
    if (cA < curA) { a[bottom + x] = cA; rightA = cA; } else rightA = curA;
    const curB = b[bottom + x]!, cB = rightB + 1;
    if (cB < curB) { b[bottom + x] = cB; rightB = cB; } else rightB = curB;
  }
  for (let yy = height - 2; yy >= 0; yy -= 1) {
    const row = yy * width, down = row + width;
    let dA = a[down + last]!, dlA = width > 1 ? a[down + last - 1]! : 255;
    let dB = b[down + last]!, dlB = width > 1 ? b[down + last - 1]! : 255;
    let mA = dA < dlA ? dA : dlA, mB = dB < dlB ? dB : dlB;
    let curA = a[row + last]!, curB = b[row + last]!;
    if (mA + 1 < curA) { curA = mA + 1; a[row + last] = curA; }
    if (mB + 1 < curB) { curB = mB + 1; b[row + last] = curB; }
    rightA = curA; rightB = curB;
    let drA = dA, drB = dB;
    dA = dlA; dB = dlB;
    for (let x = last - 1; x > 0; x -= 1) {
      const i = row + x, k = down + x - 1;
      dlA = a[k]!;
      mA = rightA < drA ? rightA : drA;
      if (dA < mA) mA = dA;
      if (dlA < mA) mA = dlA;
      curA = a[i]!;
      if (mA + 1 < curA) { curA = mA + 1; a[i] = curA; }
      rightA = curA; drA = dA; dA = dlA;
      dlB = b[k]!;
      mB = rightB < drB ? rightB : drB;
      if (dB < mB) mB = dB;
      if (dlB < mB) mB = dlB;
      curB = b[i]!;
      if (mB + 1 < curB) { curB = mB + 1; b[i] = curB; }
      rightB = curB; drB = dB; dB = dlB;
    }
    if (last >= 1) {
      mA = rightA < drA ? rightA : drA;
      if (dA < mA) mA = dA;
      curA = a[row]!;
      if (mA + 1 < curA) a[row] = mA + 1;
      mB = rightB < drB ? rightB : drB;
      if (dB < mB) mB = dB;
      curB = b[row]!;
      if (mB + 1 < curB) b[row] = mB + 1;
    }
  }
}

/** Calls of `lumaEdgeDistances`; read by its test. */
export const lumaEdgeDistancesCalls = { count: 0 };

/**
 * `measure()`'s two luma distance planes: equal byte for byte to
 * `edgeDistance(planes, planes.y, STRONG_EDGE, RING_BAND + 2)` and `edgeDistance(planes, planes.y, LUMA_EDGE, BLEED_BAND)`.
 * A pixel seeds when it is opaque and one of its opaque-pair steps reaches the threshold, so each step between two
 * opaque neighbours (right, then down) is computed once and, when it reaches a threshold, seeds both of its pixels.
 * The step is main's `Math.abs(b - a)` on the same float32 values; only comparisons with the thresholds follow, so no
 * float is reordered. `LUMA_EDGE <= STRONG_EDGE`, so a strong seed is always a luma seed. Both planes are then propagated
 * together by `propagateDistancePair`.
 */
export function lumaEdgeDistances(planes: Planes): { readonly strong: Uint8Array; readonly luma: Uint8Array } {
  const { width, height, y, opaque } = planes;
  lumaEdgeDistancesCalls.count += 1;
  const n = width * height;
  const strong = new Uint8Array(n).fill(RING_BAND + 3), luma = new Uint8Array(n).fill(BLEED_BAND + 1);
  const last = width - 1;
  for (let yy = 0; yy < height; yy += 1) {
    const row = yy * width, below = yy + 1 < height;
    for (let i = row, end = row + width; i < end; i += 1) {
      if (!opaque[i]) continue;
      const v = y[i]!;
      if (i - row < last && opaque[i + 1]) {
        const d = Math.abs(y[i + 1]! - v);
        if (d >= LUMA_EDGE) {
          luma[i] = 0; luma[i + 1] = 0;
          if (d >= STRONG_EDGE) { strong[i] = 0; strong[i + 1] = 0; }
        }
      }
      if (below && opaque[i + width]) {
        const d = Math.abs(y[i + width]! - v);
        if (d >= LUMA_EDGE) {
          luma[i] = 0; luma[i + width] = 0;
          if (d >= STRONG_EDGE) { strong[i] = 0; strong[i + width] = 0; }
        }
      }
    }
  }
  propagateDistancePair(strong, luma, width, height);
  return { strong, luma };
}

/** Calls of `measureRinging`; read by its test. */
export const measureRingingCalls = { count: 0 };

/**
 * Laplacian energy in the ringing halo (distance 2..RING_BAND from a strong edge) over the same energy farther out.
 * Row offsets are hoisted; the pixel set, the Laplacian's term order and the row-major summation order are main's.
 */
export function measureRinging(planes: Planes, strong: Uint8Array): number {
  const { width, height, y, opaque } = planes;
  measureRingingCalls.count += 1;
  let halo = 0, haloCount = 0, flat = 0, flatCount = 0;
  for (let yy = 1; yy < height - 1; yy += 1) {
    const row = yy * width;
    for (let i = row + 1, end = row + width - 1; i < end; i += 1) {
      const d = strong[i]!;
      if (d < 2 || !opaque[i]) continue;
      if (!opaque[i - 1] || !opaque[i + 1] || !opaque[i - width] || !opaque[i + width]) continue;
      const lap = Math.abs(4 * y[i]! - y[i - 1]! - y[i + 1]! - y[i - width]! - y[i + width]!);
      if (d <= RING_BAND) { halo += lap; haloCount += 1; } else { flat += lap; flatCount += 1; }
    }
  }
  if (haloCount < 32 || flatCount < 32) return 1;
  return (halo / haloCount + 1) / (flat / flatCount + 1);
}

/** Calls of `measureBleed`; read by its test. */
export const measureBleedCalls = { count: 0 };

/** Chroma gradient (largest Cb or Cr step to an opaque 4-neighbour) on and just off sharp luma edges. */
export function measureBleed(planes: Planes, lumaEdges: Uint8Array): { score: number; samples: number } {
  const { width, height, cb, cr, opaque } = planes;
  measureBleedCalls.count += 1;
  let on = 0, off = 0, samples = 0;
  for (let yy = 0; yy < height; yy += 1) {
    const row = yy * width;
    const up = yy > 0, down = yy + 1 < height;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      const edge = lumaEdges[i]!;
      if (!opaque[i] || edge > BLEED_BAND) continue;
      const b = cb[i]!, r = cr[i]!;
      let g = 0;
      if (x > 0 && opaque[i - 1]) g = Math.max(g, Math.abs(b - cb[i - 1]!), Math.abs(r - cr[i - 1]!));
      if (x + 1 < width && opaque[i + 1]) g = Math.max(g, Math.abs(b - cb[i + 1]!), Math.abs(r - cr[i + 1]!));
      if (up && opaque[i - width]) g = Math.max(g, Math.abs(b - cb[i - width]!), Math.abs(r - cr[i - width]!));
      if (down && opaque[i + width]) g = Math.max(g, Math.abs(b - cb[i + width]!), Math.abs(r - cr[i + width]!));
      if (g < CHROMA_STEP) continue;
      samples += 1;
      if (edge === 0) on += g; else off += g;
    }
  }
  return { score: on + off > 0 ? off / (on + off) : 0, samples };
}

interface Measured {
  readonly report: CompressionArtefactReport;
  readonly planes: Planes;
  readonly axes: readonly [AxisPhase, AxisPhase];
  readonly bleedRepair: boolean;
  readonly ringRepair: boolean;
}

function measure(image: Raster): Measured {
  const planes = toPlanes(image);
  const axes = measureAxes(planes);
  const grid = axes[0].phase !== null && axes[1].phase !== null;
  const { strong, luma } = lumaEdgeDistances(planes);
  const ringing = measureRinging(planes, strong);
  const bleed = measureBleed(planes, luma);
  const bleedRepair = bleed.samples >= MIN_BLEED_SAMPLES && bleed.score >= MIN_BLEED;
  const report: CompressionArtefactReport = Object.freeze({
    detected: grid || bleedRepair,
    gridPhase: Object.freeze(grid ? { x: axes[0].phase, y: axes[1].phase } : { x: null, y: null }),
    blockiness: (axes[0].ratio + axes[1].ratio) / 2,
    ringing,
    chromaBleed: bleed.score,
  });
  return { report, planes, axes, bleedRepair, ringRepair: grid && ringing >= MIN_RINGING };
}

export function measureCompressionArtefacts(image: Raster): CompressionArtefactReport {
  return measure(image).report;
}

/** The native window the plan scene measures when the working preview is smaller than the photo. */
const SCENE_WINDOW = 1024;

/**
 * Whether the plan scene reports JPEG artefacts: the same `detected` gate under which repair-compression is not the
 * identity. The working raster is measured when it is the native photo; otherwise one native window of at most
 * 1024×1024 at the photo's centre is read once, because a downscaled preview has lost the 8×8 grid. False, with no read,
 * without a reader or on an aborted signal, and false when the read returns nothing usable.
 */
export async function measureSceneCompressionArtefacts(
  working: Raster, native: Size,
  readNativeRoi: ((roi: PixelRect, signal: AbortSignal) => Promise<Uint8Array | null>) | undefined,
  signal: AbortSignal,
): Promise<boolean> {
  if (signal.aborted) return false;
  if (working.width === native.width && working.height === native.height) return measure(working).report.detected;
  if (!readNativeRoi) return false;
  const width = Math.min(SCENE_WINDOW, native.width), height = Math.min(SCENE_WINDOW, native.height);
  const roi: PixelRect = { x: (native.width - width) >> 1, y: (native.height - height) >> 1, width, height };
  const pixels = await readNativeRoi(roi, signal);
  if (signal.aborted || !pixels || pixels.length !== width * height * 4) return false;
  return measure({ width, height, data: pixels }).report.detected;
}

/**
 * Spreads a measured seam step evenly over the eight pixels around a grid line, only where both blocks are
 * flat next to it and the step is below real structure. Seams eight apart never share a pixel, so it runs in place.
 */
function deblockAxis(planes: Planes, phase: number, excess: number, horizontal: boolean): void {
  const { width, height, opaque } = planes;
  const step = horizontal ? 1 : width;
  const length = horizontal ? width : height;
  const lines = horizontal ? height : width;
  const lineStep = horizontal ? width : 1;
  // The seam threshold follows the measured quantization step; flatness allows half of it inside a block.
  const maxStep = Math.min(STRUCTURE_STEP, Math.max(6, 8 * excess));
  const flat = Math.max(1.5, maxStep / 4);
  const values = new Float32Array(8);
  for (let line = 0; line < lines; line += 1) {
    const base = line * lineStep;
    for (let t = phase === 0 ? 8 : phase; t + 4 <= length; t += 8) {
      if (t < 4) continue;
      const first = base + (t - 4) * step;
      let usable = true;
      for (let k = 0; k < 8 && usable; k += 1) usable = opaque[first + k * step] === 1;
      if (!usable) continue;
      for (const plane of [planes.y, planes.cb, planes.cr]) {
        for (let k = 0; k < 8; k += 1) values[k] = plane[first + k * step]!;
        const d = values[4]! - values[3]!;
        if (Math.abs(d) >= maxStep || Math.abs(d) < 0.75) continue;
        let inner = 0;
        for (let k = 0; k < 7; k += 1) if (k !== 3) inner = Math.max(inner, Math.abs(values[k + 1]! - values[k]!));
        if (inner > flat || inner >= Math.abs(d)) continue;
        for (let k = 0; k < 8; k += 1) plane[first + k * step] = values[k]! + d * (k < 4 ? (k + 0.5) / 8 : -(7.5 - k) / 8);
      }
    }
  }
}

/** Range-limited smoothing in the halo beside strong edges; the edge itself and its far side are excluded. */
function dering(planes: Planes, ringing: number): void {
  const { width, height, y, cb, cr, opaque } = planes;
  const strong = edgeDistance(planes, y, STRONG_EDGE, RING_BAND);
  const sigma = Math.min(12, Math.max(3, 2.5 * ringing));
  const inv = -1 / (2 * sigma * sigma);
  const updates: number[] = [];
  const values: number[] = [];
  for (let yy = 2; yy < height - 2; yy += 1) {
    for (let x = 2; x < width - 2; x += 1) {
      const i = yy * width + x;
      const d = strong[i]!;
      if (!opaque[i] || d === 0 || d > RING_BAND) continue;
      let wsum = 0, ys = 0, bs = 0, rs = 0;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const j = i + dy * width + dx;
          if (!opaque[j] || strong[j] === 0) continue;
          const diff = y[j]! - y[i]!;
          const w = Math.exp(diff * diff * inv);
          wsum += w; ys += w * y[j]!; bs += w * cb[j]!; rs += w * cr[j]!;
        }
      }
      if (wsum <= 0) continue;
      updates.push(i);
      values.push(ys / wsum, bs / wsum, rs / wsum);
    }
  }
  for (let k = 0; k < updates.length; k += 1) {
    const i = updates[k]!;
    y[i] = values[k * 3]!; cb[i] = values[k * 3 + 1]!; cr[i] = values[k * 3 + 2]!;
  }
}

/**
 * Luma-guided chroma snap: chroma near a sharp luma edge is replaced by the chroma of nearby pixels on the same
 * luma side that sit outside the bleed band. Luma is untouched, so edge position and sharpness are unchanged.
 */
function debleed(planes: Planes): void {
  const { width, height, y, cb, cr, opaque } = planes;
  const edges = edgeDistance(planes, y, LUMA_EDGE, BLEED_BAND);
  const radius = BLEED_BAND + 2;
  const inv = -1 / (2 * 6 * 6);
  const updates: number[] = [];
  const values: number[] = [];
  for (let yy = 0; yy < height; yy += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = yy * width + x;
      if (!opaque[i] || edges[i]! > BLEED_BAND) continue;
      let farWeight = 0, wsum = 0, bs = 0, rs = 0;
      for (let dy = -radius; dy <= radius; dy += 1) {
        const sy = yy + dy;
        if (sy < 0 || sy >= height) continue;
        for (let dx = -radius; dx <= radius; dx += 1) {
          const sx = x + dx;
          if (sx < 0 || sx >= width) continue;
          const j = sy * width + sx;
          if (!opaque[j]) continue;
          const diff = y[j]! - y[i]!;
          const range = Math.exp(diff * diff * inv);
          const far = edges[j]! > BLEED_BAND;
          const w = range * (far ? 1 : 0.02);
          if (far) farWeight += range;
          wsum += w; bs += w * cb[j]!; rs += w * cr[j]!;
        }
      }
      // A pixel with no same-luma ground outside the band (a thin line, an edge pixel) keeps its own chroma.
      if (farWeight < 1) continue;
      updates.push(i);
      values.push(bs / wsum, rs / wsum);
    }
  }
  for (let k = 0; k < updates.length; k += 1) {
    const i = updates[k]!;
    cb[i] = values[k * 2]!; cr[i] = values[k * 2 + 1]!;
  }
}

const clampByte = (v: number) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

/**
 * Returns the input raster itself when nothing is measured. Otherwise only opaque pixels whose Y'CbCr changed
 * are rewritten; every other byte is copied unchanged.
 */
export function repairCompressionArtefacts(image: Raster): Raster {
  const measured = measure(image);
  if (!measured.report.detected) return image;
  const { planes, axes, report } = measured;
  const original = toPlanes(image);
  if (report.gridPhase.x !== null && report.gridPhase.y !== null) {
    deblockAxis(planes, report.gridPhase.x, axes[0].excess, true);
    deblockAxis(planes, report.gridPhase.y, axes[1].excess, false);
  }
  if (measured.ringRepair) dering(planes, report.ringing);
  if (measured.bleedRepair) debleed(planes);
  const data = new Uint8Array(image.data);
  const n = image.width * image.height;
  for (let i = 0; i < n; i += 1) {
    if (!planes.opaque[i]) continue;
    const yv = planes.y[i]!, cbv = planes.cb[i]!, crv = planes.cr[i]!;
    if (Math.abs(yv - original.y[i]!) < 1e-3 && Math.abs(cbv - original.cb[i]!) < 1e-3
      && Math.abs(crv - original.cr[i]!) < 1e-3) continue;
    data[i * 4] = clampByte(yv + 1.402 * crv);
    data[i * 4 + 1] = clampByte(yv - 0.344136 * cbv - 0.714136 * crv);
    data[i * 4 + 2] = clampByte(yv + 1.772 * cbv);
  }
  return { width: image.width, height: image.height, data };
}

/** Larger rasters are repaired in tiles so a 12 MP photo never holds whole-photo float planes twice. */
const REPAIR_TILE = 2048;
const REPAIR_TILE_LIMIT = REPAIR_TILE * REPAIR_TILE;
/** Context read around a native region or tile: two blocks, covering the deblock span and the dering band. */
const REPAIR_CONTEXT_PX = 16;

function sliceRaster(image: Raster, x0: number, y0: number, width: number, height: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const from = ((y0 + y) * image.width + x0) * 4;
    data.set(image.data.subarray(from, from + width * 4), y * width * 4);
  }
  return { width, height, data };
}

/**
 * The same repair for photos of any size. Up to 2048×2048 it is `repairCompressionArtefacts` itself; above that each
 * 2048 px tile is measured and repaired with a 16 px read collar and only its own interior is written. Returns the
 * input itself when no tile measured an artefact.
 */
export function repairCompressionArtefactsTiled(image: Raster): Raster {
  if (image.width * image.height <= REPAIR_TILE_LIMIT) return repairCompressionArtefacts(image);
  let data: Uint8Array | null = null;
  for (let ty = 0; ty < image.height; ty += REPAIR_TILE) {
    for (let tx = 0; tx < image.width; tx += REPAIR_TILE) {
      const x0 = Math.max(0, tx - REPAIR_CONTEXT_PX), y0 = Math.max(0, ty - REPAIR_CONTEXT_PX);
      const x1 = Math.min(image.width, tx + REPAIR_TILE + REPAIR_CONTEXT_PX);
      const y1 = Math.min(image.height, ty + REPAIR_TILE + REPAIR_CONTEXT_PX);
      const tile = sliceRaster(image, x0, y0, x1 - x0, y1 - y0);
      const repaired = repairCompressionArtefacts(tile);
      if (repaired === tile) continue;
      data ??= new Uint8Array(image.data);
      const w = Math.min(image.width, tx + REPAIR_TILE) - tx;
      for (let y = ty; y < Math.min(image.height, ty + REPAIR_TILE); y += 1) {
        const from = ((y - y0) * tile.width + tx - x0) * 4;
        data.set(repaired.data.subarray(from, from + w * 4), (y * image.width + tx) * 4);
      }
    }
  }
  return data ? { width: image.width, height: image.height, data } : image;
}

/** Native pixels a working-grid region covers, by the same rounding Keep uses to place a retained patch. */
export function compressionRepairNativeRoi(workingRoi: PixelRect, working: Size, native: Size): PixelRect {
  const x0 = Math.max(0, Math.floor((workingRoi.x * native.width) / working.width));
  const y0 = Math.max(0, Math.floor((workingRoi.y * native.height) / working.height));
  const x1 = Math.min(native.width, Math.ceil(((workingRoi.x + workingRoi.width) * native.width) / working.width));
  const y1 = Math.min(native.height, Math.ceil(((workingRoi.y + workingRoi.height) * native.height) / working.height));
  return { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) };
}

/** The native window read for a region: the region plus a 16 px collar, clamped to the photo. */
export function compressionRepairNativeWindow(roi: PixelRect, native: Size): PixelRect {
  const x = Math.max(0, roi.x - REPAIR_CONTEXT_PX), y = Math.max(0, roi.y - REPAIR_CONTEXT_PX);
  return {
    x, y,
    width: Math.min(native.width, roi.x + roi.width + REPAIR_CONTEXT_PX) - x,
    height: Math.min(native.height, roi.y + roi.height + REPAIR_CONTEXT_PX) - y,
  };
}

/**
 * Repairs `roi` of a native-grid window (`windowRoi` is where `window` sits on the photo). Returns the repaired RGBA
 * of `roi` alone, or null when nothing was measured. Preview and Keep both call this, so on the same native pixels
 * they make the same repair.
 */
export function repairCompressionNativeRegion(window: Raster, windowRoi: PixelRect, roi: PixelRect): Uint8Array | null {
  const repaired = repairCompressionArtefactsTiled(window);
  if (repaired === window) return null;
  const region = sliceRaster(repaired, roi.x - windowRoi.x, roi.y - windowRoi.y, roi.width, roi.height);
  const before = sliceRaster(window, roi.x - windowRoi.x, roi.y - windowRoi.y, roi.width, roi.height);
  return region.data.some((value, i) => value !== before.data[i]) ? region.data : null;
}

/**
 * Downscaled previews lose the 8×8 grid, so the repair is measured and made on the native pixels under the working
 * crop and shown as its mean linear-light change per working pixel, added to the working crop. Returns null when the
 * native photo is not larger than the working grid or cannot be read; returns the crop unchanged when the native
 * photo measured clean.
 */
export async function repairCompressionOnNativeGrid(
  crop: RgbCrop, alpha: Uint8Array, working: Size, native: Size,
  readNativeRoi: (roi: PixelRect) => Promise<Uint8Array | null>,
): Promise<RgbCrop | null> {
  if (native.width < working.width || native.height < working.height
    || (native.width === working.width && native.height === working.height)) return null;
  const roi = compressionRepairNativeRoi(crop.roi, working, native);
  const windowRoi = compressionRepairNativeWindow(roi, native);
  const pixels = await readNativeRoi(windowRoi);
  if (!pixels || pixels.length !== windowRoi.width * windowRoi.height * 4) return null;
  const window: Raster = { width: windowRoi.width, height: windowRoi.height, data: pixels };
  const repaired = repairCompressionNativeRegion(window, windowRoi, roi);
  const result: RgbCrop = { width: crop.width, height: crop.height, roi: { ...crop.roi }, data: crop.data.slice(),
    compressionRepairReplay: true };
  if (!repaired) return result;
  const n = crop.width * crop.height;
  const sums = new Float32Array(n * 3), counts = new Uint32Array(n);
  const columns = new Int32Array(roi.width);
  for (let x = 0; x < roi.width; x += 1) {
    columns[x] = Math.floor((roi.x + x + 0.5) * working.width / native.width) - crop.roi.x;
  }
  for (let y = 0; y < roi.height; y += 1) {
    const wy = Math.floor((roi.y + y + 0.5) * working.height / native.height) - crop.roi.y;
    if (wy < 0 || wy >= crop.height) continue;
    const row = (roi.y + y - windowRoi.y) * windowRoi.width + roi.x - windowRoi.x;
    for (let x = 0; x < roi.width; x += 1) {
      const wx = columns[x]!;
      if (wx < 0 || wx >= crop.width) continue;
      const cell = wy * crop.width + wx;
      counts[cell] += 1;
      const o = (y * roi.width + x) * 4, s = (row + x) * 4;
      if (repaired[o] === pixels[s] && repaired[o + 1] === pixels[s + 1] && repaired[o + 2] === pixels[s + 2]) continue;
      for (let c = 0; c < 3; c += 1) {
        sums[cell * 3 + c] += SRGB8_TO_LINEAR[repaired[o + c]!]! - SRGB8_TO_LINEAR[pixels[s + c]!]!;
      }
    }
  }
  const data = result.data;
  for (let cell = 0; cell < n; cell += 1) {
    if (!alpha[cell] || !counts[cell] || data[cell * 4 + 3] !== 255) continue;
    for (let c = 0; c < 3; c += 1) {
      const delta = sums[cell * 3 + c]! / counts[cell]!;
      if (delta) data[cell * 4 + c] = encodeLinear(SRGB8_TO_LINEAR[data[cell * 4 + c]!]! + delta);
    }
  }
  return result;
}
