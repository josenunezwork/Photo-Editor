/**
 * Deterministic identity gate for generated deliverables (pure, CPU only): hard-blocks obvious failures, namely
 * product hue drift, product lettering loss (measurement-only by default), and person damage. Reuses collateralGate.ts
 * for colour science, blur, erosion, dilation and Canny edges, while keeping parity with eval/pool/identity_score.py
 * for product/lettering metrics and golden fixtures.
 *
 * Person protection (v2). Every detected person is checked independently across their entire mask with one strict
 * local-tile budget (no head/body split, so pose, rotation, hats, raised arms and crops never loosen checks on real
 * faces). When a person changed from the source, a smooth spatial+colour field is fitted to their immediate
 * surroundings ring (excluding other people and declared target masks) and extended across the person: a person
 * changed the same way as what surrounds them passes, while a person changed differently fails. Regional edits that
 * change a person together with their surrounding area pass with the plain note
 * "people in the edited area were changed with it". When no usable ring exists, the gate falls back to a uniform
 * transform from whatever non-person pixels remain, and holds as "people could not be checked" when none exist.
 * The outer edge band allows only bounded defringing toward the local background or restoration of a stark matte rim
 * toward clean subject interior; brightening an outline, exceeding the defringe bound, or moving away from both source
 * and background fails as "edges damaged". On large photographs (long edge > IDENTITY_GATE_PERSON_WORK_MAX_LONG_EDGE),
 * the person check runs on a downscaled working copy with scaled pixel thresholds and per-person padded crops while
 * reusing the working Lab conversion across checks. Any person below the tile-meaningful size cutoff
 * (long edge < IDENTITY_GATE_SMALL_PERSON_MAX_LONG_EDGE = 72 px or short edge < IDENTITY_GATE_SMALL_PERSON_MIN_SHORT_EDGE = 24 px,
 * or whose downscaled size would fall below that cutoff) is never downscaled: they are judged over their entire
 * uneroded region at native resolution inside a local padded crop against their local surroundings with the strict
 * threshold.
 *
 * Limits (plain words):
 * - The check protects people the detector finds; a person the detector misses (for example when only a product mask
 *   is detected) is not checked.
 * - This gate protects detected people from being changed differently from their surroundings and from local damage
 *   (colour shift, greying, interior seams, outer edge damage, inner edge smear, and shifted local structure).
 * - A one-pixel change is below what it detects (single-pixel probes pass; 3x3 or larger distinct defects are caught).
 * - It cannot judge likeness or expression changes produced by a generative model beyond pixel, colour, edge, and
 *   local structure measures.
 * - Edits outside every detected instance are outside the person check's scope (handled by collateral checks when
 *   collateral regions are supplied).
 * - Detected people are never exempted by role: 'target' or covering masks; only target products are exempted from
 *   the product-hue check (while still counting toward product lettering).
 * - Mismatched buffer sizes fail as 'dimensions'; the function never throws on valid buffers.
 */
import { blurredLab, ciede2000, dilate, erode, evaluateCollateralGate, lightnessPlane, toBinary, type CollateralGateReport, type CollateralMetric, type CollateralRegions } from './collateralGate';
import { squaredDistanceTransform } from './targetBoxes';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Thresholds, reasons and types — Version, working sizes, limits, plain-word reasons and the gate's input and output shapes.
//   2. Pixel statistics and colour maths — Percentiles, blur, SSIM, Canny, sRGB to Lab, region metrics and small linear solves.
//   3. Local surroundings field — Fits the smooth change of the scene around a person and extends it across them.
//   4. Per-person safety checks — Local tiles, structure, edge band and the verdict for one person.
//   5. People evaluation at a bounded size — Crops, downscales and merges the per-person results.
//   6. Gate entry point — Builds the frame and runs every check for a candidate.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Thresholds, reasons and types ────────────────────────────────────────

export const IDENTITY_GATE_VERSION = 2;
/**
 * Maximum long edge for the person check working image. Keeps local 8–16 px tiles meaningful and preserves verdicts
 * on recorded and synthetic tests while keeping 12 MP evaluation fast.
 */
export const IDENTITY_GATE_PERSON_WORK_MAX_LONG_EDGE = 1400;
/**
 * Small-person size cutoff (native bounding-box pixels). Below this size (long edge < 72 px or short edge < 24 px),
 * eroded overlapping tiles are too few or too coarse to be meaningful, so the person is always judged over their
 * entire uneroded mask against their local surroundings using the strict threshold at native resolution (never
 * downscaled).
 */
export const IDENTITY_GATE_SMALL_PERSON_MAX_LONG_EDGE = 72;
export const IDENTITY_GATE_SMALL_PERSON_MIN_SHORT_EDGE = 24;
/** Radius dilated around `targetMask` when excluding approved edit pixels from protected `product-hue` checks. */
export const IDENTITY_GATE_TARGET_EXCLUSION_DILATE_PX = 3;
/** Minimum remaining untargeted pixels for a protected product instance to be measured by `product-hue`. */
export const IDENTITY_GATE_MIN_PROTECTED_PRODUCT_PX = 64;
/**
 * Thresholds for product identity and person safety.
 * Person safety applies one strict threshold across every interior pixel of every detected person (no head/body split,
 * so pose, rotation, hats, raised arms, and crops never loosen the check on a real face). Calibrated against Attempt B
 * vs gentle luminance harmonisations.
 */
export const IDENTITY_GATE_THRESHOLDS = Object.freeze({
  productHueDeP95: 5,
  productHueAchromaticDeP95: 12,
  productHueAchromaticMaxSrcChroma: 4,
  productHueAchromaticMaxCandChroma: 5,
  productHueAchromaticMaxDeMedian: 6,
  productHueAchromaticMinSsim: 0.6,
  productLetteringEdgeF1: 0.9945,
  personSsim: 0.6,
  personDeP95: 15,
  personAbMean: 3.0,
  personHueDeg: 5.5,
  personChromaLoss: 0.12,
  personSeamLabJump: 3.5,
  personSeamMinPixels: 12,
  personEdgeBandNominalPx: 2,
  personEdgeBandMaxPx: 8,
  personEdgeBandSevereFrac: 0.02,
  personEdgeBandExcessDeP95: 5.0,
  personEdgeBandMinDeP95: 10.0,
  personOuterEdgeMaxDe: 18.0,
  personOuterEdgeMaxBgFrac: 0.45,
  personOuterEdgeMaxPerpLab: 6.0,
  personOuterEdgeMaxBrightenL: 16.0,
  personOuterEdgeDamagedFrac: 0.02,
  personOuterEdgeLocalFrac: 0.40,
  personStructureSsim: 0.85,
  personStructureEdgeF1: 0.85,
});
export type IdentityGateThresholds = { readonly [K in keyof typeof IDENTITY_GATE_THRESHOLDS]: number };
export const IDENTITY_GATE_REASONS = Object.freeze({
  productHue: 'product colour shifted',
  productLettering: 'product lettering degraded',
  personToneShifted: 'person colour tone shifted',
  personGreyed: 'person lost colour and turned grey',
  personSeam: 'visible seam inside the person region',
  edgesDamaged: 'edges damaged',
  edgesSmeared: 'edges smeared into the subject',
  facialFeaturesShifted: 'facial features shifted',
  personChanged: 'person appearance changed',
  collateralStrong: 'unexpected changes outside the edited area',
});
/** Rules that can fail an image; product-lettering is measured only (see the header). */
export const IDENTITY_GATE_HARD_RULES = Object.freeze({ productHue: true, productLettering: false, personIdentity: true });
/** collateralGate strong findings that fail the image when the caller passes collateral regions. */
export const IDENTITY_GATE_COLLATERAL_STRONG: readonly CollateralMetric[] = Object.freeze(['a_task_comparea', 'c_halo_dL_max']);

export type IdentityInstanceKind = 'product' | 'person';
export type IdentityInstanceRole = 'protected' | 'target';
export interface IdentityFaceBox {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}
export interface IdentityInstance {
  readonly kind: IdentityInstanceKind;
  /** W*H values (nonzero = inside) or W*H*4 RGBA (alpha > 0 = inside), on the source frame. */
  readonly mask: Uint8Array;
  readonly id?: string;
  /** Default 'protected'. */
  readonly role?: IdentityInstanceRole;
  /** Optional detector face box metadata; the gate applies strict thresholds uniformly across the entire person region. */
  readonly faceBox?: IdentityFaceBox;
}
export type IdentityGateFailure = 'product-hue' | 'product-lettering' | 'person-identity' | 'collateral-strong' | 'dimensions';
export type IdentityGateCheck = 'product-hue' | 'product-lettering' | 'person-identity' | 'collateral-strong';
export interface IdentityTextProxy { readonly text_tiles: number; readonly edge_change: number | null; readonly edge_f1: number | null }
export interface IdentityRegionMetrics extends IdentityTextProxy {
  readonly px: number;
  readonly de_median: number;
  readonly de_p95: number;
  readonly de_frac_gt5: number;
  readonly dL: number;
  readonly da: number;
  readonly db: number;
  readonly ssim: number;
}
export interface IdentityPersonSafetyMetrics {
  readonly person_px: number;
  readonly ab_mean: number;
  readonly hue_deg: number;
  readonly chroma_loss: number;
  readonly tile_ab_p95: number;
  readonly tile_ab_max: number;
  readonly combined_max: number;
  readonly seam_lab_p98: number;
  readonly edge_band_de_p95: number;
  readonly edge_band_excess_de_p95: number;
  readonly edge_band_severe_frac: number;
  readonly outer_edge_damaged_frac: number;
  readonly structure_ssim: number | null;
  readonly structure_edge_f1: number | null;
  readonly surroundings_transform_applied: boolean;
  readonly notes: readonly string[];
  readonly reasons: readonly string[];
}
export interface IdentityGateMetrics {
  readonly width: number;
  readonly height: number;
  readonly erode_px: number;
  readonly frame_de_p95: number | null;
  readonly frame_de_median: number | null;
  /** Protected products (the hue check). */
  readonly products: IdentityRegionMetrics | null;
  /** Lettering proxy over every product, protected or target (equals products' proxy when no product is a target). */
  readonly lettering: IdentityTextProxy | null;
  /** Protected people. */
  readonly people: IdentityRegionMetrics | null;
  /** Per-person skin, edge-band and facial-geometry metrics when people are measured. */
  readonly personSafety: IdentityPersonSafetyMetrics | null;
  readonly collateral: { readonly strong: readonly { metric: CollateralMetric; value: number; threshold: number }[] } | null;
  /** Unmeasured checks with the reason (no mask, empty after erosion, no text tile, no collateral regions). */
  readonly unmeasured: Readonly<Partial<Record<IdentityGateCheck, string>>>;
  readonly reason?: string;
}
export interface IdentityGateResult {
  readonly pass: boolean;
  readonly failures: readonly IdentityGateFailure[];
  /** Plain, actionable reasons when pass is false; empty when pass is true. */
  readonly reasons: readonly string[];
  /** Plain informational notes (e.g., when a small person region was evaluated without erosion or people could not be checked). */
  readonly notes?: readonly string[];
  /** Checks that were actually measured (an unmeasured check never fails). */
  readonly measured: readonly IdentityGateCheck[];
  readonly metrics: IdentityGateMetrics;
}
export interface IdentityGateInput {
  readonly source: Uint8Array;
  readonly candidate: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly instances?: readonly IdentityInstance[];
  /** Optional declared edit target mask (W*H alpha/binary or W*H*4 RGBA); excluded from each person's surroundings ring. */
  readonly targetMask?: Uint8Array | null;
  /** collateralGate regions; when present the gate also fails on its strong a_task_comparea / c_halo_dL_max findings. */
  readonly collateralRegions?: CollateralRegions | null;
  /** True when the caller knows people are present; if no person mask is detected, reports 'people could not be checked'. */
  readonly expectPeople?: boolean;
}
export interface IdentityGateOptions {
  readonly thresholds?: IdentityGateThresholds;
  readonly hardRules?: Readonly<Record<keyof typeof IDENTITY_GATE_HARD_RULES, boolean>>;
}

// ── 2. Pixel statistics and colour maths ────────────────────────────────────────

const TILE = 16;
/** Python 3 round(): half to even. */
function roundHalfEven(v: number): number {
  const f = Math.floor(v), d = v - f;
  return d > 0.5 ? f + 1 : d < 0.5 ? f : f % 2 === 0 ? f : f + 1;
}
/** The scorer's erosion radius: max(2, round(0.004 * max(H, W))). */
export function identityErodeRadius(width: number, height: number): number {
  return Math.max(2, roundHalfEven(0.004 * Math.max(width, height)));
}
const round = (v: number, digits: number) => { const s = 10 ** digits; return Math.round(v * s) / s; };
/** numpy.percentile (linear interpolation) of already sorted values. */
function sortedPercentile(sorted: Float64Array | Float32Array, q: number): number {
  if (!sorted.length) return 0;
  const at = (q / 100) * (sorted.length - 1), lo = Math.floor(at), hi = Math.min(sorted.length - 1, lo + 1);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (at - lo);
}

function reflect(i: number, n: number): number { const period = 2 * n; const r = ((i % period) + period) % period; return r < n ? r : period - 1 - r; }
/** scipy.ndimage.gaussian_filter(mode reflect, truncate) in float64, for the SSIM window. */
function gaussianReflect(plane: Float64Array, w: number, h: number, sigma: number, truncate: number): Float64Array {
  const radius = Math.floor(truncate * sigma + 0.5), size = 2 * radius + 1, kernel = new Float64Array(size);
  let total = 0;
  for (let i = -radius; i <= radius; i++) total += kernel[i + radius] = Math.exp(-0.5 * (i * i) / (sigma * sigma));
  for (let i = 0; i < size; i++) kernel[i]! /= total;
  const temp = new Float64Array(w * h), out = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let s = 0;
      if (x >= radius && x < w - radius) for (let i = 0, j = row + x - radius; i < size; i++, j++) s += kernel[i]! * plane[j]!;
      else for (let i = -radius; i <= radius; i++) s += kernel[i + radius]! * plane[row + reflect(x + i, w)]!;
      temp[row + x] = s;
    }
  }
  for (let y = 0; y < h; y++) {
    const inner = y >= radius && y < h - radius;
    for (let x = 0; x < w; x++) {
      let s = 0;
      if (inner) for (let i = 0, j = (y - radius) * w + x; i < size; i++, j += w) s += kernel[i]! * temp[j]!;
      else for (let i = -radius; i <= radius; i++) s += kernel[i + radius]! * temp[reflect(y + i, h) * w + x]!;
      out[y * w + x] = s;
    }
  }
  return out;
}
/** skimage structural_similarity(data_range 100, gaussian_weights, sigma 1.5, population covariance, full=True) map. */
function ssimMap(a: Float32Array, b: Float32Array, w: number, h: number): Float64Array {
  const n = w * h, x = Float64Array.from(a), y = Float64Array.from(b), xx = new Float64Array(n), yy = new Float64Array(n), xy = new Float64Array(n);
  for (let i = 0; i < n; i++) { xx[i] = x[i]! * x[i]!; yy[i] = y[i]! * y[i]!; xy[i] = x[i]! * y[i]!; }
  const f = (p: Float64Array) => gaussianReflect(p, w, h, 1.5, 3.5);
  const ux = f(x), uy = f(y), uxx = f(xx), uyy = f(yy), uxy = f(xy), C1 = (0.01 * 100) ** 2, C2 = (0.03 * 100) ** 2, out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const mx = ux[i]!, my = uy[i]!, vx = uxx[i]! - mx * mx, vy = uyy[i]! - my * my, vxy = uxy[i]! - mx * my;
    out[i] = ((2 * mx * my + C1) * (2 * vxy + C2)) / ((mx * mx + my * my + C1) * (vx + vy + C2));
  }
  return out;
}

