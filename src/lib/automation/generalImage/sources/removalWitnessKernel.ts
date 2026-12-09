import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';

/**
 * Shared, truth-free measures for removal-draft witnesses: CIE Lab planes, a robust affine
 * surround plane, and a gradient-invariant (first-order, slope-extrapolated) boundary seam in
 * luma and chroma. Callers keep their own verdict shapes; these are the common rulers.
 */

const SRGB_TO_LINEAR = (() => {
  const lut = new Float32Array(256);
  for (let v = 0; v < 256; v += 1) {
    const c = v / 255;
    lut[v] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  return lut;
})();

function labF(t: number): number {
  return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
}

export interface LabPlanes {
  readonly l: Float32Array;
  readonly a: Float32Array;
  readonly b: Float32Array;
}

/** CIE Lab (D65) per pixel of an RGBA raster; only `candidates` (when given) are converted, the rest stay 0. */
export function labPlanes(raster: Raster, candidates?: Int32Array): LabPlanes {
  const n = raster.width * raster.height;
  const l = new Float32Array(n);
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  const d = raster.data;
  const count = candidates ? candidates.length : n;
  for (let t = 0; t < count; t += 1) {
    const i = candidates ? candidates[t]! : t;
    const o = i * 4;
    const r = SRGB_TO_LINEAR[d[o]!]!, g = SRGB_TO_LINEAR[d[o + 1]!]!, bl = SRGB_TO_LINEAR[d[o + 2]!]!;
    const fx = labF((0.4124 * r + 0.3576 * g + 0.1805 * bl) / 0.95047);
    const fy = labF(0.2126 * r + 0.7152 * g + 0.0722 * bl);
    const fz = labF((0.0193 * r + 0.1192 * g + 0.9505 * bl) / 1.08883);
    l[i] = 116 * fy - 16;
    a[i] = 500 * (fx - fy);
    b[i] = 200 * (fy - fz);
  }
  return { l, a, b };
}

function median(values: number[]): number {
  values.sort((x, y) => x - y);
  const mid = values.length >> 1;
  return values.length % 2 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
}

export interface SurroundPlane {
  /** Predicted value at (x, y) from the fitted affine plane. */
  readonly at: (x: number, y: number) => number;
  /** Robust (MAD) std of the inlier residuals. */
  readonly spread: number;
  readonly samples: number;
}

function solvePlane(xs: number[], ys: number[], zs: number[], keep: (k: number) => boolean): [number, number, number] | null {
  let n = 0, sx = 0, sy = 0, sz = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0;
  for (let k = 0; k < zs.length; k += 1) {
    if (!keep(k)) continue;
    const x = xs[k]!, y = ys[k]!, z = zs[k]!;
    n += 1; sx += x; sy += y; sz += z; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z;
  }
  if (n < 3) return null;
  const mx = sx / n, my = sy / n, mz = sz / n;
  const cxx = sxx / n - mx * mx, cyy = syy / n - my * my, cxy = sxy / n - mx * my;
  const cxz = sxz / n - mx * mz, cyz = syz / n - my * mz;
  const det = cxx * cyy - cxy * cxy;
  // A degenerate (collinear) sample set keeps a constant model.
  if (Math.abs(det) < 1e-6) return [mz, 0, 0];
  const gx = (cxz * cyy - cyz * cxy) / det;
  const gy = (cyz * cxx - cxz * cxy) / det;
  return [mz - gx * mx - gy * my, gx, gy];
}

/**
 * Least-squares affine plane over the selected pixels, refit once without residuals beyond
 * 2.5 robust std (so another object in the ring does not tilt it). Null below `minSamples`.
 * `origin` places the grid inside a larger one: the fit and `at` then use the larger grid's coordinates, so a caller
 * that measures on a window of its grid gets the plane bit for bit (the sums are not translation-exact in floats).
 */
export function fitSurroundPlane(
  values: Float32Array, select: (i: number) => boolean, width: number, height: number,
  candidates?: Int32Array, minSamples = 48, origin: Readonly<{ x: number; y: number }> = { x: 0, y: 0 },
): SurroundPlane | null {
  const total = candidates ? candidates.length : width * height;
  const at = (t: number) => (candidates ? candidates[t]! : t);
  const xs: number[] = [], ys: number[] = [], zs: number[] = [];
  // Subsample large rings on a fixed lattice: the fit is low-order, a few thousand points suffice.
  let count = 0;
  for (let t = 0; t < total; t += 1) if (select(at(t))) count += 1;
  if (count < minSamples) return null;
  const stride = Math.max(1, Math.floor(count / 6000));
  let seen = 0;
  for (let t = 0; t < total; t += 1) {
    const i = at(t);
    if (!select(i)) continue;
    if (seen++ % stride) continue;
    const x = i % width;
    xs.push(x + origin.x); ys.push((i - x) / width + origin.y); zs.push(values[i]!);
  }
  const first = solvePlane(xs, ys, zs, () => true);
  if (!first) return null;
  const residual = (c: readonly number[], k: number) => zs[k]! - (c[0]! + c[1]! * xs[k]! + c[2]! * ys[k]!);
  const absFirst = zs.map((_, k) => Math.abs(residual(first, k)));
  const cut = Math.max(1, 2.5 * 1.4826 * median(absFirst.slice()));
  const second = solvePlane(xs, ys, zs, k => absFirst[k]! <= cut) ?? first;
  const inliers: number[] = [];
  for (let k = 0; k < zs.length; k += 1) if (absFirst[k]! <= cut) inliers.push(residual(second, k));
  const med = median(inliers.slice());
  const spread = 1.4826 * median(inliers.map(v => Math.abs(v - med)));
  const [c0, gx, gy] = second;
  return { at: (x, y) => c0 + gx * x + gy * y, spread, samples: zs.length };
}

export interface BoundarySeam {
  /** Mean |first-order step| across the mask edge after removing the outward slope (luma, Lab L). */
  readonly lumaStep: number;
  /** Same statistic between surround triplets in the source: the texture's own floor. */
  readonly lumaFloor: number;
  /** Mean |(a,b) step| across the edge after removing the outward chroma slope. */
  readonly chromaStep: number;
  readonly chromaFloor: number;
  /**
   * Mean source (a*, b*) second difference one pixel further out on each crossing's own line (j, k, l): the floor read
   * on exactly the lines the seam crosses, so grain running along the edge reads as its own floor. 0 with no samples.
   */
  readonly chromaFloorOutward: number;
  readonly outwardPairs: number;
  /** |Mean signed inward step| in luma: a coherent tone offset of the whole fill. */
  readonly lumaCoherent: number;
  readonly pairs: number;
  readonly floorPairs: number;
}

export interface BoundarySeamInput {
  readonly draft: LabPlanes;
  readonly source: LabPlanes;
  readonly mask: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** Exterior pixels whose source colour is surround (not another object the draft did not make). */
  readonly exteriorIsSurround: (i: number) => boolean;
  /** Source pixels that form the surround floor sample. */
  readonly surround: (i: number) => boolean;
  /** Pixels to visit (every inside and surround pixel must be listed); the whole grid when absent. */
  readonly candidates?: Int32Array;
}

/**
 * Gradient-invariant seam: for each edge crossing (inside i, outside j, next outside k on the
 * same line) the step is (V_i - V_j) - (V_j - V_k), so a smooth sweep reads ~0 while a step,
 * including an isoluminant colour step, does not. The floor is the same statistic on surround
 * triplets of the source.
 */
export function measureBoundarySeam(input: BoundarySeamInput): BoundarySeam {
  const { draft, source, mask, width, height } = input;
  let lumaSum = 0, chromaSum = 0, signedSum = 0, pairs = 0;
  let lumaFloorSum = 0, chromaFloorSum = 0, floorPairs = 0;
  let outwardSum = 0, outwardPairs = 0;
  const crossing = (i: number, j: number, k: number, l: number) => {
    if (!input.exteriorIsSurround(j) || mask[k] || !input.exteriorIsSurround(k)) return;
    const sl = (draft.l[i]! - draft.l[j]!) - (draft.l[j]! - draft.l[k]!);
    const sa = (draft.a[i]! - draft.a[j]!) - (draft.a[j]! - draft.a[k]!);
    const sb = (draft.b[i]! - draft.b[j]!) - (draft.b[j]! - draft.b[k]!);
    lumaSum += Math.abs(sl);
    chromaSum += Math.hypot(sa, sb);
    signedSum += sl;
    pairs += 1;
    if (l >= 0 && !mask[l] && input.exteriorIsSurround(l)) {
      const oa = (source.a[j]! - source.a[k]!) - (source.a[k]! - source.a[l]!);
      const ob = (source.b[j]! - source.b[k]!) - (source.b[k]! - source.b[l]!);
      outwardSum += Math.hypot(oa, ob);
      outwardPairs += 1;
    }
  };
  const floor = (p: number, q: number, r: number) => {
    if (mask[p] || mask[q] || mask[r] || !input.surround(p) || !input.surround(q) || !input.surround(r)) return;
    const sl = (source.l[p]! - source.l[q]!) - (source.l[q]! - source.l[r]!);
    const sa = (source.a[p]! - source.a[q]!) - (source.a[q]! - source.a[r]!);
    const sb = (source.b[p]! - source.b[q]!) - (source.b[q]! - source.b[r]!);
    lumaFloorSum += Math.abs(sl);
    chromaFloorSum += Math.hypot(sa, sb);
    floorPairs += 1;
  };
  const total = input.candidates ? input.candidates.length : width * height;
  for (let t = 0; t < total; t += 1) {
    const i = input.candidates ? input.candidates[t]! : t;
    const x = i % width;
    const y = (i - x) / width;
    const inside = mask[i] === 1;
    if (!inside && !input.surround(i)) continue;
    // Four directions: the crossing runs from the inside pixel outward.
    for (const [dx, dy] of DIRECTIONS) {
      const x2 = x + 2 * dx, y2 = y + 2 * dy;
      if (x2 < 0 || y2 < 0 || x2 >= width || y2 >= height) continue;
      const j = i + dy * width + dx;
      const k = j + dy * width + dx;
      if (inside) {
        if (!mask[j]) {
          const x3 = x + 3 * dx, y3 = y + 3 * dy;
          crossing(i, j, k, x3 < 0 || y3 < 0 || x3 >= width || y3 >= height ? -1 : k + dy * width + dx);
        }
      } else if (dx + dy > 0) floor(i, j, k);
    }
  }
  return {
    lumaStep: pairs ? lumaSum / pairs : 0,
    lumaFloor: floorPairs ? lumaFloorSum / floorPairs : 0,
    chromaStep: pairs ? chromaSum / pairs : 0,
    chromaFloor: floorPairs ? chromaFloorSum / floorPairs : 0,
    chromaFloorOutward: outwardPairs ? outwardSum / outwardPairs : 0,
    outwardPairs,
    lumaCoherent: pairs ? Math.abs(signedSum / pairs) : 0,
    pairs,
    floorPairs,
  };
}

const DIRECTIONS: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export interface LocalSeamCell {
  /** |Mean signed inward L* step| (slope-extrapolated, as in measureBoundarySeam) over the cell's crossings. */
  readonly coherent: number;
  /** Mean |same statistic| one pixel further out in the source (j, k, l): the texture's own step at this stretch. */
  readonly floor: number;
  readonly pairs: number;
  /** Cell box on the grid. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The boundary seam read per `cellPx` square cell of the outline: the cell whose crossings carry the largest coherent
 * (one-signed) L* step net of `floorRatio` x its own outward floor. A sharp step along one stretch of a long edge is averaged
 * away by the clean rest of the edge in measureBoundarySeam; here only the worst stretch counts. The floor is the same
 * second difference shifted one pixel outward in the source, so grain running along the edge reads as its own floor.
 */
export function measureWorstLocalSeam(
  input: BoundarySeamInput, cellPx: number, minPairs: number, floorRatio: number,
): LocalSeamCell | null {
  const { draft, source, mask, width, height } = input;
  const cw = Math.ceil(width / cellPx);
  const cells = cw * Math.ceil(height / cellPx);
  const signed = new Float64Array(cells), floor = new Float64Array(cells), count = new Float64Array(cells);
  const floorCount = new Float64Array(cells);
  const total = input.candidates ? input.candidates.length : width * height;
  for (let t = 0; t < total; t += 1) {
    const i = input.candidates ? input.candidates[t]! : t;
    if (mask[i] !== 1) continue;
    const x = i % width;
    const y = (i - x) / width;
    const c = Math.floor(y / cellPx) * cw + Math.floor(x / cellPx);
    for (const [dx, dy] of DIRECTIONS) {
      const x2 = x + 2 * dx, y2 = y + 2 * dy;
      if (x2 < 0 || y2 < 0 || x2 >= width || y2 >= height) continue;
      const j = i + dy * width + dx;
      const k = j + dy * width + dx;
      if (mask[j] || !input.exteriorIsSurround(j) || mask[k] || !input.exteriorIsSurround(k)) continue;
      signed[c] = signed[c]! + (draft.l[i]! - draft.l[j]!) - (draft.l[j]! - draft.l[k]!);
      count[c] = count[c]! + 1;
      const x3 = x + 3 * dx, y3 = y + 3 * dy;
      if (x3 < 0 || y3 < 0 || x3 >= width || y3 >= height) continue;
      const l = k + dy * width + dx;
      if (mask[l] || !input.exteriorIsSurround(l)) continue;
      floor[c] = floor[c]! + Math.abs((source.l[j]! - source.l[k]!) - (source.l[k]! - source.l[l]!));
      floorCount[c] = floorCount[c]! + 1;
    }
  }
  let worst: LocalSeamCell | null = null;
  for (let c = 0; c < cells; c += 1) {
    if (count[c]! < minPairs || floorCount[c]! < minPairs / 2) continue;
    const coherent = Math.abs(signed[c]! / count[c]!);
    const cellFloor = floor[c]! / floorCount[c]!;
    if (worst && coherent - floorRatio * cellFloor <= worst.coherent - floorRatio * worst.floor) continue;
    const cx = c % cw, cy = (c - cx) / cw;
    worst = { coherent, floor: cellFloor, pairs: count[c]!, x: cx * cellPx, y: cy * cellPx,
      width: Math.min(width, (cx + 1) * cellPx) - cx * cellPx, height: Math.min(height, (cy + 1) * cellPx) - cy * cellPx };
  }
  return worst;
}

export interface OutlineTonalRing {
  /** Share of valid outline anchors whose band is darker (trough) / brighter (ridge) than both sides. */
  readonly troughFraction: number;
  readonly ridgeFraction: number;
  /** The same shares on a parallel null contour offset from the outline (the texture's own rate). */
  readonly nullTroughFraction: number;
  readonly nullRidgeFraction: number;
  /** Median depth (levels) of the flagged anchors on the worse side. */
  readonly depth: number;
  readonly anchors: number;
  readonly nullAnchors: number;
  /** Departure (levels) an anchor's band needed to count. */
  readonly threshold: number;
  readonly ring: boolean;
}

export interface OutlineTonalRingInput {
  /** Luma of the draft on the grid. */
  readonly luma: Float32Array;
  /** Signed distance (px) to the mark outline: positive outside, negative inside (no zero). */
  readonly signedDistance: Float32Array;
  readonly width: number;
  readonly height: number;
  /** Per-pixel luma noise std of the surround (texture/grain). */
  readonly noiseStd: number;
}

const RING_WINDOW = 8;
/** Band rows searched for the ring, relative to the contour (the outline: first inside -1, first outside +1). */
const RING_BAND_MIN = -3;
const RING_BAND_MAX = 6;
const RING_INNER = [-11, -7] as const;
const RING_OUTER = [8, 12] as const;
const RING_NULL_OFFSET = 16;
const RING_MIN_BAND_SAMPLES = 5;
const RING_MIN_SIDE_SAMPLES = 10;
const RING_MIN_ANCHORS = 32;
const RING_MIN_DEPTH = 3;
const RING_NOISE_RATIO = 5;
const RING_MIN_FRACTION = 0.15;
const RING_NULL_RATIO = 2;
const RING_NULL_MARGIN = 0.05;

interface ContourRing { troughs: Float64Array; ridges: Float64Array; valid: Uint8Array; minBand: Float64Array }

/**
 * Per anchor on the contour `offset` px from the outline: one pass over its (2W+1)^2 window bins luma by the
 * rounded signed distance relative to the contour, so the band rows and both side references are window means.
 */
function measureContourRing(input: OutlineTonalRingInput, rounded: Int16Array, offset: number): ContourRing | null {
  const { width, height, luma } = input;
  const anchorRow = offset + 1;
  const list: number[] = [];
  for (let i = 0; i < rounded.length; i += 1) if (rounded[i] === anchorRow) list.push(i);
  if (list.length < RING_MIN_ANCHORS) return null;
  const n = list.length;
  const lo = RING_INNER[0], hi = RING_OUTER[1];
  const bins = hi - lo + 1;
  const sum = new Float64Array(bins), count = new Float64Array(bins);
  const troughs = new Float64Array(n), ridges = new Float64Array(n), valid = new Uint8Array(n);
  const minBand = new Float64Array(n);
  for (let t = 0; t < n; t += 1) {
    const i = list[t]!;
    const x = i % width, y = (i - x) / width;
    sum.fill(0); count.fill(0);
    for (let wy = Math.max(0, y - RING_WINDOW); wy <= Math.min(height - 1, y + RING_WINDOW); wy += 1) {
      for (let wx = Math.max(0, x - RING_WINDOW); wx <= Math.min(width - 1, x + RING_WINDOW); wx += 1) {
        const j = wy * width + wx;
        const d = rounded[j]! - offset;
        if (d < lo || d > hi) continue;
        sum[d - lo]! += luma[j]!;
        count[d - lo]! += 1;
      }
    }
    const side = (from: number, to: number) => {
      let s = 0, c = 0;
      for (let d = from; d <= to; d += 1) { s += sum[d - lo]!; c += count[d - lo]!; }
      return c >= RING_MIN_SIDE_SAMPLES ? s / c : null;
    };
    const inner = side(RING_INNER[0], RING_INNER[1]);
    const outer = side(RING_OUTER[0], RING_OUTER[1]);
    let lowest = Infinity, highest = -Infinity, fewest = Infinity;
    for (let d = RING_BAND_MIN; d <= RING_BAND_MAX; d += 1) {
      // The outline itself has no zero row: the first pixel inside is -1 and the first outside +1.
      if (offset === 0 && d === 0) continue;
      const c = count[d - lo]!;
      if (c < fewest) fewest = c;
      if (c <= 0) continue;
      const mean = sum[d - lo]! / c;
      if (mean < lowest) lowest = mean;
      if (mean > highest) highest = mean;
    }
    minBand[t] = fewest;
    if (inner === null || outer === null || fewest < RING_MIN_BAND_SAMPLES) continue;
    valid[t] = 1;
    troughs[t] = Math.min(inner, outer) - lowest;
    ridges[t] = highest - Math.max(inner, outer);
  }
  return { troughs, ridges, valid, minBand };
}

/**
 * Thin tonal ring along a mark outline: for each outline pixel, the windowed mean luma of every band row
 * from 3 px inside to 6 px outside is compared with windowed means on BOTH sides (7-11 px inside, 8-12 px
 * outside). A band darker (or brighter) than both sides is a ring; a step or a smooth ramp is not, and a
 * crease or box edge crossing the outline lands in every row alike. The share of anchors that ring is
 * compared with the same share on a parallel null contour 16 px out (or in, when the grid has no room
 * outside), so texture that rings everywhere does not read as a ring left by the edit.
 */
export function measureOutlineTonalRing(input: OutlineTonalRingInput): OutlineTonalRing {
  const { signedDistance, width, height } = input;
  const n = width * height;
  const rounded = new Int16Array(n);
  for (let i = 0; i < n; i += 1) {
    const d = signedDistance[i]!;
    rounded[i] = !Number.isFinite(d) ? 32767 : d > 0 ? Math.max(1, Math.round(d)) : Math.min(-1, Math.round(d));
  }
  const empty: OutlineTonalRing = { troughFraction: 0, ridgeFraction: 0, nullTroughFraction: 0, nullRidgeFraction: 0,
    depth: 0, anchors: 0, nullAnchors: 0, threshold: 0, ring: false };
  const outline = measureContourRing(input, rounded, 0);
  if (!outline) return empty;
  const tally = (ring: ContourRing) => {
    let anchors = 0, troughs = 0, ridges = 0;
    for (let t = 0; t < ring.valid.length; t += 1) {
      if (!ring.valid[t]) continue;
      anchors += 1;
      const limit = Math.max(RING_MIN_DEPTH, RING_NOISE_RATIO * input.noiseStd / Math.sqrt(ring.minBand[t]!));
      if (ring.troughs[t]! > limit) troughs += 1;
      if (ring.ridges[t]! > limit) ridges += 1;
    }
    return { anchors, trough: anchors ? troughs / anchors : 0, ridge: anchors ? ridges / anchors : 0 };
  };
  const own = tally(outline);
  let control = { anchors: 0, trough: 0, ridge: 0 };
  for (const offset of [RING_NULL_OFFSET, -RING_NULL_OFFSET]) {
    const ring = measureContourRing(input, rounded, offset);
    control = ring ? tally(ring) : control;
    if (control.anchors >= RING_MIN_ANCHORS) break;
  }
  const side = own.trough >= own.ridge ? 'trough' : 'ridge';
  const flagged: number[] = [];
  let thresholdSum = 0;
  for (let t = 0; t < outline.valid.length; t += 1) {
    if (!outline.valid[t]) continue;
    const limit = Math.max(RING_MIN_DEPTH, RING_NOISE_RATIO * input.noiseStd / Math.sqrt(outline.minBand[t]!));
    thresholdSum += limit;
    const depth = side === 'trough' ? outline.troughs[t]! : outline.ridges[t]!;
    if (depth > limit) flagged.push(depth);
  }
  const fires = (fraction: number, nullFraction: number) => fraction >= RING_MIN_FRACTION
    && fraction >= RING_NULL_RATIO * nullFraction + RING_NULL_MARGIN;
  const ring = own.anchors >= RING_MIN_ANCHORS && control.anchors >= RING_MIN_ANCHORS
    && (fires(own.trough, control.trough) || fires(own.ridge, control.ridge));
  return {
    troughFraction: own.trough,
    ridgeFraction: own.ridge,
    nullTroughFraction: control.trough,
    nullRidgeFraction: control.ridge,
    depth: flagged.length ? median(flagged) : 0,
    anchors: own.anchors,
    nullAnchors: control.anchors,
    threshold: own.anchors ? thresholdSum / own.anchors : 0,
    ring,
  };
}