/** scipy correlate1d of a float32 plane along x (axis 1) or y (axis 0), float64 accumulation, float32 output. */
function correlate1d(plane: Float32Array, w: number, h: number, weights: readonly number[], alongX: boolean, mode: 'constant' | 'reflect'): Float32Array {
  const radius = (weights.length - 1) >> 1;
  const out = new Float32Array(w * h);
  const axisLength = alongX ? w : h;
  const stride = alongX ? 1 : w;
  const radiusOffset = radius * stride;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const at = alongX ? x : y;
    const index = y * w + x;
    let sum = 0;
    if (at >= radius && at < axisLength - radius) {
      for (let k = 0, offset = index - radiusOffset; k < weights.length; k++, offset += stride) {
        sum += weights[k]! * plane[offset]!;
      }
    } else {
      const axisStart = index - at * stride;
      for (let k = 0; k < weights.length; k++) {
        let sample = at - radius + k;
        if (sample < 0 || sample >= axisLength) {
          if (mode === 'constant') continue;
          sample = reflect(sample, axisLength);
        }
        sum += weights[k]! * plane[axisStart + sample * stride]!;
      }
    }
    out[index] = sum;
  }
  return out;
}
/** skimage.feature.canny(image, sigma, low, high) with mode 'constant', no mask, float input (thresholds unscaled). */
export function skimageCanny(plane: Float32Array, w: number, h: number, sigma = 1, low = 4, high = 10): Uint8Array {
  const out = new Uint8Array(w * h);
  if (w < 3 || h < 3) return out;
  const radius = Math.floor(4 * sigma + 0.5), kernel: number[] = [];
  let total = 0;
  for (let i = -radius; i <= radius; i++) { const v = Math.exp(-0.5 * (i * i) / (sigma * sigma)); kernel.push(v); total += v; }
  for (let i = 0; i < kernel.length; i++) kernel[i]! /= total;
  const blur = (p: Float32Array) => correlate1d(correlate1d(p, w, h, kernel, false, 'constant'), w, h, kernel, true, 'constant');
  const smoothed = blur(plane), bleed = blur(new Float32Array(w * h).fill(1)), eps = 1.1920928955078125e-7;
  for (let i = 0; i < w * h; i++) smoothed[i] = smoothed[i]! / Math.fround(bleed[i]! + eps);
  // scipy.ndimage.sobel(axis): derivative [-1, 0, 1] along the axis, then [1, 2, 1] across it (reflect).
  const jsobel = correlate1d(correlate1d(smoothed, w, h, [-1, 0, 1], true, 'reflect'), w, h, [1, 2, 1], false, 'reflect');
  const isobel = correlate1d(correlate1d(smoothed, w, h, [-1, 0, 1], false, 'reflect'), w, h, [1, 2, 1], true, 'reflect');
  const mag = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) mag[i] = Math.sqrt(Math.fround(Math.fround(isobel[i]! * isobel[i]!) + Math.fround(jsobel[i]! * jsobel[i]!)));
  // Bilinear non-maximum suppression (skimage _nonmaximum_suppression_bilinear); r is the row, c the column.
  const kept = new Float32Array(w * h), M = (r: number, c: number) => mag[r * w + c]!;
  for (let r = 1; r < h - 1; r++) for (let c = 1; c < w - 1; c++) {
    const i = r * w + c, m = mag[i]!;
    if (!(m >= low)) continue;
    const gi = isobel[i]!, gj = jsobel[i]!, up = gi >= 0, down = gi <= 0, right = gj >= 0, left = gj <= 0;
    const cond1 = (up && right) || (down && left), cond2 = (down && right) || (up && left);
    if (!cond1 && !cond2) continue;
    const ai = Math.abs(gi), aj = Math.abs(gj);
    let wgt: number, n11: number, n12: number, n21: number, n22: number;
    if (cond1) {
      if (ai > aj) { wgt = aj / ai; n11 = M(r + 1, c); n12 = M(r + 1, c + 1); n21 = M(r - 1, c); n22 = M(r - 1, c - 1); }
      else { wgt = ai / aj; n11 = M(r, c + 1); n12 = M(r + 1, c + 1); n21 = M(r, c - 1); n22 = M(r - 1, c - 1); }
    } else if (ai < aj) { wgt = ai / aj; n11 = M(r, c + 1); n12 = M(r - 1, c + 1); n21 = M(r, c - 1); n22 = M(r + 1, c - 1); }
    else { wgt = aj / ai; n11 = M(r - 1, c); n12 = M(r - 1, c + 1); n21 = M(r + 1, c); n22 = M(r + 1, c - 1); }
    if (n12 * wgt + n11 * (1 - wgt) <= m && n22 * wgt + n21 * (1 - wgt) <= m) kept[i] = m;
  }
  // Hysteresis: keep each 8-connected component of suppressed edges that holds a pixel at or above `high`.
  const stack: number[] = [];
  for (let i = 0; i < w * h; i++) if (kept[i]! >= high && !out[i]) { out[i] = 1; stack.push(i); }
  while (stack.length) {
    const i = stack.pop()!, x = i % w, y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (kept[j]! > 0 && !out[j]) { out[j] = 1; stack.push(j); }
    }
  }
  return out;
}

interface Frame { readonly w: number; readonly h: number; readonly rgbaS: Uint8Array; readonly rgbaC: Uint8Array; readonly labS: Float32Array; readonly labC: Float32Array; readonly de: Float32Array; readonly ssim: Float64Array; readonly edgesS: Uint8Array; readonly edgesC: Uint8Array }

const SRGB_TO_LIN = (() => {
  const lut = new Float64Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    lut[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  return lut;
})();

function rgbToLabPixel(r: number, g: number, b: number, out: Float64Array, at = 0): void {
  const rl = SRGB_TO_LIN[r]!, gl = SRGB_TO_LIN[g]!, bl = SRGB_TO_LIN[b]!;
  const fx = (t: number) => t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
  const x = fx((0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl) / 0.95047);
  const y = fx(0.2126729 * rl + 0.7151522 * gl + 0.072175 * bl);
  const z = fx((0.0193339 * rl + 0.119192 * gl + 0.9503041 * bl) / 1.08883);
  out[at] = 116 * y - 16;
  out[at + 1] = 500 * (x - y);
  out[at + 2] = 200 * (y - z);
}
/** The scorer's text_proxy over `region`. */
function textProxy(frame: Frame, region: Uint8Array): IdentityTextProxy {
  const { w, h, edgesS, edgesC } = frame, tiles: { x: number; y: number; ds: number; dc: number }[] = [];
  for (let y = 0; y + TILE <= h; y += TILE) for (let x = 0; x + TILE <= w; x += TILE) {
    let inside = 0, es = 0, ec = 0;
    for (let yy = y; yy < y + TILE; yy++) for (let xx = x; xx < x + TILE; xx++) { const i = yy * w + xx; inside += region[i]!; es += edgesS[i]!; ec += edgesC[i]!; }
    if (inside >= 0.75 * TILE * TILE) tiles.push({ x, y, ds: es / (TILE * TILE), dc: ec / (TILE * TILE) });
  }
  if (!tiles.length) return { text_tiles: 0, edge_change: null, edge_f1: null };
  const threshold = Math.max(0.08, sortedPercentile(Float64Array.from(tiles, t => t.ds).sort(), 80)), sel = tiles.filter(t => t.ds >= threshold);
  if (!sel.length) return { text_tiles: 0, edge_change: null, edge_f1: null };
  let change = 0;
  const mask = new Uint8Array(w * h);
  for (const t of sel) { change += Math.abs(t.dc - t.ds) / Math.max(t.ds, 1e-3); for (let yy = t.y; yy < t.y + TILE; yy++) mask.fill(1, yy * w + t.x, yy * w + t.x + TILE); }
  const esM = new Uint8Array(w * h), ecM = new Uint8Array(w * h);
  let nS = 0, nC = 0;
  for (let i = 0; i < w * h; i++) if (mask[i]) { if (edgesS[i]) { esM[i] = 1; nS++; } if (edgesC[i]) { ecM[i] = 1; nC++; } }
  const esD = dilate(esM, w, h, 1), ecD = dilate(ecM, w, h, 1);
  let tpC = 0, tpS = 0;
  for (let i = 0; i < w * h; i++) { if (ecM[i] && esD[i]) tpC++; if (esM[i] && ecD[i]) tpS++; }
  const prec = tpC / Math.max(1, nC), rec = tpS / Math.max(1, nS), f1 = 2 * prec * rec / Math.max(1e-9, prec + rec);
  return { text_tiles: sel.length, edge_change: round(change / sel.length, 4), edge_f1: round(f1, 4) };
}
/** The scorer's region_metrics; null for an empty region. */
function regionMetrics(frame: Frame, region: Uint8Array): IdentityRegionMetrics | null {
  let n = 0;
  for (let i = 0; i < region.length; i++) n += region[i]!;
  if (!n) return null;
  const values = new Float32Array(n), { labS, labC, de, ssim } = frame;
  let k = 0, gt5 = 0, dL = 0, da = 0, db = 0, ss = 0;
  for (let i = 0; i < region.length; i++) {
    if (!region[i]) continue;
    const v = de[i]!;
    values[k++] = v; if (v > 5) gt5++;
    dL += labC[i * 3]! - labS[i * 3]!; da += labC[i * 3 + 1]! - labS[i * 3 + 1]!; db += labC[i * 3 + 2]! - labS[i * 3 + 2]!; ss += ssim[i]!;
  }
  values.sort();
  return { px: n, de_median: round(sortedPercentile(values, 50), 3), de_p95: round(sortedPercentile(values, 95), 3), de_frac_gt5: round(gt5 / n, 4), dL: round(dL / n, 3), da: round(da / n, 3), db: round(db / n, 3), ssim: round(ss / n, 4), ...textProxy(frame, region) };
}

const PRODUCT_BG_REPLACED_MIN_EXTERIOR_FRAC = 0.40;
const PRODUCT_BG_REPLACED_DE_MIN = 15.0;
const PRODUCT_OCCLUDER_MIN_DE = 12.0;
const PRODUCT_OCCLUDER_MAX_CAND_DIST = 14.0;
const PRODUCT_OCCLUDER_CONVERGE_RATIO = 0.60;
const PRODUCT_OCCLUDER_MAX_FRAC = 0.45;
const PRODUCT_OCCLUDER_MAX_REGION_MEDIAN_DE = 10.0;

/** Fraction of pixels outside `productUnion` whose blurred CIEDE2000 delta is at least 15 (detects background isolation). */
function exteriorChangedFraction(de: Float32Array, productUnion: Uint8Array | null): number {
  let total = 0, changed = 0;
  for (let i = 0; i < de.length; i++) {
    if (productUnion && productUnion[i]) continue;
    total++;
    if (de[i]! >= PRODUCT_BG_REPLACED_DE_MIN) changed++;
  }
  return total >= 64 ? changed / total : 0;
}

/**
 * During background isolation, excludes foreground occluder pixels (such as stands, chairs or props overlapping a
 * product's silhouette in the source) that were cleanly replaced with reconstructed product surface: they must change
 * strongly from source, converge close to the unoccluded product appearance, and connect to the product mask's outer
 * boundary. Whole-product shifts, hue drift, smears or interior detail damage never converge toward the unoccluded
 * product from the boundary and stay protected.
 */
function filterOccludedProductPixels(frame: Frame, region: Uint8Array): Uint8Array {
  const { w, h, labS, labC, de } = frame;
  const totalPx = w * h;
  let n = 0;
  for (let i = 0; i < totalPx; i++) if (region[i]) n++;
  if (n < IDENTITY_GATE_MIN_PROTECTED_PRODUCT_PX) return region;
  const allDe = new Float32Array(n);
  let faithfulCount = 0;
  for (let i = 0, k = 0; i < totalPx; i++) {
    if (!region[i]) continue;
    const v = de[i]!;
    allDe[k++] = v;
    if (v <= PRODUCT_OCCLUDER_MAX_REGION_MEDIAN_DE) faithfulCount++;
  }
  allDe.sort();
  if (sortedPercentile(allDe, 50) >= PRODUCT_OCCLUDER_MAX_REGION_MEDIAN_DE || faithfulCount < n * 0.5) return region;

  const fL = new Float32Array(faithfulCount), fA = new Float32Array(faithfulCount), fB = new Float32Array(faithfulCount);
  for (let i = 0, k = 0; i < totalPx; i++) {
    if (!region[i] || de[i]! > PRODUCT_OCCLUDER_MAX_REGION_MEDIAN_DE) continue;
    fL[k] = labS[i * 3]!; fA[k] = labS[i * 3 + 1]!; fB[k] = labS[i * 3 + 2]!;
    k++;
  }
  fL.sort(); fA.sort(); fB.sort();
  const prodL = sortedPercentile(fL, 50), prodA = sortedPercentile(fA, 50), prodB = sortedPercentile(fB, 50);

  const candOccl = new Uint8Array(totalPx);
  let candCount = 0;
  for (let i = 0; i < totalPx; i++) {
    if (!region[i] || de[i]! < PRODUCT_OCCLUDER_MIN_DE) continue;
    const dCand = ciede2000(labC[i * 3]!, labC[i * 3 + 1]!, labC[i * 3 + 2]!, prodL, prodA, prodB);
    if (dCand > PRODUCT_OCCLUDER_MAX_CAND_DIST) continue;
    const dSrc = ciede2000(labS[i * 3]!, labS[i * 3 + 1]!, labS[i * 3 + 2]!, prodL, prodA, prodB);
    if (dCand < PRODUCT_OCCLUDER_CONVERGE_RATIO * dSrc) {
      candOccl[i] = 1;
      candCount++;
    }
  }
  if (candCount === 0) return region;

  // Keep only candidate-occluded pixels connected to the product region's outer silhouette boundary (2 px margin).
  const boundary = new Uint8Array(totalPx);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      if (!region[i]) continue;
      if (x === 0 || x === w - 1 || y === 0 || y === h - 1
        || !region[i - 1] || !region[i + 1] || !region[i - w] || !region[i + w]) {
        boundary[i] = 1;
      }
    }
  }
  const edgeSeed = dilate(boundary, w, h, 2);
  const visited = new Uint8Array(totalPx);
  const queue: number[] = [];
  for (let i = 0; i < totalPx; i++) {
    if (candOccl[i] && edgeSeed[i]) { visited[i] = 1; queue.push(i); }
  }
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++]!, cx = cur % w, cy = (cur - cx) / w;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = cy + dy;
      if (ny < 0 || ny >= h) continue;
      const nRow = ny * w;
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx;
        if (nx < 0 || nx >= w) continue;
        const j = nRow + nx;
        if (candOccl[j] && !visited[j]) { visited[j] = 1; queue.push(j); }
      }
    }
  }
  const occlCount = queue.length;
  if (occlCount === 0 || occlCount > n * PRODUCT_OCCLUDER_MAX_FRAC || n - occlCount < IDENTITY_GATE_MIN_PROTECTED_PRODUCT_PX) {
    return region;
  }
  const out = new Uint8Array(totalPx);
  for (let i = 0; i < totalPx; i++) if (region[i] && !visited[i]) out[i] = 1;
  return out;
}

/**
 * Returns true when `product-hue` fails on `effectiveRegion`. Coloured products always keep the strict
 * `productHueDeP95` cap; during background isolation, genuinely achromatic (white/neutral-grey) products tolerate
 * bounded studio-lighting luminance lift while still blocking any chromatic tinting, geometry shift, or washout.
 */
function productHueFailed(
  frame: Frame,
  effectiveRegion: Uint8Array,
  products: IdentityRegionMetrics,
  backgroundReplaced: boolean,
  thresholds: IdentityGateThresholds,
): boolean {
  if (products.de_p95 < thresholds.productHueDeP95) return false;
  if (!backgroundReplaced) return true;
  if (products.de_p95 >= thresholds.productHueAchromaticDeP95
    || products.de_median >= thresholds.productHueAchromaticMaxDeMedian
    || products.ssim < thresholds.productHueAchromaticMinSsim) {
    return true;
  }
  const { labS, labC } = frame;
  const n = products.px;
  const srcC = new Float32Array(n), candC = new Float32Array(n), abDelta = new Float32Array(n);
  for (let i = 0, k = 0; i < effectiveRegion.length; i++) {
    if (!effectiveRegion[i]) continue;
    const sa = labS[i * 3 + 1]!, sb = labS[i * 3 + 2]!;
    const ca = labC[i * 3 + 1]!, cb = labC[i * 3 + 2]!;
    srcC[k] = Math.hypot(sa, sb);
    candC[k] = Math.hypot(ca, cb);
    abDelta[k] = Math.hypot(ca - sa, cb - sb);
    k++;
  }
  srcC.sort(); candC.sort(); abDelta.sort();
  const srcCMed = sortedPercentile(srcC, 50);
  const srcCP90 = sortedPercentile(srcC, 90);
  const candCMed = sortedPercentile(candC, 50);
  const abP95 = sortedPercentile(abDelta, 95);
  return !(srcCMed <= thresholds.productHueAchromaticMaxSrcChroma
    && srcCP90 <= 8.0
    && candCMed <= thresholds.productHueAchromaticMaxCandChroma
    && abP95 < thresholds.productHueDeP95);
}

function unionMask(masks: readonly Uint8Array[], pixels: number): Uint8Array | null {
  if (!masks.length) return null;
  const out = new Uint8Array(pixels);
  for (const mask of masks) { const binary = toBinary(mask, pixels); for (let i = 0; i < pixels; i++) if (binary[i]) out[i] = 1; }
  return out;
}
const isRGBA = (buffer: unknown, pixels: number) => buffer instanceof Uint8Array && buffer.length === pixels * 4;

function wrapAngle180(deg: number): number {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (d < -180) d += 360;
  return Math.abs(d);
}

/** Solves A (dim x dim) * X (dim x cols) = B (dim x cols) via Gaussian elimination with partial pivoting; returns null if singular. */
function solveLinearMulti(A: Float64Array, B: Float64Array, dim: number, cols: number): Float64Array | null {
  const stride = dim + cols;
  const m = new Float64Array(dim * stride);
  for (let r = 0; r < dim; r++) {
    for (let c = 0; c < dim; c++) m[r * stride + c] = A[r * dim + c]!;
    for (let c = 0; c < cols; c++) m[r * stride + dim + c] = B[r * cols + c]!;
  }
  for (let col = 0; col < dim; col++) {
    let pivot = col, best = Math.abs(m[col * stride + col]!);
    for (let r = col + 1; r < dim; r++) {
      const v = Math.abs(m[r * stride + col]!);
      if (v > best) { best = v; pivot = r; }
    }
    if (!(best > 1e-12)) return null;
    if (pivot !== col) {
      for (let c = col; c < stride; c++) {
        const tmp = m[col * stride + c]!; m[col * stride + c] = m[pivot * stride + c]!; m[pivot * stride + c] = tmp;
      }
    }
    const inv = 1 / m[col * stride + col]!;
    for (let c = col; c < stride; c++) m[col * stride + c]! *= inv;
    for (let r = 0; r < dim; r++) {
      if (r === col) continue;
      const f = m[r * stride + col]!;
      if (f === 0) continue;
      for (let c = col; c < stride; c++) m[r * stride + c]! -= f * m[col * stride + c]!;
    }
  }
  const out = new Float64Array(dim * cols);
  for (let r = 0; r < dim; r++) for (let c = 0; c < cols; c++) out[r * cols + c] = m[r * stride + dim + c]!;
  return out;
}

/** True when nearly every pixel in the given sample pool of `rgba` is achromatic (R ≈ G ≈ B). */
function areSamplesAchromatic(rgba: Uint8Array, indices: readonly number[]): boolean {
  if (indices.length === 0) return false;
  let tinted = 0;
  for (let k = 0; k < indices.length; k++) {
    const p = indices[k]! * 4;
    const r = rgba[p]!, g = rgba[p + 1]!, b = rgba[p + 2]!;
    if (Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b)) > 2) tinted++;
  }
  return tinted / indices.length <= 0.01;
}

/** True when nearly every sampled pixel inside a person's mask in `rgba` is achromatic (R ≈ G ≈ B). */
function isPersonAchromatic(rgba: Uint8Array, w: number, personMask: Uint8Array, bbox: PersonBBox): boolean {
  const step = Math.max(1, Math.floor(Math.sqrt(bbox.count / 1024)));
  let total = 0, tinted = 0;
  for (let y = bbox.minY; y <= bbox.maxY; y += step) {
    const row = y * w;
    for (let x = bbox.minX; x <= bbox.maxX; x += step) {
      const i = row + x;
      if (!personMask[i]) continue;
      const p = i * 4;
      const r = rgba[p]!, g = rgba[p + 1]!, b = rgba[p + 2]!;
      total++;
      if (Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b)) > 2) tinted++;
    }
  }
  return total > 0 && tinted / total <= 0.01;
}

/** Euclidean distance in Lab from point P to line segment [A, B]. */
function distToSegment3(p0: number, p1: number, p2: number, a0: number, a1: number, a2: number, b0: number, b1: number, b2: number): number {
  const ab0 = b0 - a0, ab1 = b1 - a1, ab2 = b2 - a2;
  const len2 = ab0 * ab0 + ab1 * ab1 + ab2 * ab2;
  const t = len2 > 1e-9 ? Math.max(0, Math.min(1, ((p0 - a0) * ab0 + (p1 - a1) * ab1 + (p2 - a2) * ab2) / len2)) : 0;
  return Math.hypot(p0 - (a0 + t * ab0), p1 - (a1 + t * ab1), p2 - (a2 + t * ab2));
}

interface PersonBBox { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number; readonly count: number }

function maskBBox(mask: Uint8Array, w: number, h: number): PersonBBox {
  let minX = w, maxX = -1, minY = h, maxY = -1, count = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (!mask[row + x]) continue;
      count++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { minX, maxX, minY, maxY, count };
}

function isSmallPersonBBox(bbox: PersonBBox): boolean {
  const bboxW = bbox.maxX - bbox.minX + 1;
  const bboxH = bbox.maxY - bbox.minY + 1;
  return Math.max(bboxW, bboxH) < IDENTITY_GATE_SMALL_PERSON_MAX_LONG_EDGE
    || Math.min(bboxW, bboxH) < IDENTITY_GATE_SMALL_PERSON_MIN_SHORT_EDGE;
}

interface GlobalSurroundingsContext {
  readonly source: Uint8Array;
  readonly candidate: Uint8Array;
  readonly w: number;
  readonly h: number;
  readonly allPeopleRaw: Uint8Array;
  readonly allPeopleDilated: Uint8Array;
  readonly targetExcluded: Uint8Array | null;
  readonly nativeW: number;
  readonly nativeH: number;
  readonly cropOffsetX: number;
  readonly cropOffsetY: number;
}

type SurroundingsFitOutcome =
  | { readonly kind: 'model'; readonly expectedCrop: Uint8Array; readonly cropX0: number; readonly cropY0: number; readonly cropW: number; readonly cropH: number; readonly isRegional: boolean }
  | { readonly kind: 'identity' }
  | { readonly kind: 'no-reference' };

interface LocalFieldModel {
  readonly dim: number;
  readonly theta: Float64Array;
  readonly mode: 'rgb-spatial' | 'rgb-uniform' | 'gray-spatial' | 'gray-uniform';
  readonly lumaWeights: readonly [number, number, number];
  readonly cx: number;
  readonly cy: number;
  readonly invSx: number;
  readonly invSy: number;
}

// ── 3. Local surroundings field ────────────────────────────────────────

function evalLocalFieldPixel(model: LocalFieldModel, r: number, g: number, b: number, x: number, y: number, out: Float64Array): void {
  const s0 = r / 255, s1 = g / 255, s2 = b / 255;
  const th = model.theta;
  if (model.mode === 'rgb-uniform') {
    out[0] = Math.max(0, Math.min(1, s0 * th[0]! + s1 * th[3]! + s2 * th[6]! + th[9]!));
    out[1] = Math.max(0, Math.min(1, s0 * th[1]! + s1 * th[4]! + s2 * th[7]! + th[10]!));
    out[2] = Math.max(0, Math.min(1, s0 * th[2]! + s1 * th[5]! + s2 * th[8]! + th[11]!));
    return;
  }
  const u = (x - model.cx) * model.invSx;
  const v = (y - model.cy) * model.invSy;
  if (model.mode === 'rgb-spatial') {
    const u2 = u * u, uv = u * v, v2 = v * v;
    for (let c = 0; c < 3; c++) {
      const pred = s0 * th[0 * 3 + c]! + s1 * th[1 * 3 + c]! + s2 * th[2 * 3 + c]! + th[3 * 3 + c]!
        + u * th[4 * 3 + c]! + v * th[5 * 3 + c]! + u2 * th[6 * 3 + c]! + uv * th[7 * 3 + c]! + v2 * th[8 * 3 + c]!;
      out[c] = Math.max(0, Math.min(1, pred));
    }
    return;
  }
  const [wr, wg, wb] = model.lumaWeights;
  const lum = wr * s0 + wg * s1 + wb * s2;
  let pred = lum * th[0]! + th[1]!;
  if (model.mode === 'gray-spatial') {
    pred += u * th[2]! + v * th[3]! + (u * u) * th[4]! + (u * v) * th[5]! + (v * v) * th[6]!;
  }
  const clamped = Math.max(0, Math.min(1, pred));
  out[0] = clamped; out[1] = clamped; out[2] = clamped;
}

/** Fits an IRLS spatial+colour (9 features) or uniform colour (4 features) model to sampled pixels. */
function fitRgbField(
  source: Uint8Array,
  candidate: Uint8Array,
  w: number,
  sampleIndices: readonly number[],
  spatial: boolean,
  cx: number,
  cy: number,
  invSx: number,
  invSy: number,
): LocalFieldModel | null {
  const M = sampleIndices.length;
  if (M < 16) return null;
  const dim = spatial ? 9 : 4;
  const feat = new Float64Array(M * dim);
  const cyArr = new Float64Array(M * 3);
  for (let k = 0; k < M; k++) {
    const idx = sampleIndices[k]!, p = idx * 4;
    const x = idx % w, y = (idx - x) / w;
    const base = k * dim;
    feat[base] = source[p]! / 255;
    feat[base + 1] = source[p + 1]! / 255;
    feat[base + 2] = source[p + 2]! / 255;
    feat[base + 3] = 1;
    if (spatial) {
      const u = (x - cx) * invSx, v = (y - cy) * invSy;
      feat[base + 4] = u;
      feat[base + 5] = v;
      feat[base + 6] = u * u;
      feat[base + 7] = u * v;
      feat[base + 8] = v * v;
    }
    cyArr[k * 3] = candidate[p]! / 255;
    cyArr[k * 3 + 1] = candidate[p + 1]! / 255;
    cyArr[k * 3 + 2] = candidate[p + 2]! / 255;
  }

  const weights = new Float64Array(M).fill(1);
  const residuals = new Float64Array(M);
  const A = new Float64Array(dim * dim);
  const B = new Float64Array(dim * 3);
  let theta: Float64Array | null = null;

  for (let iter = 0; iter < 6; iter++) {
    A.fill(0); B.fill(0);
    let sw = 0;
    for (let k = 0; k < M; k++) {
      const wt = weights[k]!;
      sw += wt;
      const base = k * dim;
      const y0 = cyArr[k * 3]!, y1 = cyArr[k * 3 + 1]!, y2 = cyArr[k * 3 + 2]!;
      for (let r = 0; r < dim; r++) {
        const wfr = wt * feat[base + r]!;
        for (let c = r; c < dim; c++) A[r * dim + c]! += wfr * feat[base + c]!;
        B[r * 3]! += wfr * y0;
        B[r * 3 + 1]! += wfr * y1;
        B[r * 3 + 2]! += wfr * y2;
      }
    }
    for (let r = 0; r < dim; r++) for (let c = 0; c < r; c++) A[r * dim + c] = A[c * dim + r]!;
    // Gentle ridge toward identity on the colour matrix and toward zero on spatial polynomial terms so
    // rank-deficient rings (solid walls, partial frame borders) stay well-posed without distorting clean gradients/vignettes.
    const swScale = Math.max(1, sw);
    const rMat = 1e-5 * swScale, rBias = 1e-8 * swScale;
    A[0 * dim + 0]! += rMat; A[1 * dim + 1]! += rMat; A[2 * dim + 2]! += rMat; A[3 * dim + 3]! += rBias;
    B[0 * 3 + 0]! += rMat; B[1 * 3 + 1]! += rMat; B[2 * 3 + 2]! += rMat;
    if (spatial) {
      const rLin = 1e-4 * swScale, rQuad = 1e-3 * swScale;
      A[4 * dim + 4]! += rLin; A[5 * dim + 5]! += rLin;
      A[6 * dim + 6]! += rQuad; A[7 * dim + 7]! += rQuad; A[8 * dim + 8]! += rQuad;
    }
    const solved = solveLinearMulti(A, B, dim, 3);
    if (!solved) return null;
    theta = solved;

    for (let k = 0; k < M; k++) {
      const base = k * dim;
      let p0 = 0, p1 = 0, p2 = 0;
      for (let r = 0; r < dim; r++) {
        const fv = feat[base + r]!;
        p0 += fv * theta[r * 3]!;
        p1 += fv * theta[r * 3 + 1]!;
        p2 += fv * theta[r * 3 + 2]!;
      }
      p0 = Math.max(0, Math.min(1, p0));
      p1 = Math.max(0, Math.min(1, p1));
      p2 = Math.max(0, Math.min(1, p2));
      residuals[k] = Math.hypot((cyArr[k * 3]! - p0) * 255, (cyArr[k * 3 + 1]! - p1) * 255, (cyArr[k * 3 + 2]! - p2) * 255);
    }
    const med = sortedPercentile(Float64Array.from(residuals).sort(), 50);
    const scale = Math.max(1.5, 1.4826 * med);
    const inv2s = 1 / (2 * scale);
    for (let k = 0; k < M; k++) {
      const u = residuals[k]! * inv2s;
      weights[k] = 1 / (1 + u * u);
    }
  }
  if (!theta) return null;
  if (sortedPercentile(Float64Array.from(residuals).sort(), 90) > 10.0) return null;
  return {
    dim,
    theta,
    mode: spatial ? 'rgb-spatial' : 'rgb-uniform',
    lumaWeights: [0.2126, 0.7152, 0.0722],
    cx,
    cy,
    invSx,
    invSy,
  };
}

/**
 * Fits a monochrome grayscale projection (testing Rec.709 and Rec.601 luma) with optional spatial luminance variation
 * when the entire candidate image is achromatic and the surroundings ring is neutral grey (so the ring's 3x3 colour
 * subspace alone cannot distinguish grayscale from identity).
 */
function fitGrayField(
  source: Uint8Array,
  candidate: Uint8Array,
  w: number,
  sampleIndices: readonly number[],
  personSource: Uint8Array,
  personCandidate: Uint8Array,
  personW: number,
  personMask: Uint8Array,
  bbox: PersonBBox,
  spatial: boolean,
  cx: number,
  cy: number,
  invSx: number,
  invSy: number,
): LocalFieldModel | null {
  const M = sampleIndices.length;
  if (M < 16) return null;
  const dim = spatial ? 7 : 2;
  const standards: readonly (readonly [number, number, number])[] = [
    [0.2126, 0.7152, 0.0722],
    [0.299, 0.587, 0.114],
  ];
  let bestModel: LocalFieldModel | null = null;
  let bestPersonErr = Number.POSITIVE_INFINITY;

  for (const lw of standards) {
    const feat = new Float64Array(M * dim);
    const cyArr = new Float64Array(M);
    for (let k = 0; k < M; k++) {
      const idx = sampleIndices[k]!, p = idx * 4;
      const x = idx % w, y = (idx - x) / w;
      const base = k * dim;
      feat[base] = (lw[0] * source[p]! + lw[1] * source[p + 1]! + lw[2] * source[p + 2]!) / 255;
      feat[base + 1] = 1;
      if (spatial) {
        const u = (x - cx) * invSx, v = (y - cy) * invSy;
        feat[base + 2] = u;
        feat[base + 3] = v;
        feat[base + 4] = u * u;
        feat[base + 5] = u * v;
        feat[base + 6] = v * v;
      }
      cyArr[k] = (candidate[p]! + candidate[p + 1]! + candidate[p + 2]!) / (3 * 255);
    }
    const A = new Float64Array(dim * dim), B = new Float64Array(dim);
    for (let k = 0; k < M; k++) {
      const base = k * dim, yv = cyArr[k]!;
      for (let r = 0; r < dim; r++) {
        const fr = feat[base + r]!;
        for (let c = r; c < dim; c++) A[r * dim + c]! += fr * feat[base + c]!;
        B[r]! += fr * yv;
      }
    }
    for (let r = 0; r < dim; r++) for (let c = 0; c < r; c++) A[r * dim + c] = A[c * dim + r]!;
    const sw = Math.max(1, M);
    A[0]! += 1e-4 * sw; B[0]! += 1e-4 * sw;
    A[1 * dim + 1]! += 1e-8 * sw;
    if (spatial) {
      A[2 * dim + 2]! += 1e-4 * sw; A[3 * dim + 3]! += 1e-4 * sw;
      A[4 * dim + 4]! += 1e-3 * sw; A[5 * dim + 5]! += 1e-3 * sw; A[6 * dim + 6]! += 1e-3 * sw;
    }
    const theta = solveLinearMulti(A, B, dim, 1);
    if (!theta) continue;
    const residuals = new Float64Array(M);
    for (let k = 0; k < M; k++) {
      const base = k * dim;
      let pred = 0;
      for (let r = 0; r < dim; r++) pred += feat[base + r]! * theta[r]!;
      residuals[k] = Math.abs(cyArr[k]! - Math.max(0, Math.min(1, pred))) * 255 * Math.sqrt(3);
    }
    if (sortedPercentile(Float64Array.from(residuals).sort(), 90) > 10.0) continue;
    const model: LocalFieldModel = {
      dim,
      theta,
      mode: spatial ? 'gray-spatial' : 'gray-uniform',
      lumaWeights: lw,
      cx,
      cy,
      invSx,
      invSy,
    };
    // Pick the standard (Rec.709 vs Rec.601) that matches the person's luminance better.
    const tmp = new Float64Array(3);
    let errSum = 0, errN = 0;
    const step = Math.max(1, Math.floor(Math.sqrt(bbox.count / 500)));
    for (let y = bbox.minY; y <= bbox.maxY; y += step) {
      const row = y * personW;
      for (let x = bbox.minX; x <= bbox.maxX; x += step) {
        const i = row + x;
        if (!personMask[i]) continue;
        const p = i * 4;
        evalLocalFieldPixel(model, personSource[p]!, personSource[p + 1]!, personSource[p + 2]!, x, y, tmp);
        errSum += Math.abs(personCandidate[p]! - tmp[0]! * 255);
        errN++;
      }
    }
    const meanErr = errN > 0 ? errSum / errN : 0;
    if (meanErr < bestPersonErr) { bestPersonErr = meanErr; bestModel = model; }
  }
  return bestModel;
}

/**
 * Estimates a local smooth field of the edit from a ring of non-person, non-target pixels immediately surrounding
 * one person, extends it across the person's padded crop, and checks whether the edit was regional (the outside of
 * the ring disagrees with the local field). When no usable ring exists (person touches most of the frame edge or the
 * ring is all target), falls back to a uniform fit over whatever non-person, non-target pixels exist, or returns
 * 'no-reference' when none exist so the result is held rather than passed silently.
 */
function estimateLocalSurroundingsExpected(
  source: Uint8Array,
  candidate: Uint8Array,
  w: number,
  h: number,
  personMask: Uint8Array,
  bbox: PersonBBox,
  allPeopleDilated: Uint8Array,
  allPeopleRaw: Uint8Array,
  targetExcluded: Uint8Array | null,
  globalOutside?: GlobalSurroundingsContext,
): SurroundingsFitOutcome {
  const bboxW = bbox.maxX - bbox.minX + 1;
  const bboxH = bbox.maxY - bbox.minY + 1;
  const guardPx = Math.max(3, Math.min(6, Math.round(0.004 * Math.max(w, h))));
  const guardSq = guardPx * guardPx;
  const ringOuter = Math.max(24, Math.min(96, Math.round(0.30 * Math.max(bboxW, bboxH))));
  const ringOuterSq = ringOuter * ringOuter;
  const pad = Math.max(12, guardPx + 8);
  const cropX0 = Math.max(0, bbox.minX - pad);
  const cropY0 = Math.max(0, bbox.minY - pad);
  const cropX1 = Math.min(w, bbox.maxX + 1 + pad);
  const cropY1 = Math.min(h, bbox.maxY + 1 + pad);
  const cropW = cropX1 - cropX0;
  const cropH = cropY1 - cropY0;

  // Compute distance from this person inside the ring search box only (keeps work local to the person).
  const rx0 = Math.max(0, bbox.minX - ringOuter);
  const ry0 = Math.max(0, bbox.minY - ringOuter);
  const rx1 = Math.min(w, bbox.maxX + 1 + ringOuter);
  const ry1 = Math.min(h, bbox.maxY + 1 + ringOuter);
  const rw = rx1 - rx0, rh = ry1 - ry0;
  const thisPerson = new Uint8Array(rw * rh);
  for (let y = 0; y < rh; y++) {
    const srcRow = (ry0 + y) * w + rx0;
    const dstRow = y * rw;
    for (let x = 0; x < rw; x++) thisPerson[dstRow + x] = personMask[srcRow + x] ? 1 : 0;
  }
  // squaredDistanceTransform returns squared distance to the nearest nonzero pixel, so distance to this person.
  const distFromPersonSq = squaredDistanceTransform(thisPerson, rw, rh);

  const ringCandidates: number[] = [];
  for (let y = 0; y < rh; y++) {
    const fy = ry0 + y;
    const fRow = fy * w;
    const rRow = y * rw;
    for (let x = 0; x < rw; x++) {
      const d2 = distFromPersonSq[rRow + x]!;
      if (d2 <= guardSq || d2 > ringOuterSq) continue;
      const fi = fRow + rx0 + x;
      if (allPeopleDilated[fi] || (targetExcluded && targetExcluded[fi])) continue;
      ringCandidates.push(fi);
    }
  }

  const cx = (bbox.minX + bbox.maxX) * 0.5;
  const cy = (bbox.minY + bbox.maxY) * 0.5;
  const invSx = 1 / Math.max(1, bboxW * 0.5);
  const invSy = 1 / Math.max(1, bboxH * 0.5);

  const pickSamples = (
    srcBuf: Uint8Array,
    candBuf: Uint8Array,
    pool: readonly number[],
    maxSamples: number,
  ): { all: number[]; unclipped: number[]; p95Diff: number; p95Chroma: number } => {
    const step = Math.max(1, Math.floor(pool.length / maxSamples));
    const all: number[] = [], unclipped: number[] = [], diffs: number[] = [], chromas: number[] = [];
    for (let k = 0; k < pool.length; k += step) {
      const i = pool[k]!, p = i * 4;
      const sr = srcBuf[p]!, sg = srcBuf[p + 1]!, sb = srcBuf[p + 2]!;
      const cr = candBuf[p]!, cg = candBuf[p + 1]!, cb = candBuf[p + 2]!;
      all.push(i);
      if (cr > 2 && cg > 2 && cb > 2 && cr < 253 && cg < 253 && cb < 253) unclipped.push(i);
      diffs.push(Math.max(Math.abs(cr - sr), Math.abs(cg - sg), Math.abs(cb - sb)));
      chromas.push(Math.max(Math.abs(sr - sg), Math.abs(sg - sb), Math.abs(sr - sb)));
    }
    const p95Diff = diffs.length > 0 ? sortedPercentile(Float64Array.from(diffs).sort(), 95) : 0;
    const p95Chroma = chromas.length > 0 ? sortedPercentile(Float64Array.from(chromas).sort(), 95) : 0;
    return { all, unclipped, p95Diff, p95Chroma };
  };

  let model: LocalFieldModel | null = null;
  let usedLocalRing = false;

  const tryFit = (srcBuf: Uint8Array, candBuf: Uint8Array, fitW: number, pool: readonly number[], spatial: boolean): LocalFieldModel | null => {
    const { all, unclipped, p95Diff, p95Chroma } = pickSamples(srcBuf, candBuf, pool, 2500);
    const fitPool = unclipped.length >= (spatial ? 128 : 64) ? unclipped : all;
    let fitted: LocalFieldModel | null = null;
    if (p95Diff >= 0.5) {
      fitted = fitRgbField(srcBuf, candBuf, fitW, fitPool, spatial, cx, cy, invSx, invSy);
    }
    // When both this person's candidate pixels and their sampled surroundings are pure monochrome (covers both
    // whole-photo grayscale on a neutral wall and regional grayscale around a person against a low-chroma wall),
    // rank-deficient chroma + identity ridge can leave small residual tint in fitRgbField; test grayscale luma fit.
    const locallyAchromatic = areSamplesAchromatic(candBuf, all) && isPersonAchromatic(candidate, w, personMask, bbox);
    if (locallyAchromatic) {
      const rgbIsChromatic = fitted === null || (() => {
        const tmp = new Float64Array(3);
        const step = Math.max(1, Math.floor(Math.sqrt(bbox.count / 256)));
        for (let y = bbox.minY; y <= bbox.maxY; y += step) {
          const row = y * w;
          for (let x = bbox.minX; x <= bbox.maxX; x += step) {
            if (!personMask[row + x]) continue;
            const p = (row + x) * 4;
            evalLocalFieldPixel(fitted!, source[p]!, source[p + 1]!, source[p + 2]!, x, y, tmp);
            const r = tmp[0]! * 255, g = tmp[1]! * 255, b = tmp[2]! * 255;
            if (Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b)) > 3) return true;
          }
        }
        return false;
      })();
      if (rgbIsChromatic && (p95Diff >= 0.5 || p95Chroma < 3)) {
        const grayModel = fitGrayField(srcBuf, candBuf, fitW, fitPool, source, candidate, w, personMask, bbox, spatial, cx, cy, invSx, invSy);
        if (grayModel) return grayModel;
      }
    }
    return fitted;
  };

  if (ringCandidates.length >= 128) {
    usedLocalRing = true;
    model = tryFit(source, candidate, w, ringCandidates, true);
  } else {
    // No usable ring exists (person touches most of the frame edge, or the ring is all target):
    // fall back to a uniform transform derived from whatever non-person, non-target pixels exist.
    const fbSrc = globalOutside ? globalOutside.source : source;
    const fbCand = globalOutside ? globalOutside.candidate : candidate;
    const fbW = globalOutside ? globalOutside.w : w;
    const fbH = globalOutside ? globalOutside.h : h;
    const fbPeople = globalOutside ? globalOutside.allPeopleRaw : allPeopleRaw;
    const fbTarget = globalOutside ? globalOutside.targetExcluded : targetExcluded;
    const fallbackPool: number[] = [];
    const N = fbW * fbH;
    for (let i = 0; i < N; i++) {
      if (fbPeople[i] || (fbTarget && fbTarget[i])) continue;
      fallbackPool.push(i);
    }
    if (fallbackPool.length === 0) return { kind: 'no-reference' };
    model = tryFit(fbSrc, fbCand, fbW, fallbackPool, false);
  }

  if (!model) return { kind: 'identity' };

  const expectedCrop = new Uint8Array(cropW * cropH * 4);
  const tmp = new Float64Array(3);
  for (let y = 0; y < cropH; y++) {
    const fy = cropY0 + y;
    const srcRow = fy * w + cropX0;
    const dstRow = y * cropW;
    for (let x = 0; x < cropW; x++) {
      const sp = (srcRow + x) * 4;
      const dp = (dstRow + x) * 4;
      evalLocalFieldPixel(model, source[sp]!, source[sp + 1]!, source[sp + 2]!, cropX0 + x, fy, tmp);
      expectedCrop[dp] = Math.max(0, Math.min(255, Math.round(tmp[0]! * 255)));
      expectedCrop[dp + 1] = Math.max(0, Math.min(255, Math.round(tmp[1]! * 255)));
      expectedCrop[dp + 2] = Math.max(0, Math.min(255, Math.round(tmp[2]! * 255)));
      expectedCrop[dp + 3] = source[sp + 3]!;
    }
  }

  // Detect whether the surroundings edit was regional rather than whole-photo: if non-person, non-target pixels
  // outside this person's local ring disagree with the fitted field, the person was edited together with their region.
  let isRegional = false;
  if (usedLocalRing) {
    const outSrc = globalOutside ? globalOutside.source : source;
    const outCand = globalOutside ? globalOutside.candidate : candidate;
    const outW = globalOutside ? globalOutside.w : w;
    const outH = globalOutside ? globalOutside.h : h;
    const outPeople = globalOutside ? globalOutside.allPeopleDilated : allPeopleDilated;
    const outTarget = globalOutside ? globalOutside.targetExcluded : targetExcluded;
    const stride = Math.max(1, Math.floor(Math.sqrt((outW * outH) / 4096)));
    let outsideN = 0, outsideMismatch = 0;
    for (let y = 0; y < outH; y += stride) {
      const row = y * outW;
      for (let x = 0; x < outW; x += stride) {
        const i = row + x;
        if (outPeople[i] || (outTarget && outTarget[i])) continue;
        const localX = globalOutside ? (x * globalOutside.nativeW / outW) - globalOutside.cropOffsetX : x;
        const localY = globalOutside ? (y * globalOutside.nativeH / outH) - globalOutside.cropOffsetY : y;
        const ix = Math.round(localX), iy = Math.round(localY);
        if (ix >= rx0 && ix < rx1 && iy >= ry0 && iy < ry1 && distFromPersonSq[(iy - ry0) * rw + (ix - rx0)]! <= ringOuterSq) continue;
        outsideN++;
        const p = i * 4;
        evalLocalFieldPixel(model, outSrc[p]!, outSrc[p + 1]!, outSrc[p + 2]!, localX, localY, tmp);
        const err = Math.hypot(outCand[p]! - tmp[0]! * 255, outCand[p + 1]! - tmp[1]! * 255, outCand[p + 2]! - tmp[2]! * 255);
        if (err > 12) outsideMismatch++;
      }
    }
    if (outsideN >= 32 && outsideMismatch / outsideN >= 0.03) isRegional = true;
  }

  return { kind: 'model', expectedCrop, cropX0, cropY0, cropW, cropH, isRegional };
}

interface PersonTileSummary {
  readonly abMax: number;
  readonly abP95: number;
  readonly hueMax: number;
  readonly chromaLossMax: number;
  readonly combinedMax: number;
  readonly toneTriggered: boolean;
  readonly greyTriggered: boolean;
}

// ── 4. Per-person safety checks ────────────────────────────────────────

/**
 * Measures colour shift locally over 50%-overlapping tiles across the entire person interior using one strict budget,
 * so localized damage (half a face, rotated pose, raised arms, greyed hand) is never diluted or placed in a looser band.
 */
function measurePersonTiles(
  labRef: Float32Array,
  labCand: Float32Array,
  interior: Uint8Array,
  w: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  tileSize: number,
  tAb: number,
  tHue: number,
  tChromaLoss: number,
): PersonTileSummary {
  const stride = Math.max(4, tileSize >> 1);
  const minPx = Math.max(24, Math.ceil(0.5 * tileSize * tileSize));
  const abList: number[] = [];
  let abMax = 0, hueMax = 0, chromaLossMax = 0, combinedMax = 0;
  let toneTriggered = false, greyTriggered = false;

  const evalBox = (bx0: number, by0: number, bx1: number, by1: number, requiredPx: number): boolean => {
    let n = 0, abSum = 0, csSum = 0, ccSum = 0, chromN = 0, asSum = 0, bsSum = 0, acSum = 0, bcSum = 0;
    for (let y = by0; y < by1; y++) {
      const row = y * w;
      for (let x = bx0; x < bx1; x++) {
        const i = row + x;
        if (!interior[i]) continue;
        n++;
        const as = labRef[i * 3 + 1]!, bs = labRef[i * 3 + 2]!;
        const ac = labCand[i * 3 + 1]!, bc = labCand[i * 3 + 2]!;
        abSum += Math.hypot(ac - as, bc - bs);
        const cs = Math.hypot(as, bs), cc = Math.hypot(ac, bc);
        if (cs >= 8) { csSum += cs; ccSum += cc; chromN++; }
        asSum += as; bsSum += bs; acSum += ac; bcSum += bc;
      }
    }
    if (n < requiredPx) return false;
    const ab = abSum / n;
    const meanAs = asSum / n, meanBs = bsSum / n, meanAc = acSum / n, meanBc = bcSum / n;
    const hue = Math.hypot(meanAs, meanBs) >= 8 && Math.hypot(meanAc, meanBc) >= 4
      ? wrapAngle180((Math.atan2(meanBc, meanAc) - Math.atan2(meanBs, meanAs)) * (180 / Math.PI))
      : 0;
    // Require a meaningful share of chromatic pixels in the tile so 1-2 borderline pixels in a neutral/black tile
    // cannot amplify sub-1-Lab quantization noise into a false chroma-loss alarm.
    const minChromPx = Math.max(8, Math.ceil(0.15 * n));
    const chromaLoss = chromN >= minChromPx && csSum > 1e-6 ? Math.max(0, (csSum - ccSum) / csSum) : 0;
    const combined = Math.hypot(ab / tAb, hue / tHue, chromaLoss / tChromaLoss);
    abList.push(ab);
    if (ab > abMax) abMax = ab;
    if (hue > hueMax) hueMax = hue;
    if (chromaLoss > chromaLossMax) chromaLossMax = chromaLoss;
    if (combined > combinedMax) combinedMax = combined;
    if (ab >= tAb || hue >= tHue || (combined >= 1.0 && Math.max(ab / tAb, hue / tHue) >= 0.5)) toneTriggered = true;
    if (chromaLoss >= tChromaLoss || (combined >= 1.0 && chromaLoss / tChromaLoss >= 0.5)) greyTriggered = true;
    return true;
  };

  for (let ty = y0; ty < y1; ty += stride) {
    const ty1 = Math.min(y1, ty + tileSize);
    for (let tx = x0; tx < x1; tx += stride) {
      const tx1 = Math.min(x1, tx + tileSize);
      evalBox(tx, ty, tx1, ty1, minPx);
    }
  }
  if (abList.length === 0) evalBox(x0, y0, x1, y1, 1);
  const abP95 = abList.length > 0 ? sortedPercentile(Float64Array.from(abList).sort(), 95) : 0;
  return { abMax, abP95, hueMax, chromaLossMax, combinedMax, toneTriggered, greyTriggered };
}

/**
 * Evaluates local structural fidelity (SSIM and Canny edge F1) over overlapping tiles across the entire person
 * interior so shifted facial or body structure is caught regardless of pose, rotation, or framing.
 */
function measureStructureTiles(
  ssim: Float64Array,
  edgesS: Uint8Array,
  edgesC: Uint8Array,
  structMask: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  tileSize: number,
): { worstSsim: number | null; worstEdgeF1: number | null } {
  const bw = x1 - x0, bh = y1 - y0;
  const esSub = sliceU8(edgesS, w, x0, y0, bw, bh);
  const ecSub = sliceU8(edgesC, w, x0, y0, bw, bh);
  const esDil = dilate(esSub, bw, bh, 1);
  const ecDil = dilate(ecSub, bw, bh, 1);
  const stride = Math.max(8, tileSize >> 1);
  const minPx = Math.max(64, Math.ceil(0.5 * tileSize * tileSize));
  let worstSsim: number | null = null;
  let worstEdgeF1: number | null = null;
  let anyTile = false;

  const evalBox = (bx0: number, by0: number, bx1: number, by1: number, requiredPx: number) => {
    let n = 0, ssimSum = 0, nS = 0, nC = 0, tpS = 0, tpC = 0;
    for (let y = by0; y < by1; y++) {
      const row = y * w;
      const subRow = (y - y0) * bw;
      for (let x = bx0; x < bx1; x++) {
        const i = row + x;
        if (!structMask[i]) continue;
        n++;
        ssimSum += ssim[i]!;
        const si = subRow + (x - x0);
        if (esSub[si]) { nS++; if (ecDil[si]) tpS++; }
        if (ecSub[si]) { nC++; if (esDil[si]) tpC++; }
      }
    }
    if (n < requiredPx) return;
    anyTile = true;
    const meanSsim = ssimSum / n;
    if (worstSsim === null || meanSsim < worstSsim) worstSsim = meanSsim;
    if (nS >= 16) {
      const prec = tpC / Math.max(1, nC), rec = tpS / Math.max(1, nS);
      const f1 = (2 * prec * rec) / Math.max(1e-9, prec + rec);
      if (worstEdgeF1 === null || f1 < worstEdgeF1) worstEdgeF1 = f1;
    }
  };

  for (let ty = y0; ty < y1; ty += stride) {
    const ty1 = Math.min(y1, ty + tileSize);
    for (let tx = x0; tx < x1; tx += stride) {
      const tx1 = Math.min(x1, tx + tileSize);
      evalBox(tx, ty, tx1, ty1, minPx);
    }
  }
  if (!anyTile) evalBox(x0, y0, x1, y1, 64);
  void h;
  return { worstSsim, worstEdgeF1 };
}

/** Computes unblurred mean Lab of local background (!mask) and local deep interior (mask && distSq > deepSq) around (cx, cy). */
function localEdgeContext(
  rgbaS: Uint8Array,
  rgbaC: Uint8Array,
  mask: Uint8Array,
  distAt: (x: number, y: number) => number,
  w: number,
  h: number,
  cx: number,
  cy: number,
  bgRadius: number,
  intRadius: number,
  deepSq: number,
  fallbackDeepSq: number,
  outBg: Float64Array,
  outInt: Float64Array,
): { hasBg: boolean; hasInt: boolean } {
  const tmp = new Float64Array(3);
  let bgN = 0, bgL = 0, bgA = 0, bgB = 0;
  const bx0 = Math.max(0, cx - bgRadius), bx1 = Math.min(w - 1, cx + bgRadius);
  const by0 = Math.max(0, cy - bgRadius), by1 = Math.min(h - 1, cy + bgRadius);
  for (let y = by0; y <= by1; y++) {
    const row = y * w;
    for (let x = bx0; x <= bx1; x++) {
      const j = row + x;
      if (mask[j]) continue;
      const p = j * 4;
      rgbToLabPixel(rgbaC[p]!, rgbaC[p + 1]!, rgbaC[p + 2]!, tmp);
      bgN++;
      bgL += tmp[0]!; bgA += tmp[1]!; bgB += tmp[2]!;
    }
  }
  if (bgN > 0) { outBg[0] = bgL / bgN; outBg[1] = bgA / bgN; outBg[2] = bgB / bgN; }

  let intN = 0, intL = 0, intA = 0, intB = 0;
  let fbN = 0, fbL = 0, fbA = 0, fbB = 0;
  const ix0 = Math.max(0, cx - intRadius), ix1 = Math.min(w - 1, cx + intRadius);
  const iy0 = Math.max(0, cy - intRadius), iy1 = Math.min(h - 1, cy + intRadius);
  for (let y = iy0; y <= iy1; y++) {
    const row = y * w;
    for (let x = ix0; x <= ix1; x++) {
      const j = row + x;
      if (!mask[j]) continue;
      const d2 = distAt(x, y);
      if (d2 > deepSq) {
        const p = j * 4;
        rgbToLabPixel(rgbaS[p]!, rgbaS[p + 1]!, rgbaS[p + 2]!, tmp);
        intN++; intL += tmp[0]!; intA += tmp[1]!; intB += tmp[2]!;
      } else if (d2 > fallbackDeepSq) {
        const p = j * 4;
        rgbToLabPixel(rgbaS[p]!, rgbaS[p + 1]!, rgbaS[p + 2]!, tmp);
        fbN++; fbL += tmp[0]!; fbA += tmp[1]!; fbB += tmp[2]!;
      }
    }
  }
  if (intN > 0) { outInt[0] = intL / intN; outInt[1] = intA / intN; outInt[2] = intB / intN; }
  else if (fbN > 0) { outInt[0] = fbL / fbN; outInt[1] = fbA / fbN; outInt[2] = fbB / fbN; intN = fbN; }
  return { hasBg: bgN > 0, hasInt: intN > 0 };
}

interface PersonSafetyInternalResult {
  readonly metrics: IdentityPersonSafetyMetrics;
  readonly matteRimCleared: Uint8Array | null;
}

/**
 * Evaluates per-person safety uniformly across the entire person region (every interior pixel, regardless of
 * complexion, pose, rotation, greyscale or scene tint): strict local tile grids with combined perceptual budgets,
 * interior shift-seam detection, outer edge-band direction/magnitude/brightening checks (with matte-rim restoration
 * allowance), inner edge-band smear past nominal defringe width, and local tile structure fidelity.
 */
function evaluatePersonSafety(
  frame: Frame,
  personInstances: readonly IdentityInstance[],
  thresholds: IdentityGateThresholds,
  surroundingsTransformApplied: boolean,
): PersonSafetyInternalResult {
  const { w, h, rgbaS, rgbaC, labS, labC, ssim, edgesS, edgesC } = frame, N = w * h;
  const nominalPx = thresholds.personEdgeBandNominalPx;
  const nominalSq = nominalPx * nominalPx;
  const interiorErodePx = nominalPx + 2;
  const interiorSq = interiorErodePx * interiorErodePx;
  const maxBandSq = thresholds.personEdgeBandMaxPx * thresholds.personEdgeBandMaxPx;
  const structEdgeErodeSq = (nominalPx + 1) * (nominalPx + 1);
  const matteBandMaxPx = Math.max(6, nominalPx + 4);
  const matteBandMaxSq = matteBandMaxPx * matteBandMaxPx;
  const matteDeepSq = (matteBandMaxPx + 1) * (matteBandMaxPx + 1);
  let totalPersonPx = 0;
  let worstAb = 0, worstHue = 0, worstChromaLoss = 0;
  let worstTileAbP95 = 0, worstTileAbMax = 0, worstCombined = 0;
  let worstSeamP98 = 0, seamTriggered = false;
  let toneTriggered = false, greyTriggered = false, smallDeTriggered = false;
  let worstEdgeDeP95 = 0, worstEdgeExcessP95 = 0, worstEdgeSevereFrac = 0;
  let worstOuterDamagedFrac = 0, outerEdgeDamaged = false;
  let worstStructureSsim: number | null = null, worstStructureEdgeF1: number | null = null;
  let matteRimClearedUnion: Uint8Array | null = null;
  const notes: string[] = [];
  const bgBuf = new Float64Array(3), intBuf = new Float64Array(3);

  for (const instance of personInstances) {
    const mask = toBinary(instance.mask, N);
    const bbox = maskBBox(mask, w, h);
    if (bbox.count === 0) continue;
    const { minX, maxX, minY, maxY } = bbox;
    const bboxW = maxX - minX + 1;
    const bboxH = maxY - minY + 1;

    // Distance transform on the person's own padded bbox (1 px border of outside) so cost scales with the person, not the frame.
    const dx0 = Math.max(0, minX - 1), dy0 = Math.max(0, minY - 1);
    const dx1 = Math.min(w, maxX + 2), dy1 = Math.min(h, maxY + 2);
    const dw = dx1 - dx0, dh = dy1 - dy0;
    const outsideSub = new Uint8Array(dw * dh);
    for (let y = 0; y < dh; y++) {
      const fRow = (dy0 + y) * w + dx0;
      const sRow = y * dw;
      for (let x = 0; x < dw; x++) outsideSub[sRow + x] = mask[fRow + x] ? 0 : 1;
    }
    const distSqSub = squaredDistanceTransform(outsideSub, dw, dh);
    const distAt = (x: number, y: number) => distSqSub[(y - dy0) * dw + (x - dx0)]!;

    let deepInteriorCount = 0;
    for (let y = minY; y <= maxY && deepInteriorCount < 32; y++) {
      const row = y * w;
      for (let x = minX; x <= maxX && deepInteriorCount < 32; x++) {
        if (mask[row + x] && distAt(x, y) > interiorSq) deepInteriorCount++;
      }
    }
    const isSmallPerson = isSmallPersonBBox(bbox) || deepInteriorCount < 32;
    if (isSmallPerson) {
      const smallNote = 'Small person region checked without erosion using overall relative colour shift.';
      if (!notes.includes(smallNote)) notes.push(smallNote);
      // Measure unblurred native pixels inside the uneroded mask so sigma-1 Gaussian blur across the silhouette
      // boundary cannot bleed unchanged background into a narrow small person and dilute real colour shifts.
      const pixLab = new Float64Array(6);
      const deVals = new Float32Array(bbox.count);
      let sN = 0, sAbSum = 0, sCsSum = 0, sCcSum = 0, sChromN = 0, sAsSum = 0, sBsSum = 0, sAcSum = 0, sBcSum = 0;
      for (let y = minY; y <= maxY; y++) {
        const row = y * w;
        for (let x = minX; x <= maxX; x++) {
          const i = row + x;
          if (!mask[i]) continue;
          const p = i * 4;
          rgbToLabPixel(rgbaS[p]!, rgbaS[p + 1]!, rgbaS[p + 2]!, pixLab, 0);
          rgbToLabPixel(rgbaC[p]!, rgbaC[p + 1]!, rgbaC[p + 2]!, pixLab, 3);
          const ls = pixLab[0]!, as = pixLab[1]!, bs = pixLab[2]!;
          const lc = pixLab[3]!, ac = pixLab[4]!, bc = pixLab[5]!;
          const dab = Math.hypot(ac - as, bc - bs);
          const cs = Math.hypot(as, bs), cc = Math.hypot(ac, bc);
          deVals[sN] = ciede2000(ls, as, bs, lc, ac, bc);
          sN++; sAbSum += dab; sAsSum += as; sBsSum += bs; sAcSum += ac; sBcSum += bc;
          if (cs >= 8) { sCsSum += cs; sCcSum += cc; sChromN++; }
        }
      }
      totalPersonPx += sN;
      if (sN > 0) {
        const ab = sAbSum / sN;
        const mAs = sAsSum / sN, mBs = sBsSum / sN, mAc = sAcSum / sN, mBc = sBcSum / sN;
        const hue = Math.hypot(mAs, mBs) >= 8 && Math.hypot(mAc, mBc) >= 4
          ? wrapAngle180((Math.atan2(mBc, mAc) - Math.atan2(mBs, mAs)) * (180 / Math.PI))
          : 0;
        const minChromPx = Math.max(4, Math.ceil(0.05 * sN));
        const closs = sChromN >= minChromPx && sCsSum > 1e-6 ? Math.max(0, (sCsSum - sCcSum) / sCsSum) : 0;
        const combined = Math.hypot(ab / thresholds.personAbMean, hue / thresholds.personHueDeg, closs / thresholds.personChromaLoss);
        const deP95 = sortedPercentile(deVals.subarray(0, sN).sort(), 95);
        if (ab > worstAb) worstAb = ab;
        if (hue > worstHue) worstHue = hue;
        if (closs > worstChromaLoss) worstChromaLoss = closs;
        if (combined > worstCombined) worstCombined = combined;
        if (ab >= thresholds.personAbMean || hue >= thresholds.personHueDeg || (combined >= 1.0 && Math.max(ab / thresholds.personAbMean, hue / thresholds.personHueDeg) >= 0.5)) toneTriggered = true;
        if (closs >= thresholds.personChromaLoss || (combined >= 1.0 && closs / thresholds.personChromaLoss >= 0.5)) greyTriggered = true;
        if (deP95 >= thresholds.personDeP95) smallDeTriggered = true;
      }
      continue;
    }

    // Pass 1: inspect the edge band (0 < d <= matteBandMaxPx) for legitimate matte-rim restoration toward clean
    // subject interior AND for outer-edge damage (moving away from source & background, exceeding magnitude, or brightening).
    const matteRestored = new Uint8Array(N);
    const outerBand = new Uint8Array(N);
    const outerBad = new Uint8Array(N);
    const pixLab = new Float64Array(6);
    let matteRestoredCount = 0;
    let outerEdgeCount = 0, outerBadCount = 0;
    for (let y = minY; y <= maxY; y++) {
      const row = y * w;
      for (let x = minX; x <= maxX; x++) {
        const i = row + x;
        if (!mask[i]) continue;
        const d2 = distAt(x, y);
        if (d2 > matteBandMaxSq) continue;
        const isOuter = d2 <= nominalSq;
        if (isOuter) { outerBand[i] = 1; outerEdgeCount++; }
        const p = i * 4;
        if (rgbaS[p] === rgbaC[p] && rgbaS[p + 1] === rgbaC[p + 1] && rgbaS[p + 2] === rgbaC[p + 2]) continue;
        rgbToLabPixel(rgbaS[p]!, rgbaS[p + 1]!, rgbaS[p + 2]!, pixLab, 0);
        rgbToLabPixel(rgbaC[p]!, rgbaC[p + 1]!, rgbaC[p + 2]!, pixLab, 3);
        const ls = pixLab[0]!, as = pixLab[1]!, bs = pixLab[2]!;
        const lc = pixLab[3]!, ac = pixLab[4]!, bc = pixLab[5]!;
        const de76 = Math.hypot(lc - ls, ac - as, bc - bs);
        if (de76 <= 4.0) continue;

        const ctx = localEdgeContext(rgbaS, rgbaC, mask, distAt, w, h, x, y, 6, 9, matteDeepSq, interiorSq, bgBuf, intBuf);
        if (ctx.hasInt) {
          const distSI = ctx.hasBg
            ? distToSegment3(ls, as, bs, intBuf[0]!, intBuf[1]!, intBuf[2]!, bgBuf[0]!, bgBuf[1]!, bgBuf[2]!)
            : Math.hypot(ls - intBuf[0]!, as - intBuf[1]!, bs - intBuf[2]!);
          const distCI = ctx.hasBg
            ? distToSegment3(lc, ac, bc, intBuf[0]!, intBuf[1]!, intBuf[2]!, bgBuf[0]!, bgBuf[1]!, bgBuf[2]!)
            : Math.hypot(lc - intBuf[0]!, ac - intBuf[1]!, bc - intBuf[2]!);
          const refMaxL = ctx.hasBg ? Math.max(intBuf[0]!, bgBuf[0]!) : intBuf[0]!;
          // True matte-rim removal: source edge pixel stood out sharply from both clean subject interior and local
          // background (e.g. bright white studio fringe) and the candidate restored it onto the [interior, background]
          // blend segment without brightening past the rim.
          const isForeignRim = distSI >= 15 && (ls > refMaxL + 8 || distSI >= 20);
          if (isForeignRim && distCI <= 0.45 * distSI && distCI <= 12 && lc <= Math.max(ls, refMaxL) + 4) {
            matteRestored[i] = 1;
            matteRestoredCount++;
            continue;
          }
        }
        if (isOuter) {
          // Outer 2-px defringe may only move edge pixels toward the local background colour by a bounded amount.
          let permitted = false;
          if (ctx.hasBg) {
            const vSB0 = bgBuf[0]! - ls, vSB1 = bgBuf[1]! - as, vSB2 = bgBuf[2]! - bs;
            const vSC0 = lc - ls, vSC1 = ac - as, vSC2 = bc - bs;
            const lenSB2 = vSB0 * vSB0 + vSB1 * vSB1 + vSB2 * vSB2;
            const t = lenSB2 > 1e-6 ? (vSC0 * vSB0 + vSC1 * vSB1 + vSC2 * vSB2) / lenSB2 : -1;
            const p0 = vSC0 - t * vSB0, p1 = vSC1 - t * vSB1, p2 = vSC2 - t * vSB2;
            const perp = Math.hypot(p0, p1, p2);
            const dL = lc - ls;
            const bgBrighter = bgBuf[0]! > ls + 2;
            const brightenOk = bgBrighter ? dL <= thresholds.personOuterEdgeMaxBrightenL : dL <= 4.0;
            if (
              t >= 0 && t <= thresholds.personOuterEdgeMaxBgFrac &&
              perp <= thresholds.personOuterEdgeMaxPerpLab &&
              de76 <= thresholds.personOuterEdgeMaxDe &&
              brightenOk
            ) {
              permitted = true;
            }
          }
          if (!permitted) {
            outerBad[i] = 1;
            outerBadCount++;
          }
        }
      }
    }

    if (outerEdgeCount > 0) {
      const frac = outerBadCount / outerEdgeCount;
      if (frac > worstOuterDamagedFrac) worstOuterDamagedFrac = frac;
      if (outerBadCount >= 24 && frac >= thresholds.personOuterEdgeDamagedFrac) outerEdgeDamaged = true;
      if (!outerEdgeDamaged && outerBadCount >= 24) {
        const winSize = 32, winStride = 16;
        for (let ty = minY; ty <= maxY && !outerEdgeDamaged; ty += winStride) {
          const ty1 = Math.min(maxY + 1, ty + winSize);
          for (let tx = minX; tx <= maxX && !outerEdgeDamaged; tx += winStride) {
            const tx1 = Math.min(maxX + 1, tx + winSize);
            let wOuter = 0, wBad = 0;
            for (let y = ty; y < ty1; y++) {
              const row = y * w;
              for (let x = tx; x < tx1; x++) {
                const i = row + x;
                if (outerBand[i]) { wOuter++; if (outerBad[i]) wBad++; }
              }
            }
            if (wOuter >= 24 && wBad / wOuter >= thresholds.personOuterEdgeLocalFrac) outerEdgeDamaged = true;
          }
        }
      }
    }

    // Dilate verified matte-rim restoration mask slightly (bounded to the rim zone) so sigma-1 Lab blur bleed from
    // removing a 5-px matte rim does not falsely trigger interior colour, seam, or edge-smear alarms.
    let matteIgnore: Uint8Array | null = null;
    if (matteRestoredCount >= 32) {
      const subRestored = sliceU8(matteRestored, w, minX, minY, bboxW, bboxH);
      const subDil = dilate(subRestored, bboxW, bboxH, 3);
      matteIgnore = new Uint8Array(N);
      if (!matteRimClearedUnion) matteRimClearedUnion = new Uint8Array(N);
      for (let y = 0; y < bboxH; y++) {
        const fRow = (minY + y) * w + minX;
        const sRow = y * bboxW;
        for (let x = 0; x < bboxW; x++) {
          if (!subDil[sRow + x]) continue;
          const fi = fRow + x;
          if (mask[fi] && distAt(minX + x, minY + y) <= maxBandSq) {
            matteIgnore[fi] = 1;
            matteRimClearedUnion[fi] = 1;
          }
        }
      }
    }

    const interior = new Uint8Array(N);
    const structMask = new Uint8Array(N);
    let innerN = 0, abSum = 0, hueSum = 0, hueN = 0, csSum = 0, ccSum = 0;
    const ringVals: number[] = [], coreVals: number[] = [];

    for (let y = minY; y <= maxY; y++) {
      const row = y * w;
      for (let x = minX; x <= maxX; x++) {
        const i = row + x;
        if (!mask[i]) continue;
        if (matteIgnore && matteIgnore[i]) continue;
        const d2 = distAt(x, y);
        const ls = labS[i * 3]!, as = labS[i * 3 + 1]!, bs = labS[i * 3 + 2]!;
        const lc = labC[i * 3]!, ac = labC[i * 3 + 1]!, bc = labC[i * 3 + 2]!;
        const de76 = Math.hypot(lc - ls, ac - as, bc - bs);
        if (d2 > nominalSq && d2 <= maxBandSq) ringVals.push(de76);
        else if (d2 > maxBandSq) coreVals.push(de76);

        if (d2 > interiorSq) {
          interior[i] = 1;
          const dab = Math.hypot(ac - as, bc - bs);
          const cs = Math.hypot(as, bs), cc = Math.hypot(ac, bc);
          const dh = cs >= 8 && cc >= 4 ? wrapAngle180((Math.atan2(bc, ac) - Math.atan2(bs, as)) * (180 / Math.PI)) : -1;
          innerN++; abSum += dab;
          if (cs >= 8) { csSum += cs; ccSum += cc; }
          if (dh >= 0) { hueSum += dh; hueN++; }
        }
        if (d2 > structEdgeErodeSq) {
          structMask[i] = 1;
        }
      }
    }

    totalPersonPx += innerN;
    if (innerN > 0) {
      const abMean = abSum / innerN;
      const hueMean = hueN > 0 ? hueSum / hueN : 0;
      const chromaLoss = csSum > 1e-6 ? Math.max(0, (csSum - ccSum) / csSum) : 0;
      if (abMean > worstAb) worstAb = abMean;
      if (hueMean > worstHue) worstHue = hueMean;
      if (chromaLoss > worstChromaLoss) worstChromaLoss = chromaLoss;
    }

    // Rotation-invariant local overlapping tile checks with one strict threshold everywhere inside the person.
    const tileSize = Math.max(8, Math.min(16, Math.round(Math.max(bboxW, bboxH) / 20)));
    if (innerN > 0) {
      const tiles = measurePersonTiles(
        labS, labC, interior, w, minX, minY, maxX + 1, maxY + 1, tileSize,
        thresholds.personAbMean, thresholds.personHueDeg, thresholds.personChromaLoss,
      );
      if (tiles.abP95 > worstTileAbP95) worstTileAbP95 = tiles.abP95;
      if (tiles.abMax > worstTileAbMax) worstTileAbMax = tiles.abMax;
      if (tiles.combinedMax > worstCombined) worstCombined = tiles.combinedMax;
      if (tiles.toneTriggered) toneTriggered = true;
      if (tiles.greyTriggered) greyTriggered = true;
    }

    // Interior shift-seam detection: a strong spatial discontinuity in the edit delta (cand - ref) across 4 px inside
    // the person interior catches hard mask transitions (half-face seam, abrupt jaw transition). Luminance jumps are
    // compensated for source lightness contrast (0.12 * |Ls1 - Ls2|) so uniform brightness scaling across natural
    // dark-hair/bright-skin edges does not false-positive, while chromatic shift seams are checked uncompensated.
    const seamSteps: number[] = [];
    let seamJumpCount = 0;
    const halfStep = 2;
    const chromSeamThreshold = thresholds.personSeamLabJump * 0.85;
    for (let y = minY + halfStep; y <= maxY - halfStep; y++) {
      const row = y * w;
      for (let x = minX + halfStep; x <= maxX - halfStep; x++) {
        const i = row + x;
        if (!interior[i]) continue;
        let jump = 0;
        const il = i - halfStep, ir = i + halfStep;
        if (interior[il] && interior[ir]) {
          const dLl = labC[il * 3]! - labS[il * 3]!, dLr = labC[ir * 3]! - labS[ir * 3]!;
          const dal = labC[il * 3 + 1]! - labS[il * 3 + 1]!, dar = labC[ir * 3 + 1]! - labS[ir * 3 + 1]!;
          const dbl = labC[il * 3 + 2]! - labS[il * 3 + 2]!, dbr = labC[ir * 3 + 2]! - labS[ir * 3 + 2]!;
          const srcDL = Math.abs(labS[ir * 3]! - labS[il * 3]!);
          const chromJx = Math.hypot(dar - dal, dbr - dbl);
          const totalJx = Math.max(0, Math.hypot(dLr - dLl, dar - dal, dbr - dbl) - 0.12 * srcDL);
          const jx = Math.max(totalJx, chromJx * (thresholds.personSeamLabJump / chromSeamThreshold));
          if (jx > jump) jump = jx;
        }
        const iu = (y - halfStep) * w + x, id = (y + halfStep) * w + x;
        if (interior[iu] && interior[id]) {
          const dLu = labC[iu * 3]! - labS[iu * 3]!, dLd = labC[id * 3]! - labS[id * 3]!;
          const dau = labC[iu * 3 + 1]! - labS[iu * 3 + 1]!, dad = labC[id * 3 + 1]! - labS[id * 3 + 1]!;
          const dbu = labC[iu * 3 + 2]! - labS[iu * 3 + 2]!, dbd = labC[id * 3 + 2]! - labS[id * 3 + 2]!;
          const srcDL = Math.abs(labS[id * 3]! - labS[iu * 3]!);
          const chromJy = Math.hypot(dad - dau, dbd - dbu);
          const totalJy = Math.max(0, Math.hypot(dLd - dLu, dad - dau, dbd - dbu) - 0.12 * srcDL);
          const jy = Math.max(totalJy, chromJy * (thresholds.personSeamLabJump / chromSeamThreshold));
          if (jy > jump) jump = jy;
        }
        seamSteps.push(jump);
        if (jump >= thresholds.personSeamLabJump) seamJumpCount++;
      }
    }
    if (seamSteps.length >= 32) {
      const seamP98 = sortedPercentile(Float64Array.from(seamSteps).sort(), 98);
      if (seamP98 > worstSeamP98) worstSeamP98 = seamP98;
      if (seamJumpCount >= thresholds.personSeamMinPixels && seamP98 >= thresholds.personSeamLabJump) {
        seamTriggered = true;
      }
    }

    if (ringVals.length >= 32) {
      const ringSorted = Float64Array.from(ringVals).sort();
      const ringP95 = sortedPercentile(ringSorted, 95);
      let coreP95 = 0, coreMed = 0;
      if (coreVals.length >= 32) {
        const coreSorted = Float64Array.from(coreVals).sort();
        coreP95 = sortedPercentile(coreSorted, 95);
        coreMed = sortedPercentile(coreSorted, 50);
      }
      const excessP95 = Math.max(0, ringP95 - coreP95);
      const severeCutoff = Math.max(12, coreMed + 10);
      let severeCount = 0;
      for (let k = 0; k < ringVals.length; k++) if (ringVals[k]! > severeCutoff) severeCount++;
      const severeFrac = severeCount / ringVals.length;
      if (ringP95 > worstEdgeDeP95) worstEdgeDeP95 = ringP95;
      if (excessP95 > worstEdgeExcessP95) worstEdgeExcessP95 = excessP95;
      if (severeFrac > worstEdgeSevereFrac) worstEdgeSevereFrac = severeFrac;
    }

    const structTileSize = Math.max(24, Math.min(48, Math.round(Math.min(bboxW, bboxH) * 0.6)));
    const structTiles = measureStructureTiles(ssim, edgesS, edgesC, structMask, w, h, minX, minY, maxX + 1, maxY + 1, structTileSize);
    if (structTiles.worstSsim !== null && (worstStructureSsim === null || structTiles.worstSsim < worstStructureSsim)) {
      worstStructureSsim = structTiles.worstSsim;
    }
    if (structTiles.worstEdgeF1 !== null && (worstStructureEdgeF1 === null || structTiles.worstEdgeF1 < worstStructureEdgeF1)) {
      worstStructureEdgeF1 = structTiles.worstEdgeF1;
    }
  }

  const reasons: string[] = [];
  if (toneTriggered || worstAb >= thresholds.personAbMean || worstHue >= thresholds.personHueDeg) {
    reasons.push(IDENTITY_GATE_REASONS.personToneShifted);
  }
  if (greyTriggered || worstChromaLoss >= thresholds.personChromaLoss) {
    reasons.push(IDENTITY_GATE_REASONS.personGreyed);
  }
  if (seamTriggered) {
    reasons.push(IDENTITY_GATE_REASONS.personSeam);
  }
  if (outerEdgeDamaged) {
    reasons.push(IDENTITY_GATE_REASONS.edgesDamaged);
  }
  if (
    worstEdgeSevereFrac >= thresholds.personEdgeBandSevereFrac ||
    (worstEdgeExcessP95 >= thresholds.personEdgeBandExcessDeP95 && worstEdgeDeP95 >= thresholds.personEdgeBandMinDeP95)
  ) {
    reasons.push(IDENTITY_GATE_REASONS.edgesSmeared);
  }
  if (
    (worstStructureSsim !== null && worstStructureSsim < thresholds.personStructureSsim) ||
    (worstStructureEdgeF1 !== null && worstStructureEdgeF1 < thresholds.personStructureEdgeF1)
  ) {
    reasons.push(IDENTITY_GATE_REASONS.facialFeaturesShifted);
  }
  if (smallDeTriggered && reasons.length === 0) {
    reasons.push(IDENTITY_GATE_REASONS.personChanged);
  }

  return {
    metrics: {
      person_px: totalPersonPx,
      ab_mean: round(worstAb, 3),
      hue_deg: round(worstHue, 3),
      chroma_loss: round(worstChromaLoss, 4),
      tile_ab_p95: round(worstTileAbP95, 3),
      tile_ab_max: round(worstTileAbMax, 3),
      combined_max: round(worstCombined, 3),
      seam_lab_p98: round(worstSeamP98, 3),
      edge_band_de_p95: round(worstEdgeDeP95, 3),
      edge_band_excess_de_p95: round(worstEdgeExcessP95, 3),
      edge_band_severe_frac: round(worstEdgeSevereFrac, 4),
      outer_edge_damaged_frac: round(worstOuterDamagedFrac, 4),
      structure_ssim: worstStructureSsim === null ? null : round(worstStructureSsim, 4),
      structure_edge_f1: worstStructureEdgeF1 === null ? null : round(worstStructureEdgeF1, 4),
      surroundings_transform_applied: surroundingsTransformApplied,
      notes,
      reasons,
    },
    matteRimCleared: matteRimClearedUnion,
  };
}

// ── 5. People evaluation at a bounded size ────────────────────────────────────────

function regionDeSsim(frame: Frame, region: Uint8Array): { deP95: number; ssim: number } {
  let n = 0;
  for (let i = 0; i < region.length; i++) n += region[i]!;
  if (!n) return { deP95: 0, ssim: 1 };
  const vals = new Float32Array(n);
  let k = 0, ss = 0;
  for (let i = 0; i < region.length; i++) {
    if (!region[i]) continue;
    vals[k++] = frame.de[i]!;
    ss += frame.ssim[i]!;
  }
  vals.sort();
  return { deP95: sortedPercentile(vals, 95), ssim: ss / n };
}

function sliceRgba(src: Uint8Array, w: number, x0: number, y0: number, cw: number, ch: number): Uint8Array {
  const out = new Uint8Array(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    const srcStart = ((y0 + y) * w + x0) * 4;
    out.set(src.subarray(srcStart, srcStart + cw * 4), y * cw * 4);
  }
  return out;
}

function sliceFloat3(src: Float32Array, w: number, x0: number, y0: number, cw: number, ch: number): Float32Array {
  const out = new Float32Array(cw * ch * 3);
  for (let y = 0; y < ch; y++) {
    const srcStart = ((y0 + y) * w + x0) * 3;
    out.set(src.subarray(srcStart, srcStart + cw * 3), y * cw * 3);
  }
  return out;
}

function sliceU8(src: Uint8Array, w: number, x0: number, y0: number, cw: number, ch: number): Uint8Array {
  const out = new Uint8Array(cw * ch);
  for (let y = 0; y < ch; y++) {
    const srcStart = (y0 + y) * w + x0;
    out.set(src.subarray(srcStart, srcStart + cw), y * cw);
  }
  return out;
}

function sliceF32(src: Float32Array, w: number, x0: number, y0: number, cw: number, ch: number): Float32Array {
  const out = new Float32Array(cw * ch);
  for (let y = 0; y < ch; y++) {
    const srcStart = (y0 + y) * w + x0;
    out.set(src.subarray(srcStart, srcStart + cw), y * cw);
  }
  return out;
}

interface PeopleEvaluationResult {
  readonly safety: IdentityPersonSafetyMetrics;
  readonly anyFailed: boolean;
  readonly anyUnchecked: boolean;
}

/**
 * Evaluates each protected person independently: first against the unchanged source, and when changed, against a
 * smooth spatial+colour field fitted to their own immediate surroundings ring (falling back to whatever non-person
 * pixels exist when no ring is usable, or holding as 'people could not be checked' when none exist).
 *
 * A regional edit that changes a person together with the area around them is treated as the person's own choice,
 * and is shown in the result note as 'people in the edited area were changed with it'.
 */
function evaluatePeopleWithSurroundings(
  source: Uint8Array,
  candidate: Uint8Array,
  frame: Frame,
  Lc: Float32Array,
  protectedPeopleInstances: readonly IdentityInstance[],
  allPersonMasks: readonly Uint8Array[],
  targetMasks: readonly Uint8Array[],
  erodePx: number,
  thresholds: IdentityGateThresholds,
  globalOutside?: GlobalSurroundingsContext,
): PeopleEvaluationResult {
  const { w, h } = frame, N = w * h;
  const allPeopleRaw = unionMask(allPersonMasks, N) ?? new Uint8Array(N);
  const guardPx = Math.max(3, Math.min(6, Math.round(0.004 * Math.max(w, h))));
  const allPeopleDilated = allPeopleRaw.some(Boolean) ? dilate(allPeopleRaw, w, h, guardPx) : new Uint8Array(N);
  const targetExcluded = unionMask(targetMasks, N);

  let personPx = 0;
  let abMean = 0, hueDeg = 0, chromaLoss = 0, tileAbP95 = 0, tileAbMax = 0, combinedMax = 0;
  let seamP98 = 0, edgeDeP95 = 0, edgeExcessP95 = 0, edgeSevereFrac = 0, outerEdgeDamagedFrac = 0;
  let structureSsim: number | null = null, structureEdgeF1: number | null = null;
  let anyTransformApplied = false;
  let anyFailed = false;
  let anyUnchecked = false;
  const notes: string[] = [];
  const reasons: string[] = [];
  const addNote = (n: string) => { if (!notes.includes(n)) notes.push(n); };
  const addReason = (r: string) => { if (!reasons.includes(r)) reasons.push(r); };

  const absorb = (s: IdentityPersonSafetyMetrics) => {
    personPx += s.person_px;
    if (s.ab_mean > abMean) abMean = s.ab_mean;
    if (s.hue_deg > hueDeg) hueDeg = s.hue_deg;
    if (s.chroma_loss > chromaLoss) chromaLoss = s.chroma_loss;
    if (s.tile_ab_p95 > tileAbP95) tileAbP95 = s.tile_ab_p95;
    if (s.tile_ab_max > tileAbMax) tileAbMax = s.tile_ab_max;
    if (s.combined_max > combinedMax) combinedMax = s.combined_max;
    if (s.seam_lab_p98 > seamP98) seamP98 = s.seam_lab_p98;
    if (s.edge_band_de_p95 > edgeDeP95) edgeDeP95 = s.edge_band_de_p95;
    if (s.edge_band_excess_de_p95 > edgeExcessP95) edgeExcessP95 = s.edge_band_excess_de_p95;
    if (s.edge_band_severe_frac > edgeSevereFrac) edgeSevereFrac = s.edge_band_severe_frac;
    if (s.outer_edge_damaged_frac > outerEdgeDamagedFrac) outerEdgeDamagedFrac = s.outer_edge_damaged_frac;
    if (s.structure_ssim !== null && (structureSsim === null || s.structure_ssim < structureSsim)) structureSsim = s.structure_ssim;
    if (s.structure_edge_f1 !== null && (structureEdgeF1 === null || s.structure_edge_f1 < structureEdgeF1)) structureEdgeF1 = s.structure_edge_f1;
    if (s.surroundings_transform_applied) anyTransformApplied = true;
    for (const n of s.notes) addNote(n);
    for (const r of s.reasons) addReason(r);
  };

  const subtractMask = (base: Uint8Array, exclude: Uint8Array | null): Uint8Array => {
    if (!exclude) return base;
    const out = new Uint8Array(base.length);
    let any = false;
    for (let i = 0; i < base.length; i++) if (base[i] && !exclude[i]) { out[i] = 1; any = true; }
    return any ? out : base;
  };

  for (const instance of protectedPeopleInstances) {
    const mask = toBinary(instance.mask, N);
    const bbox = maskBBox(mask, w, h);
    if (bbox.count === 0) continue;
    const smallBBox = isSmallPersonBBox(bbox);
    const eroded = smallBBox ? mask : erode(mask, w, h, erodePx);
    const evalMask = !smallBBox && eroded.some(Boolean) ? eroded : mask;
    const rawEval = evaluatePersonSafety(frame, [instance], thresholds, false);
    const rawSafety = rawEval.metrics;
    const rawBody = regionDeSsim(frame, subtractMask(evalMask, rawEval.matteRimCleared));
    const rawBodyFailed = rawBody.ssim < thresholds.personSsim || rawBody.deP95 >= thresholds.personDeP95;
    if (!rawBodyFailed && rawSafety.reasons.length === 0) {
      absorb(rawSafety);
      continue;
    }

    const fit = estimateLocalSurroundingsExpected(
      source, candidate, w, h, mask, bbox, allPeopleDilated, allPeopleRaw, targetExcluded, globalOutside,
    );
    if (fit.kind === 'no-reference') {
      anyUnchecked = true;
      addNote('people could not be checked');
      continue;
    }
    if (fit.kind === 'identity') {
      absorb(rawSafety);
      anyFailed = true;
      if (rawSafety.reasons.length === 0 && rawBodyFailed) addReason(IDENTITY_GATE_REASONS.personChanged);
      continue;
    }

    const { expectedCrop, cropX0, cropY0, cropW, cropH, isRegional } = fit;
    const cropN = cropW * cropH;
    const labE = blurredLab(expectedCrop, cropW, cropH);
    const labCCrop = sliceFloat3(frame.labC, w, cropX0, cropY0, cropW, cropH);
    const maskCrop = sliceU8(mask, w, cropX0, cropY0, cropW, cropH);
    const evalMaskCrop = sliceU8(evalMask, w, cropX0, cropY0, cropW, cropH);
    const deRes = new Float32Array(cropN);
    for (let i = 0; i < cropN; i++) {
      if (!maskCrop[i]) continue;
      deRes[i] = ciede2000(labE[i * 3]!, labE[i * 3 + 1]!, labE[i * 3 + 2]!, labCCrop[i * 3]!, labCCrop[i * 3 + 1]!, labCCrop[i * 3 + 2]!);
    }
    const Le = lightnessPlane(expectedCrop, cropN);
    const LcCrop = sliceF32(Lc, w, cropX0, cropY0, cropW, cropH);
    const edgesCCrop = sliceU8(frame.edgesC, w, cropX0, cropY0, cropW, cropH);
    const candCrop = sliceRgba(candidate, w, cropX0, cropY0, cropW, cropH);
    const cropFrame: Frame = {
      w: cropW,
      h: cropH,
      rgbaS: expectedCrop,
      rgbaC: candCrop,
      labS: labE,
      labC: labCCrop,
      de: deRes,
      ssim: ssimMap(Le, LcCrop, cropW, cropH),
      edgesS: skimageCanny(Le, cropW, cropH),
      edgesC: edgesCCrop,
    };
    const fb = instance.faceBox;
    const croppedInstance: IdentityInstance = {
      ...instance,
      mask: maskCrop,
      ...(fb ? { faceBox: { x0: fb.x0 - cropX0, y0: fb.y0 - cropY0, x1: fb.x1 - cropX0, y1: fb.y1 - cropY0 } } : {}),
    };
    const resEval = evaluatePersonSafety(cropFrame, [croppedInstance], thresholds, true);
    const resSafety = resEval.metrics;
    const resBody = regionDeSsim(cropFrame, subtractMask(evalMaskCrop, resEval.matteRimCleared));
    const resBodyFailed = resBody.ssim < thresholds.personSsim || resBody.deP95 >= thresholds.personDeP95;
    absorb(resSafety);
    if (resBodyFailed || resSafety.reasons.length > 0) {
      anyFailed = true;
      if (resSafety.reasons.length === 0 && resBodyFailed) addReason(IDENTITY_GATE_REASONS.personChanged);
    } else if (isRegional) {
      addNote('people in the edited area were changed with it');
    }
  }

  return {
    safety: {
      person_px: personPx,
      ab_mean: round(abMean, 3),
      hue_deg: round(hueDeg, 3),
      chroma_loss: round(chromaLoss, 4),
      tile_ab_p95: round(tileAbP95, 3),
      tile_ab_max: round(tileAbMax, 3),
      combined_max: round(combinedMax, 3),
      seam_lab_p98: round(seamP98, 3),
      edge_band_de_p95: round(edgeDeP95, 3),
      edge_band_excess_de_p95: round(edgeExcessP95, 3),
      edge_band_severe_frac: round(edgeSevereFrac, 4),
      outer_edge_damaged_frac: round(outerEdgeDamagedFrac, 4),
      structure_ssim: structureSsim === null ? null : round(structureSsim, 4),
      structure_edge_f1: structureEdgeF1 === null ? null : round(structureEdgeF1, 4),
      surroundings_transform_applied: anyTransformApplied,
      notes,
      reasons,
    },
    anyFailed,
    anyUnchecked,
  };
}

function mergePeopleEvaluationResults(parts: readonly PeopleEvaluationResult[]): PeopleEvaluationResult {
  if (parts.length === 1) return parts[0]!;
  let personPx = 0;
  let abMean = 0, hueDeg = 0, chromaLoss = 0, tileAbP95 = 0, tileAbMax = 0, combinedMax = 0;
  let seamP98 = 0, edgeDeP95 = 0, edgeExcessP95 = 0, edgeSevereFrac = 0, outerEdgeDamagedFrac = 0;
  let structureSsim: number | null = null, structureEdgeF1: number | null = null;
  let anyTransformApplied = false, anyFailed = false, anyUnchecked = false;
  const notes: string[] = [], reasons: string[] = [];
  for (const part of parts) {
    const s = part.safety;
    personPx += s.person_px;
    if (s.ab_mean > abMean) abMean = s.ab_mean;
    if (s.hue_deg > hueDeg) hueDeg = s.hue_deg;
    if (s.chroma_loss > chromaLoss) chromaLoss = s.chroma_loss;
    if (s.tile_ab_p95 > tileAbP95) tileAbP95 = s.tile_ab_p95;
    if (s.tile_ab_max > tileAbMax) tileAbMax = s.tile_ab_max;
    if (s.combined_max > combinedMax) combinedMax = s.combined_max;
    if (s.seam_lab_p98 > seamP98) seamP98 = s.seam_lab_p98;
    if (s.edge_band_de_p95 > edgeDeP95) edgeDeP95 = s.edge_band_de_p95;
    if (s.edge_band_excess_de_p95 > edgeExcessP95) edgeExcessP95 = s.edge_band_excess_de_p95;
    if (s.edge_band_severe_frac > edgeSevereFrac) edgeSevereFrac = s.edge_band_severe_frac;
    if (s.outer_edge_damaged_frac > outerEdgeDamagedFrac) outerEdgeDamagedFrac = s.outer_edge_damaged_frac;
    if (s.structure_ssim !== null && (structureSsim === null || s.structure_ssim < structureSsim)) structureSsim = s.structure_ssim;
    if (s.structure_edge_f1 !== null && (structureEdgeF1 === null || s.structure_edge_f1 < structureEdgeF1)) structureEdgeF1 = s.structure_edge_f1;
    if (s.surroundings_transform_applied) anyTransformApplied = true;
    if (part.anyFailed) anyFailed = true;
    if (part.anyUnchecked) anyUnchecked = true;
    for (const n of s.notes) if (!notes.includes(n)) notes.push(n);
    for (const r of s.reasons) if (!reasons.includes(r)) reasons.push(r);
  }
  return {
    safety: {
      person_px: personPx,
      ab_mean: round(abMean, 3),
      hue_deg: round(hueDeg, 3),
      chroma_loss: round(chromaLoss, 4),
      tile_ab_p95: round(tileAbP95, 3),
      tile_ab_max: round(tileAbMax, 3),
      combined_max: round(combinedMax, 3),
      seam_lab_p98: round(seamP98, 3),
      edge_band_de_p95: round(edgeDeP95, 3),
      edge_band_excess_de_p95: round(edgeExcessP95, 3),
      edge_band_severe_frac: round(edgeSevereFrac, 4),
      outer_edge_damaged_frac: round(outerEdgeDamagedFrac, 4),
      structure_ssim: structureSsim === null ? null : round(structureSsim, 4),
      structure_edge_f1: structureEdgeF1 === null ? null : round(structureEdgeF1, 4),
      surroundings_transform_applied: anyTransformApplied,
      notes,
      reasons,
    },
    anyFailed,
    anyUnchecked,
  };
}

/** Fast area-box downscale for RGBA buffers (no per-pixel allocations). */
function downscaleRgbaBox(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  const out = new Uint8Array(dw * dh * 4);
  const scaleX = sw / dw, scaleY = sh / dh;
  for (let dy = 0; dy < dh; dy++) {
    const sy0 = Math.floor(dy * scaleY);
    const sy1 = Math.min(sh, Math.max(sy0 + 1, Math.ceil((dy + 1) * scaleY)));
    const dRow = dy * dw;
    for (let dx = 0; dx < dw; dx++) {
      const sx0 = Math.floor(dx * scaleX);
      const sx1 = Math.min(sw, Math.max(sx0 + 1, Math.ceil((dx + 1) * scaleX)));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        let p = (sy * sw + sx0) * 4;
        for (let sx = sx0; sx < sx1; sx++, p += 4) {
          r += src[p]!; g += src[p + 1]!; b += src[p + 2]!; a += src[p + 3]!; n++;
        }
      }
      const dp = (dRow + dx) * 4;
      const inv = 1 / n;
      out[dp] = Math.round(r * inv);
      out[dp + 1] = Math.round(g * inv);
      out[dp + 2] = Math.round(b * inv);
      out[dp + 3] = Math.round(a * inv);
    }
  }
  return out;
}

/**
 * Area-box downscale for a binary or RGBA mask, falling back to point projection when a tiny mask would vanish so
 * small distant people are never dropped by downscaling.
 */
function downscaleMask(mask: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  const bin = toBinary(mask, sw * sh);
  const out = new Uint8Array(dw * dh);
  const scaleX = sw / dw, scaleY = sh / dh;
  let dstCount = 0;
  for (let dy = 0; dy < dh; dy++) {
    const sy0 = Math.floor(dy * scaleY);
    const sy1 = Math.min(sh, Math.max(sy0 + 1, Math.ceil((dy + 1) * scaleY)));
    const dRow = dy * dw;
    for (let dx = 0; dx < dw; dx++) {
      const sx0 = Math.floor(dx * scaleX);
      const sx1 = Math.min(sw, Math.max(sx0 + 1, Math.ceil((dx + 1) * scaleX)));
      let hits = 0, total = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        const sRow = sy * sw;
        for (let sx = sx0; sx < sx1; sx++) { hits += bin[sRow + sx]!; total++; }
      }
      if (hits * 2 >= total) { out[dRow + dx] = 1; dstCount++; }
    }
  }
  if (dstCount === 0) {
    for (let sy = 0; sy < sh; sy++) {
      const sRow = sy * sw;
      const dy = Math.min(dh - 1, Math.floor(sy * dh / sh));
      for (let sx = 0; sx < sw; sx++) {
        if (!bin[sRow + sx]) continue;
        const dx = Math.min(dw - 1, Math.floor(sx * dw / sw));
        out[dy * dw + dx] = 1;
      }
    }
  }
  return out;
}

// ── 6. Gate entry point ────────────────────────────────────────

function buildFrame(src: Uint8Array, cand: Uint8Array, w: number, h: number): { frame: Frame; Lc: Float32Array } {
  const n = w * h;
  const labS = blurredLab(src, w, h), labC = blurredLab(cand, w, h), de = new Float32Array(n);
  for (let i = 0; i < n; i++) de[i] = ciede2000(labS[i * 3]!, labS[i * 3 + 1]!, labS[i * 3 + 2]!, labC[i * 3]!, labC[i * 3 + 1]!, labC[i * 3 + 2]!);
  const Ls = lightnessPlane(src, n), Lc = lightnessPlane(cand, n);
  return {
    frame: { w, h, rgbaS: src, rgbaC: cand, labS, labC, de, ssim: ssimMap(Ls, Lc, w, h), edgesS: skimageCanny(Ls, w, h), edgesC: skimageCanny(Lc, w, h) },
    Lc,
  };
}

function emptyMetrics(width: number, height: number, reason?: string): IdentityGateMetrics {
  return { width, height, erode_px: 0, frame_de_p95: null, frame_de_median: null, products: null, lettering: null, people: null, personSafety: null, collateral: null, unmeasured: {}, ...(reason ? { reason } : {}) };
}

/** Evaluates the identity gate. Never throws on valid buffers; size mismatches fail as 'dimensions'. */
export function evaluateIdentityGate(input: IdentityGateInput, options: IdentityGateOptions = {}): IdentityGateResult {
  const { source, candidate, width: W, height: H } = input, thresholds = options.thresholds ?? IDENTITY_GATE_THRESHOLDS, hard = options.hardRules ?? IDENTITY_GATE_HARD_RULES;
  const dimensions = (reason: string): IdentityGateResult => ({ pass: false, failures: ['dimensions'], reasons: [reason], measured: [], metrics: emptyMetrics(W, H, reason) });
  if (!Number.isSafeInteger(W) || !Number.isSafeInteger(H) || W <= 0 || H <= 0) return dimensions('width and height must be positive integers');
  const N = W * H;
  if (!isRGBA(source, N) || !isRGBA(candidate, N)) return dimensions(`source and candidate must both be ${W}x${H} RGBA`);
  const instances = input.instances ?? [];
  if (instances.some(instance => !(instance.mask instanceof Uint8Array) || (instance.mask.length !== N && instance.mask.length !== N * 4))) return dimensions(`every instance mask must be ${W}x${H}`);
  if (input.targetMask != null && (!(input.targetMask instanceof Uint8Array) || (input.targetMask.length !== N && input.targetMask.length !== N * 4))) return dimensions(`target mask must be ${W}x${H}`);
  if (input.collateralRegions && (input.collateralRegions.width !== W || input.collateralRegions.height !== H)) return dimensions(`collateral regions must be ${W}x${H}`);

  const e = identityErodeRadius(W, H), unmeasured: Partial<Record<IdentityGateCheck, string>> = {};
  const isTarget = (instance: IdentityInstance) => instance.role === 'target';
  const productsAll = instances.filter(instance => instance.kind === 'product');
  // A detected person is never exempted by role: 'target' or any covering edit mask.
  const protectedPeopleInstances = instances.filter(instance => instance.kind === 'person');
  const protectedPeopleMasks = protectedPeopleInstances.map(instance => instance.mask);
  const regionOf = (masks: readonly Uint8Array[]) => { const union = unionMask(masks, N); return union && union.some(Boolean) ? erode(union, W, H, e) : null; };
  // Exclude approved target pixels (+3 px blur collar) from protected product-hue checks so targeted sub-edits
  // (glass panes, text/badges, single locker in a bank) are not vetoed as drift; person pixels stay non-exempt.
  let excludedTarget: Uint8Array | null = null;
  if (input.targetMask) {
    const targetBin = toBinary(input.targetMask, N);
    const peopleMaskUnion = protectedPeopleMasks.length > 0 ? unionMask(protectedPeopleMasks, N) : null;
    if (peopleMaskUnion) {
      for (let i = 0; i < N; i++) if (peopleMaskUnion[i]) targetBin[i] = 0;
    }
    if (targetBin.some(Boolean)) {
      excludedTarget = dilate(targetBin, W, H, IDENTITY_GATE_TARGET_EXCLUSION_DILATE_PX);
    }
  }
  const protectedProducts = productsAll.filter(instance => !isTarget(instance));
  let hueRegion: Uint8Array | null = null;
  let hueExcludedByTarget = false;
  if (!excludedTarget) {
    hueRegion = regionOf(protectedProducts.map(instance => instance.mask));
  } else {
    const keptProtectedMasks: Uint8Array[] = [];
    for (const instance of protectedProducts) {
      const bin = toBinary(instance.mask, N);
      let untargetedPx = 0;
      for (let i = 0; i < N; i++) {
        if (bin[i] && !excludedTarget[i]) untargetedPx++;
      }
      if (untargetedPx < IDENTITY_GATE_MIN_PROTECTED_PRODUCT_PX) continue;
      keptProtectedMasks.push(bin);
    }
    const erodedProtected = regionOf(keptProtectedMasks);
    if (erodedProtected) {
      let remainingPx = 0;
      for (let i = 0; i < N; i++) {
        if (excludedTarget[i]) erodedProtected[i] = 0;
        else if (erodedProtected[i]) remainingPx++;
      }
      if (remainingPx >= IDENTITY_GATE_MIN_PROTECTED_PRODUCT_PX) {
        hueRegion = erodedProtected;
      } else {
        hueExcludedByTarget = true;
      }
    } else if (protectedProducts.length > 0 && keptProtectedMasks.length === 0) {
      hueExcludedByTarget = true;
    }
  }
  const letteringRegion = productsAll.some(isTarget) || excludedTarget !== null
    ? regionOf(productsAll.map(instance => instance.mask))
    : hueRegion;
  const nonEmpty = (region: Uint8Array | null) => !!region && region.some(Boolean);
  const hasProducts = nonEmpty(hueRegion) || nonEmpty(letteringRegion);
  const hasAnyPersonPixels = protectedPeopleMasks.some(mask => toBinary(mask, N).some(Boolean));

  let products: IdentityRegionMetrics | null = null, lettering: IdentityTextProxy | null = null, people: IdentityRegionMetrics | null = null;
  let productHueDidFail = false;
  let personSafety: IdentityPersonSafetyMetrics | null = null;
  let peopleFailed = false;
  let peopleUnchecked = false;
  let frameP95: number | null = null, frameMedian: number | null = null;
  const maxDim = Math.max(W, H);
  const needsPersonDownscale = maxDim > IDENTITY_GATE_PERSON_WORK_MAX_LONG_EDGE;

  if (!needsPersonDownscale) {
    // Native resolution path (long edge <= 1400 px): exact parity with identity_score.py and single reused Lab frame.
    const rawPeopleUnion = unionMask(protectedPeopleMasks, N);
    const erodedPeopleRegion = rawPeopleUnion && rawPeopleUnion.some(Boolean) ? erode(rawPeopleUnion, W, H, e) : null;
    // Never drop a detected person when erosion empties a small mask; fall back to the uneroded region.
    const peopleRegion = nonEmpty(erodedPeopleRegion) ? erodedPeopleRegion : (nonEmpty(rawPeopleUnion) ? rawPeopleUnion : null);
    if (hasProducts || nonEmpty(peopleRegion)) {
      const { frame, Lc } = buildFrame(source, candidate, W, H);
      const sorted = Float32Array.from(frame.de).sort();
      frameP95 = round(sortedPercentile(sorted, 95), 3); frameMedian = round(sortedPercentile(sorted, 50), 3);
      const rawProductUnion = productsAll.length > 0 ? unionMask(productsAll.map(instance => instance.mask), N) : null;
      const backgroundReplaced = rawProductUnion !== null && exteriorChangedFraction(frame.de, rawProductUnion) >= PRODUCT_BG_REPLACED_MIN_EXTERIOR_FRAC;
      const effectiveHueRegion = hueRegion ? (backgroundReplaced ? filterOccludedProductPixels(frame, hueRegion) : hueRegion) : null;
      if (effectiveHueRegion) {
        products = regionMetrics(frame, effectiveHueRegion);
        if (products) productHueDidFail = productHueFailed(frame, effectiveHueRegion, products, backgroundReplaced, thresholds);
      }
      if (letteringRegion) lettering = letteringRegion === effectiveHueRegion ? (products ? { text_tiles: products.text_tiles, edge_change: products.edge_change, edge_f1: products.edge_f1 } : null) : (nonEmpty(letteringRegion) ? textProxy(frame, letteringRegion) : null);
      if (peopleRegion) {
        people = regionMetrics(frame, peopleRegion);
        if (people) {
          const allPersonMasks = protectedPeopleInstances.map(instance => instance.mask);
          const targetMasks = productsAll.filter(isTarget).map(instance => instance.mask);
          if (input.targetMask) targetMasks.push(input.targetMask);
          const evalRes = evaluatePeopleWithSurroundings(
            source, candidate, frame, Lc, protectedPeopleInstances, allPersonMasks, targetMasks, e, thresholds,
          );
          personSafety = evalRes.safety;
          peopleFailed = evalRes.anyFailed;
          peopleUnchecked = evalRes.anyUnchecked;
        }
      }
    }
  } else if (hasProducts || hasAnyPersonPixels) {
    // Large photograph path (long edge > 1400 px):
    // - People and frame-level dE run on a bounded working size (long edge <= 1400 px) with scaled pixel thresholds
    //   and a single reused Lab conversion, avoiding multi-second 12 MP full-frame SSIM/Canny/distance passes.
    // - Products (when present) run at full resolution inside a TILE-aligned padded crop around the product union,
    //   reusing the working frame's exterior change fraction for occlusion-aware background-isolation checks.
    const scale = IDENTITY_GATE_PERSON_WORK_MAX_LONG_EDGE / maxDim;
    const workW = Math.max(1, Math.round(W * scale));
    const workH = Math.max(1, Math.round(H * scale));
    const workN = workW * workH;
    const workE = identityErodeRadius(workW, workH);
    const workSrc = downscaleRgbaBox(source, W, H, workW, workH);
    const workCand = downscaleRgbaBox(candidate, W, H, workW, workH);

    // Partition detected people: any person below the tile-meaningful size cutoff (at native size OR after
    // downscaling) stays on a native-resolution padded crop so small people are never downscaled further.
    const nativePeopleEntries = hasAnyPersonPixels
      ? protectedPeopleInstances
        .map(instance => {
          const binMask = toBinary(instance.mask, N);
          const bbox = maskBBox(binMask, W, H);
          return { instance, binMask, bbox };
        })
        .filter(entry => entry.bbox.count > 0)
      : [];
    const nativeCropPeople: typeof nativePeopleEntries = [];
    const workPeopleEntries: typeof nativePeopleEntries = [];
    for (const entry of nativePeopleEntries) {
      const bboxW = entry.bbox.maxX - entry.bbox.minX + 1;
      const bboxH = entry.bbox.maxY - entry.bbox.minY + 1;
      const scaledLong = Math.max(bboxW, bboxH) * scale;
      const scaledShort = Math.min(bboxW, bboxH) * scale;
      if (
        isSmallPersonBBox(entry.bbox)
        || scaledLong < IDENTITY_GATE_SMALL_PERSON_MAX_LONG_EDGE
        || scaledShort < IDENTITY_GATE_SMALL_PERSON_MIN_SHORT_EDGE
      ) {
        nativeCropPeople.push(entry);
      } else {
        workPeopleEntries.push(entry);
      }
    }

    let workFrame: Frame | null = null;
    let workLc: Float32Array | null = null;
    let workDeRaw: Float32Array;
    if (workPeopleEntries.length > 0) {
      const built = buildFrame(workSrc, workCand, workW, workH);
      workFrame = built.frame;
      workLc = built.Lc;
      workDeRaw = workFrame.de;
    } else {
      const labS = blurredLab(workSrc, workW, workH), labC = blurredLab(workCand, workW, workH);
      workDeRaw = new Float32Array(workN);
      for (let i = 0; i < workN; i++) workDeRaw[i] = ciede2000(labS[i * 3]!, labS[i * 3 + 1]!, labS[i * 3 + 2]!, labC[i * 3]!, labC[i * 3 + 1]!, labC[i * 3 + 2]!);
    }
    const sortedWork = Float32Array.from(workDeRaw).sort();
    frameP95 = round(sortedPercentile(sortedWork, 95), 3);
    frameMedian = round(sortedPercentile(sortedWork, 50), 3);

    if (hasProducts) {
      const rawProductUnion = productsAll.length > 0 ? unionMask(productsAll.map(instance => instance.mask), N) : null;
      const workProductUnion = rawProductUnion ? downscaleMask(rawProductUnion, W, H, workW, workH) : null;
      const backgroundReplaced = workProductUnion !== null && exteriorChangedFraction(workDeRaw, workProductUnion) >= PRODUCT_BG_REPLACED_MIN_EXTERIOR_FRAC;
      const prodUnion = unionMask([hueRegion, letteringRegion].filter((m): m is Uint8Array => nonEmpty(m)), N)!;
      const pb = maskBBox(prodUnion, W, H);
      const pad = 16;
      const px0 = Math.floor(Math.max(0, pb.minX - pad) / TILE) * TILE;
      const py0 = Math.floor(Math.max(0, pb.minY - pad) / TILE) * TILE;
      const px1 = Math.min(W, Math.ceil(Math.min(W, pb.maxX + 1 + pad) / TILE) * TILE);
      const py1 = Math.min(H, Math.ceil(Math.min(H, pb.maxY + 1 + pad) / TILE) * TILE);
      const pw = px1 - px0, ph = py1 - py0;
      const prodSrc = sliceRgba(source, W, px0, py0, pw, ph);
      const prodCand = sliceRgba(candidate, W, px0, py0, pw, ph);
      const { frame: prodFrame } = buildFrame(prodSrc, prodCand, pw, ph);
      const hueCrop = hueRegion ? sliceU8(hueRegion, W, px0, py0, pw, ph) : null;
      const effectiveHueCrop = hueCrop ? (backgroundReplaced ? filterOccludedProductPixels(prodFrame, hueCrop) : hueCrop) : null;
      const letCrop = letteringRegion === hueRegion ? hueCrop : (letteringRegion ? sliceU8(letteringRegion, W, px0, py0, pw, ph) : null);
      if (effectiveHueCrop) {
        products = regionMetrics(prodFrame, effectiveHueCrop);
        if (products) productHueDidFail = productHueFailed(prodFrame, effectiveHueCrop, products, backgroundReplaced, thresholds);
      }
      if (letCrop) lettering = letCrop === effectiveHueCrop ? (products ? { text_tiles: products.text_tiles, edge_change: products.edge_change, edge_f1: products.edge_f1 } : null) : (nonEmpty(letCrop) ? textProxy(prodFrame, letCrop) : null);
    }

    if (nativePeopleEntries.length > 0) {
      const allWorkPersonMasks = nativePeopleEntries.map(entry => downscaleMask(entry.binMask, W, H, workW, workH));
      const workTargetMasks: Uint8Array[] = productsAll.filter(isTarget).map(instance => downscaleMask(instance.mask, W, H, workW, workH));
      if (input.targetMask) workTargetMasks.push(downscaleMask(input.targetMask, W, H, workW, workH));
      const evalParts: PeopleEvaluationResult[] = [];

      if (workPeopleEntries.length > 0 && workFrame && workLc) {
        const workPeopleInstances: IdentityInstance[] = workPeopleEntries.map(entry => {
          const fb = entry.instance.faceBox;
          return {
            ...entry.instance,
            mask: downscaleMask(entry.binMask, W, H, workW, workH),
            ...(fb ? { faceBox: { x0: fb.x0 * workW / W, y0: fb.y0 * workH / H, x1: fb.x1 * workW / W, y1: fb.y1 * workH / H } } : {}),
          };
        });
        const rawWorkUnion = unionMask(workPeopleInstances.map(i => i.mask), workN);
        const erodedWorkPeople = rawWorkUnion && rawWorkUnion.some(Boolean) ? erode(rawWorkUnion, workW, workH, workE) : null;
        const workPeopleRegion = nonEmpty(erodedWorkPeople) ? erodedWorkPeople : (nonEmpty(rawWorkUnion) ? rawWorkUnion : null);
        if (workPeopleRegion) {
          people = regionMetrics(workFrame, workPeopleRegion);
          if (people) {
            const scaledThresholds: IdentityGateThresholds = {
              ...thresholds,
              personEdgeBandNominalPx: Math.max(1, Math.round(thresholds.personEdgeBandNominalPx * scale)),
              personEdgeBandMaxPx: Math.max(3, Math.round(thresholds.personEdgeBandMaxPx * scale)),
              personSeamMinPixels: Math.max(6, Math.round(thresholds.personSeamMinPixels * scale * scale)),
            };
            evalParts.push(evaluatePeopleWithSurroundings(
              workSrc, workCand, workFrame, workLc, workPeopleInstances, allWorkPersonMasks, workTargetMasks, workE, scaledThresholds,
            ));
          }
        }
      }

      if (nativeCropPeople.length > 0) {
        const workAllPeopleRaw = unionMask(allWorkPersonMasks, workN) ?? new Uint8Array(workN);
        const workGuardPx = Math.max(3, Math.min(6, Math.round(0.004 * Math.max(workW, workH))));
        const workAllPeopleDilated = workAllPeopleRaw.some(Boolean) ? dilate(workAllPeopleRaw, workW, workH, workGuardPx) : new Uint8Array(workN);
        const workTargetExcluded = unionMask(workTargetMasks, workN);
        const nativeTargetBins: Uint8Array[] = productsAll.filter(isTarget).map(instance => toBinary(instance.mask, N));
        if (input.targetMask) nativeTargetBins.push(toBinary(input.targetMask, N));
        const nativeGuardPx = Math.max(3, Math.min(6, Math.round(0.004 * Math.max(W, H))));

        for (const entry of nativeCropPeople) {
          const { instance, binMask, bbox } = entry;
          const bboxW = bbox.maxX - bbox.minX + 1;
          const bboxH = bbox.maxY - bbox.minY + 1;
          const ringOuter = Math.max(24, Math.min(96, Math.round(0.30 * Math.max(bboxW, bboxH))));
          const cropPad = ringOuter + nativeGuardPx + 4;
          const nx0 = Math.max(0, bbox.minX - cropPad);
          const ny0 = Math.max(0, bbox.minY - cropPad);
          const nx1 = Math.min(W, bbox.maxX + 1 + cropPad);
          const ny1 = Math.min(H, bbox.maxY + 1 + cropPad);
          const nw = nx1 - nx0, nh = ny1 - ny0;
          const cropSrc = sliceRgba(source, W, nx0, ny0, nw, nh);
          const cropCand = sliceRgba(candidate, W, nx0, ny0, nw, nh);
          const cropMask = sliceU8(binMask, W, nx0, ny0, nw, nh);
          const cropAllPersonMasks: Uint8Array[] = [];
          for (const other of nativePeopleEntries) {
            if (other.bbox.maxX < nx0 || other.bbox.minX >= nx1 || other.bbox.maxY < ny0 || other.bbox.minY >= ny1) continue;
            cropAllPersonMasks.push(other === entry ? cropMask : sliceU8(other.binMask, W, nx0, ny0, nw, nh));
          }
          const cropTargetMasks = nativeTargetBins.map(mask => sliceU8(mask, W, nx0, ny0, nw, nh));
          const { frame: nativeFrame, Lc: nativeLc } = buildFrame(cropSrc, cropCand, nw, nh);
          const nativeRegion = regionMetrics(nativeFrame, cropMask);
          if (nativeRegion && (people === null || nativeRegion.de_p95 > people.de_p95 || nativeRegion.ssim < people.ssim)) {
            if (people === null) people = nativeRegion;
          }
          const fb = instance.faceBox;
          const croppedInstance: IdentityInstance = {
            ...instance,
            mask: cropMask,
            ...(fb ? { faceBox: { x0: fb.x0 - nx0, y0: fb.y0 - ny0, x1: fb.x1 - nx0, y1: fb.y1 - ny0 } } : {}),
          };
          const globalOutside: GlobalSurroundingsContext = {
            source: workSrc,
            candidate: workCand,
            w: workW,
            h: workH,
            allPeopleRaw: workAllPeopleRaw,
            allPeopleDilated: workAllPeopleDilated,
            targetExcluded: workTargetExcluded,
            nativeW: W,
            nativeH: H,
            cropOffsetX: nx0,
            cropOffsetY: ny0,
          };
          evalParts.push(evaluatePeopleWithSurroundings(
            cropSrc, cropCand, nativeFrame, nativeLc, [croppedInstance], cropAllPersonMasks, cropTargetMasks, e, thresholds, globalOutside,
          ));
        }
      }

      if (evalParts.length > 0) {
        const merged = mergePeopleEvaluationResults(evalParts);
        personSafety = merged.safety;
        peopleFailed = merged.anyFailed;
        peopleUnchecked = merged.anyUnchecked;
      }
    }
  }

  const measured: IdentityGateCheck[] = [], failures: IdentityGateFailure[] = [], reasons: string[] = [];
  if (products) {
    measured.push('product-hue');
    if (hard.productHue && productHueDidFail) { failures.push('product-hue'); reasons.push(IDENTITY_GATE_REASONS.productHue); }
  } else unmeasured['product-hue'] = hueExcludedByTarget
    ? 'protected product region is inside the edited area'
    : hueRegion ? 'protected product region is empty after erosion' : 'no protected product mask';
  if (lettering && lettering.edge_f1 !== null) {
    measured.push('product-lettering');
    if (hard.productLettering && lettering.edge_f1 < thresholds.productLetteringEdgeF1) { failures.push('product-lettering'); reasons.push(IDENTITY_GATE_REASONS.productLettering); }
  } else unmeasured['product-lettering'] = !letteringRegion ? 'no product mask' : !nonEmpty(letteringRegion) ? 'product region is empty after erosion' : 'no text tile';
  if (people && !peopleUnchecked) {
    measured.push('person-identity');
    const safetyReasons = personSafety?.reasons ?? [];
    if (hard.personIdentity && (peopleFailed || safetyReasons.length > 0)) {
      failures.push('person-identity');
      if (safetyReasons.length > 0) reasons.push(...safetyReasons);
      else reasons.push(IDENTITY_GATE_REASONS.personChanged);
    }
  } else if (peopleUnchecked) {
    unmeasured['person-identity'] = 'people could not be checked';
    if (hard.personIdentity) {
      failures.push('person-identity');
      reasons.push('people could not be checked');
    }
  } else unmeasured['person-identity'] = input.expectPeople
    ? 'people could not be checked'
    : hasAnyPersonPixels ? 'protected person region is empty after erosion' : 'no protected person mask';

  let collateral: IdentityGateMetrics['collateral'] = null;
  if (input.collateralRegions) {
    let report: CollateralGateReport | null = null;
    try { report = evaluateCollateralGate(source, candidate, input.collateralRegions); } catch { report = null; }
    if (report) {
      const strong = report.findings.filter(f => f.severity === 'strong' && IDENTITY_GATE_COLLATERAL_STRONG.includes(f.metric)).map(f => ({ metric: f.metric, value: f.value, threshold: f.threshold }));
      collateral = { strong };
      measured.push('collateral-strong');
      if (strong.length) { failures.push('collateral-strong'); reasons.push(IDENTITY_GATE_REASONS.collateralStrong); }
    } else unmeasured['collateral-strong'] = 'collateral gate could not evaluate the regions';
  } else unmeasured['collateral-strong'] = 'no collateral regions';

  const noteList: string[] = [...(personSafety?.notes ?? [])];
  if ((input.expectPeople && !people) || peopleUnchecked) {
    if (!noteList.includes('people could not be checked')) noteList.push('people could not be checked');
  }
  const notes = noteList.length > 0 ? noteList : undefined;
  return { pass: failures.length === 0, failures, reasons, ...(notes ? { notes } : {}), measured, metrics: { width: W, height: H, erode_px: e, frame_de_p95: frameP95, frame_de_median: frameMedian, products, lettering, people, personSafety, collateral, unmeasured } };
}
