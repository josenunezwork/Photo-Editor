/**
 * Deterministic identity gate for generated deliverables (pure, CPU only): hard-blocks only obvious failures, namely
 * product hue drift, product lettering loss and a changed person. It is a TypeScript port of the runner's offline scorer
 * eval/pool/identity_score.py (X5 salsbury-pool, 2026-11-05) and reuses collateralGate.ts for the colour science,
 * blur, erosion, dilation and Canny edges.
 *
 * Measurement (identical to the Python scorer). Each region is the union of its protected instance masks, eroded by
 * e = max(2, round(0.004 * max(H, W))) px (Python round: half to even), so the subject edge band where defringe and halo
 * fixes are allowed is excluded. Inside the region: CIEDE2000 per pixel after a sigma-1 Gaussian of both images
 * (de_median, de_p95, de_frac_gt5), the signed mean Lab shift (dL, da, db), the mean SSIM of unblurred L* (data range
 * 100, Gaussian window sigma 1.5, truncate 3.5, reflect), and a lettering proxy: 16 px tiles at least 75% inside the
 * region whose source Canny edge density is at least max(0.08, the region's 80th percentile); edge_change is the mean
 * |density_cand - density_src| / density_src and edge_f1 the F1 of candidate against source edges with 1 px tolerance.
 * Canny is a port of skimage.feature.canny(sigma 1, low 4, high 10) on unblurred L*: constant-mode Gaussian with
 * bleed-over normalisation, unscaled scipy Sobel, bilinear non-maximum suppression inside a 1 px frame, 8-connected
 * hysteresis. collateralGate's cannyEdges (nearest-direction suppression, reflect border) is a different detector: on
 * noisy content its edge_f1 differed from the scorer's by up to 0.03, outside the 0.01 parity bound, so it is not reused
 * here. The parity script eval/pool/identity-gate-parity.mjs reports the agreement on the pool.
 *
 * HARD rules (frozen 2026-11-06, calibrated on eval/pool/scores/backfill.json: 224 delivered images over 43 runs, and
 * eval/pool/product-drift-pairs.json: 12 frozen drift pairs, plus the 67 non-tie control label pairs):
 * - product-hue: protected products de_p95 >= 5. Pre-registered 2026-11-05: the loser is flagged on 9/9 colour or
 *   lettering drift pairs and on 1/67 control pairs (pair 22, lost on shadows, with faint product changes); it flags
 *   12/224 delivered backfill images (whole-product re-grades on s05, s02 and s04).
 * - product-lettering: products edge_f1 < 0.9945 on text tiles. MEASUREMENT ONLY. Pre-registered rule: the largest
 *   T_l that flags at most 1/67 control losers. Control losers' edge_f1 starts 0.9908, 0.9945, 0.9949, so T_l = 0.9945
 *   (flags 1/67). The drift losers not already caught by product-hue are the three s08 smudge pairs at edge_f1 0.9986,
 *   0.9986 and 0.9995, so T_l separates no drift pair beyond product-hue and the rule ships measured, not hard.
 *   Delivered backfill edge_f1 min 0.8829 (13/224 under T_l; the lowest values are product-hue catches).
 * - person-identity: protected people ssim < 0.6 OR de_p95 >= 15 ("obvious only": there are no labelled person-drift
 *   pairs yet). Backfill people (129 delivered images with a person mask): ssim p50 0.9968, p1 0.9659, min 0.9291;
 *   de_p95 p50 0.457, p99 6.64, max 8.13. The rule flags 0 delivered images.
 * - collateral-strong (only when the caller passes collateral regions): any collateralGate v2 strong finding on
 *   a_task_comparea or c_halo_dL_max, the tier calibrated at 0/42 blind winners, so visible new artifacts are blocked
 *   deterministically instead of by the critic.
 *
 * Limits. There is no face detector: the eroded SAM 'person' mask stands in for the face and body. A region with no mask,
 * or one that becomes empty after erosion, is unmeasured: it is left out of `measured` and never fails. A lettering proxy
 * with no qualifying text tile is unmeasured. Mismatched buffer sizes fail as 'dimensions'; the function never throws.
 * Instances marked role 'target' (for a colorway or recolor job, the recolored product) are exempt from the hue and
 * identity checks; target products still count for lettering, which is measured over every product.
 */
import { blurredLab, ciede2000, dilate, erode, evaluateCollateralGate, lightnessPlane, toBinary, type CollateralGateReport, type CollateralMetric, type CollateralRegions } from './collateralGate';
import { squaredDistanceTransform } from './targetBoxes';

export const IDENTITY_GATE_VERSION = 2;
/**
 * Thresholds for product identity and person safety.
 * Person safety measures the person region itself (every interior pixel, regardless of colour or complexion), with a
 * stricter band for the head/face than for the body. Calibrated against Attempt B (left head ab ~6.4, chroma loss
 * ~41%; right head ab ~4.4, chroma loss ~24.5%) vs gentle luminance harmonisations (head ab <=1.9, chroma loss <=7%).
 */
export const IDENTITY_GATE_THRESHOLDS = Object.freeze({
  productHueDeP95: 5,
  productLetteringEdgeF1: 0.9945,
  personSsim: 0.6,
  personDeP95: 15,
  personHeadAbMean: 3.0,
  personHeadHueDeg: 5.5,
  personHeadChromaLoss: 0.12,
  personBodyAbMean: 5.5,
  personBodyHueDeg: 10.0,
  personBodyChromaLoss: 0.24,
  personSeamLabJump: 3.5,
  personSeamMinPixels: 12,
  personEdgeBandNominalPx: 2,
  personEdgeBandMaxPx: 8,
  personEdgeBandSevereFrac: 0.02,
  personEdgeBandExcessDeP95: 5.0,
  personEdgeBandMinDeP95: 10.0,
  personFaceSsim: 0.85,
  personFaceEdgeF1: 0.85,
});
export type IdentityGateThresholds = { readonly [K in keyof typeof IDENTITY_GATE_THRESHOLDS]: number };
export const IDENTITY_GATE_REASONS = Object.freeze({
  productHue: 'product colour shifted',
  productLettering: 'product lettering degraded',
  personToneShifted: 'person colour tone shifted',
  personGreyed: 'person lost colour and turned grey',
  personSeam: 'visible seam inside the person region',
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
  /** Optional detector face box in pixel coordinates; when absent, the top portion of the person mask defines the head band. */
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
  readonly head_px: number;
  readonly body_px: number;
  readonly head_ab_mean: number;
  readonly head_hue_deg: number;
  readonly head_chroma_loss: number;
  readonly head_tile_ab_p95: number;
  readonly head_tile_ab_max: number;
  readonly head_combined_max: number;
  readonly body_ab_mean: number;
  readonly body_hue_deg: number;
  readonly body_chroma_loss: number;
  readonly body_tile_ab_p95: number;
  readonly body_tile_ab_max: number;
  readonly body_combined_max: number;
  readonly seam_lab_p98: number;
  readonly edge_band_de_p95: number;
  readonly edge_band_excess_de_p95: number;
  readonly edge_band_severe_frac: number;
  readonly face_ssim: number | null;
  readonly face_edge_f1: number | null;
  readonly global_transform_applied: boolean;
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
  /** collateralGate regions; when present the gate also fails on its strong a_task_comparea / c_halo_dL_max findings. */
  readonly collateralRegions?: CollateralRegions | null;
  /** True when the request or plan indicates people are present; if no person mask is detected, reports 'people could not be checked'. */
  readonly expectPeople?: boolean;
}
export interface IdentityGateOptions {
  readonly thresholds?: IdentityGateThresholds;
  readonly hardRules?: Readonly<Record<keyof typeof IDENTITY_GATE_HARD_RULES, boolean>>;
}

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
  const radius = (weights.length - 1) >> 1, out = new Float32Array(w * h), n = alongX ? w : h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const at = alongX ? x : y;
    let s = 0;
    for (let k = -radius; k <= radius; k++) {
      let j = at + k;
      if (j < 0 || j >= n) { if (mode === 'constant') continue; j = reflect(j, n); }
      s += weights[k + radius]! * plane[alongX ? y * w + j : j * w + x]!;
    }
    out[y * w + x] = s;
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

interface Frame { readonly w: number; readonly h: number; readonly labS: Float32Array; readonly labC: Float32Array; readonly de: Float32Array; readonly ssim: Float64Array; readonly edgesS: Uint8Array; readonly edgesC: Uint8Array }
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

/** Solves A (4x4) * X (4x3) = B (4x3) via Gaussian elimination with partial pivoting; returns null if singular. */
function solve4x4Multi3(A: Float64Array, B: Float64Array): Float64Array | null {
  const m = new Float64Array(4 * 7);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) m[r * 7 + c] = A[r * 4 + c]!;
    for (let c = 0; c < 3; c++) m[r * 7 + 4 + c] = B[r * 3 + c]!;
  }
  for (let col = 0; col < 4; col++) {
    let pivot = col, best = Math.abs(m[col * 7 + col]!);
    for (let r = col + 1; r < 4; r++) {
      const v = Math.abs(m[r * 7 + col]!);
      if (v > best) { best = v; pivot = r; }
    }
    if (!(best > 1e-12)) return null;
    if (pivot !== col) {
      for (let c = col; c < 7; c++) {
        const tmp = m[col * 7 + c]!; m[col * 7 + c] = m[pivot * 7 + c]!; m[pivot * 7 + c] = tmp;
      }
    }
    const inv = 1 / m[col * 7 + col]!;
    for (let c = col; c < 7; c++) m[col * 7 + c]! *= inv;
    for (let r = 0; r < 4; r++) {
      if (r === col) continue;
      const f = m[r * 7 + col]!;
      if (f === 0) continue;
      for (let c = col; c < 7; c++) m[r * 7 + c]! -= f * m[col * 7 + c]!;
    }
  }
  const out = new Float64Array(12);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) out[r * 3 + c] = m[r * 7 + 4 + c]!;
  return out;
}

/**
 * Robustly estimates a global sRGB 3x3+bias affine colour transform from non-person (and non-target) scene pixels via
 * IRLS with Cauchy weights and gentle ridge regularization toward identity. Returns the scene-predicted RGBA buffer
 * `expected`, or null when the scene itself did not materially change (meaning identity is the global transform).
 */
function estimateGlobalSceneExpected(
  source: Uint8Array,
  candidate: Uint8Array,
  w: number,
  h: number,
  personMasks: readonly Uint8Array[],
  targetMasks: readonly Uint8Array[],
): Uint8Array | null {
  const N = w * h;
  const personUnion = unionMask(personMasks, N);
  const excluded = personUnion ? dilate(personUnion, w, h, 4) : new Uint8Array(N);
  const targetUnion = unionMask(targetMasks, N);
  if (targetUnion) for (let i = 0; i < N; i++) if (targetUnion[i]) excluded[i] = 1;

  let nonExcluded = 0;
  for (let i = 0; i < N; i++) if (!excluded[i]) nonExcluded++;
  if (nonExcluded < 64) return null;

  const stride = Math.max(1, Math.floor(Math.sqrt(nonExcluded / 8000)));
  const allIndices: number[] = [];
  const diffs: number[] = [];
  for (let y = 0; y < h; y += stride) {
    const row = y * w;
    for (let x = 0; x < w; x += stride) {
      const i = row + x;
      if (excluded[i]) continue;
      const p = i * 4;
      const d = Math.max(
        Math.abs(candidate[p]! - source[p]!),
        Math.abs(candidate[p + 1]! - source[p + 1]!),
        Math.abs(candidate[p + 2]! - source[p + 2]!),
      );
      allIndices.push(i);
      diffs.push(d);
    }
  }
  if (allIndices.length < 64) return null;
  if (sortedPercentile(Float64Array.from(diffs).sort(), 95) < 0.5) return null;

  // Exclude clipped candidate highlights/shadows when plenty of unclipped samples exist so contrast/brighten slopes fit cleanly.
  const unclipped: number[] = [];
  for (const i of allIndices) {
    const p = i * 4;
    const r = candidate[p]!, g = candidate[p + 1]!, b = candidate[p + 2]!;
    if (r > 2 && g > 2 && b > 2 && r < 253 && g < 253 && b < 253) unclipped.push(i);
  }
  const samples = unclipped.length >= 256 ? unclipped : allIndices;
  const M = samples.length;
  const sx = new Float64Array(M * 3), cy = new Float64Array(M * 3);
  for (let k = 0; k < M; k++) {
    const p = samples[k]! * 4;
    sx[k * 3] = source[p]! / 255; sx[k * 3 + 1] = source[p + 1]! / 255; sx[k * 3 + 2] = source[p + 2]! / 255;
    cy[k * 3] = candidate[p]! / 255; cy[k * 3 + 1] = candidate[p + 1]! / 255; cy[k * 3 + 2] = candidate[p + 2]! / 255;
  }

  const weights = new Float64Array(M).fill(1);
  const residuals = new Float64Array(M);
  const A = new Float64Array(16), B = new Float64Array(12);
  let theta: Float64Array | null = null;

  for (let iter = 0; iter < 8; iter++) {
    A.fill(0); B.fill(0);
    let sw = 0;
    for (let k = 0; k < M; k++) {
      const wt = weights[k]!;
      sw += wt;
      const x0 = sx[k * 3]!, x1 = sx[k * 3 + 1]!, x2 = sx[k * 3 + 2]!;
      const y0 = cy[k * 3]!, y1 = cy[k * 3 + 1]!, y2 = cy[k * 3 + 2]!;
      const wx0 = wt * x0, wx1 = wt * x1, wx2 = wt * x2;
      A[0]! += wx0 * x0; A[1]! += wx0 * x1; A[2]! += wx0 * x2; A[3]! += wx0;
      A[5]! += wx1 * x1; A[6]! += wx1 * x2; A[7]! += wx1;
      A[10]! += wx2 * x2; A[11]! += wx2;
      A[15]! += wt;
      B[0]! += wx0 * y0; B[1]! += wx0 * y1; B[2]! += wx0 * y2;
      B[3]! += wx1 * y0; B[4]! += wx1 * y1; B[5]! += wx1 * y2;
      B[6]! += wx2 * y0; B[7]! += wx2 * y1; B[8]! += wx2 * y2;
      B[9]! += wt * y0;  B[10]! += wt * y1; B[11]! += wt * y2;
    }
    A[4] = A[1]!; A[8] = A[2]!; A[9] = A[6]!; A[12] = A[3]!; A[13] = A[7]!; A[14] = A[11]!;
    // Gentle ridge toward identity so rank-deficient (solid/grey) scenes stay well-posed without pulling away from B&W.
    const rMat = 1e-5 * Math.max(1, sw), rBias = 1e-8 * Math.max(1, sw);
    A[0]! += rMat; A[5]! += rMat; A[10]! += rMat; A[15]! += rBias;
    B[0]! += rMat; B[4]! += rMat; B[8]! += rMat;

    const solved = solve4x4Multi3(A, B);
    if (!solved) return null;
    theta = solved;

    for (let k = 0; k < M; k++) {
      const x0 = sx[k * 3]!, x1 = sx[k * 3 + 1]!, x2 = sx[k * 3 + 2]!;
      const p0 = Math.max(0, Math.min(1, x0 * theta[0]! + x1 * theta[3]! + x2 * theta[6]! + theta[9]!));
      const p1 = Math.max(0, Math.min(1, x0 * theta[1]! + x1 * theta[4]! + x2 * theta[7]! + theta[10]!));
      const p2 = Math.max(0, Math.min(1, x0 * theta[2]! + x1 * theta[5]! + x2 * theta[8]! + theta[11]!));
      residuals[k] = Math.hypot((cy[k * 3]! - p0) * 255, (cy[k * 3 + 1]! - p1) * 255, (cy[k * 3 + 2]! - p2) * 255);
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
  // Require a coherent whole-scene global transform: at least 90% of sampled non-person pixels must obey the fitted
  // affine transform within 10 RGB units. Local background/product edits (bimodal scene changes) are not global edits.
  if (sortedPercentile(Float64Array.from(residuals).sort(), 90) > 10.0) return null;

  const expected = new Uint8Array(source.length);
  const t00 = theta[0]!, t01 = theta[1]!, t02 = theta[2]!;
  const t10 = theta[3]!, t11 = theta[4]!, t12 = theta[5]!;
  const t20 = theta[6]!, t21 = theta[7]!, t22 = theta[8]!;
  const b0 = theta[9]!, b1 = theta[10]!, b2 = theta[11]!;
  for (let i = 0; i < N; i++) {
    const p = i * 4;
    const x0 = source[p]! / 255, x1 = source[p + 1]! / 255, x2 = source[p + 2]! / 255;
    expected[p] = Math.max(0, Math.min(255, Math.round((x0 * t00 + x1 * t10 + x2 * t20 + b0) * 255)));
    expected[p + 1] = Math.max(0, Math.min(255, Math.round((x0 * t01 + x1 * t11 + x2 * t21 + b1) * 255)));
    expected[p + 2] = Math.max(0, Math.min(255, Math.round((x0 * t02 + x1 * t12 + x2 * t22 + b2) * 255)));
    expected[p + 3] = source[p + 3]!;
  }
  return expected;
}

interface BandTileSummary {
  readonly abMax: number;
  readonly abP95: number;
  readonly hueMax: number;
  readonly chromaLossMax: number;
  readonly combinedMax: number;
  readonly toneTriggered: boolean;
  readonly greyTriggered: boolean;
}

/**
 * Measures colour shift locally over 50%-overlapping tiles inside a band mask (`bandCode`: 1 = head, 2 = body)
 * so localized damage (half a face or a greyed hand) is never diluted by averaging over the whole person.
 */
function measureBandTiles(
  labRef: Float32Array,
  labCand: Float32Array,
  interiorBand: Uint8Array,
  w: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  bandCode: 1 | 2,
  tileSize: number,
  tAb: number,
  tHue: number,
  tChromaLoss: number,
): BandTileSummary {
  const stride = Math.max(4, tileSize >> 1);
  const minPx = Math.max(24, Math.ceil(0.5 * tileSize * tileSize));
  const abList: number[] = [];
  let abMax = 0, hueMax = 0, chromaLossMax = 0, combinedMax = 0;
  let toneTriggered = false, greyTriggered = false;

  const evalBox = (bx0: number, by0: number, bx1: number, by1: number, requiredPx: number): boolean => {
    let n = 0, abSum = 0, csSum = 0, ccSum = 0, asSum = 0, bsSum = 0, acSum = 0, bcSum = 0;
    for (let y = by0; y < by1; y++) {
      const row = y * w;
      for (let x = bx0; x < bx1; x++) {
        const i = row + x;
        if (interiorBand[i] !== bandCode) continue;
        n++;
        const as = labRef[i * 3 + 1]!, bs = labRef[i * 3 + 2]!;
        const ac = labCand[i * 3 + 1]!, bc = labCand[i * 3 + 2]!;
        abSum += Math.hypot(ac - as, bc - bs);
        const cs = Math.hypot(as, bs), cc = Math.hypot(ac, bc);
        if (cs >= 8) { csSum += cs; ccSum += cc; }
        asSum += as; bsSum += bs; acSum += ac; bcSum += bc;
      }
    }
    if (n < requiredPx) return false;
    const ab = abSum / n;
    const meanAs = asSum / n, meanBs = bsSum / n, meanAc = acSum / n, meanBc = bcSum / n;
    const hue = Math.hypot(meanAs, meanBs) >= 8 && Math.hypot(meanAc, meanBc) >= 4
      ? wrapAngle180((Math.atan2(meanBc, meanAc) - Math.atan2(meanBs, meanAs)) * (180 / Math.PI))
      : 0;
    const chromaLoss = csSum > 1e-6 ? Math.max(0, (csSum - ccSum) / csSum) : 0;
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
 * Evaluates per-person safety on the person region itself (every interior pixel, regardless of complexion, greyscale or
 * scene tint): local tile grids with combined perceptual budgets for head and body, interior shift-seam detection,
 * edge-band smear past nominal defringe width, and facial-feature geometry.
 */
function evaluatePersonSafety(
  frame: Frame,
  personInstances: readonly IdentityInstance[],
  thresholds: IdentityGateThresholds,
  globalTransformApplied: boolean,
): IdentityPersonSafetyMetrics {
  const { w, h, labS, labC, ssim, edgesS, edgesC } = frame, N = w * h;
  const nominalSq = thresholds.personEdgeBandNominalPx * thresholds.personEdgeBandNominalPx;
  const interiorErodePx = thresholds.personEdgeBandNominalPx + 2;
  const interiorSq = interiorErodePx * interiorErodePx;
  const maxBandSq = thresholds.personEdgeBandMaxPx * thresholds.personEdgeBandMaxPx;
  const headEdgeErodeSq = (thresholds.personEdgeBandNominalPx + 1) * (thresholds.personEdgeBandNominalPx + 1);
  let totalHeadPx = 0, totalBodyPx = 0;
  let worstHeadAb = 0, worstHeadHue = 0, worstHeadChromaLoss = 0;
  let worstHeadTileAbP95 = 0, worstHeadTileAbMax = 0, worstHeadCombined = 0;
  let worstBodyAb = 0, worstBodyHue = 0, worstBodyChromaLoss = 0;
  let worstBodyTileAbP95 = 0, worstBodyTileAbMax = 0, worstBodyCombined = 0;
  let worstSeamP98 = 0, seamTriggered = false;
  let toneTriggered = false, greyTriggered = false;
  let worstEdgeDeP95 = 0, worstEdgeExcessP95 = 0, worstEdgeSevereFrac = 0;
  let worstFaceSsim: number | null = null, worstFaceEdgeF1: number | null = null;
  let edgesSDilated: Uint8Array | null = null, edgesCDilated: Uint8Array | null = null;
  const notes: string[] = [];

  for (const instance of personInstances) {
    const mask = toBinary(instance.mask, N);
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
    if (count === 0) continue;
    const outside = new Uint8Array(N);
    for (let i = 0; i < N; i++) outside[i] = mask[i] ? 0 : 1;
    const distSq = squaredDistanceTransform(outside, w, h);
    const bboxW = maxX - minX + 1;
    const bboxH = maxY - minY + 1;
    const headCutoffY = minY + Math.floor(0.28 * bboxH);
    const fb = instance.faceBox;
    let useFaceBox = false;
    if (fb && Number.isFinite(fb.x0) && Number.isFinite(fb.y0) && Number.isFinite(fb.x1) && Number.isFinite(fb.y1) && fb.x1 > fb.x0 && fb.y1 > fb.y0) {
      const fx0 = Math.max(0, Math.floor(fb.x0)), fy0 = Math.max(0, Math.floor(fb.y0));
      const fx1 = Math.min(w, Math.ceil(fb.x1)), fy1 = Math.min(h, Math.ceil(fb.y1));
      let fbInterior = 0;
      for (let y = fy0; y < fy1 && fbInterior < 16; y++) {
        for (let x = fx0; x < fx1 && fbInterior < 16; x++) {
          const i = y * w + x;
          if (mask[i] && distSq[i]! > nominalSq) fbInterior++;
        }
      }
      useFaceBox = fbInterior >= 16;
    }

    let deepInteriorCount = 0;
    for (let y = minY; y <= maxY && deepInteriorCount < 32; y++) {
      const row = y * w;
      for (let x = minX; x <= maxX && deepInteriorCount < 32; x++) {
        if (mask[row + x] && distSq[row + x]! > interiorSq) deepInteriorCount++;
      }
    }
    const isSmallPerson = bboxH < 48 || bboxW < 16 || deepInteriorCount < 32;
    if (isSmallPerson) {
      const smallNote = 'Small person region checked without erosion using overall relative colour shift.';
      if (!notes.includes(smallNote)) notes.push(smallNote);
      let sN = 0, sAbSum = 0, sCsSum = 0, sCcSum = 0, sAsSum = 0, sBsSum = 0, sAcSum = 0, sBcSum = 0;
      let sHeadN = 0, sHeadAbSum = 0, sHeadCsSum = 0, sHeadCcSum = 0, sHeadAsSum = 0, sHeadBsSum = 0, sHeadAcSum = 0, sHeadBcSum = 0;
      for (let y = minY; y <= maxY; y++) {
        const row = y * w;
        for (let x = minX; x <= maxX; x++) {
          const i = row + x;
          if (!mask[i]) continue;
          const as = labS[i * 3 + 1]!, bs = labS[i * 3 + 2]!;
          const ac = labC[i * 3 + 1]!, bc = labC[i * 3 + 2]!;
          const dab = Math.hypot(ac - as, bc - bs);
          const cs = Math.hypot(as, bs), cc = Math.hypot(ac, bc);
          sN++; sAbSum += dab; sAsSum += as; sBsSum += bs; sAcSum += ac; sBcSum += bc;
          if (cs >= 8) { sCsSum += cs; sCcSum += cc; }
          const inHead = useFaceBox
            ? x >= fb!.x0 && x < fb!.x1 && y >= fb!.y0 && y < fb!.y1
            : y <= headCutoffY;
          if (inHead) {
            sHeadN++; sHeadAbSum += dab; sHeadAsSum += as; sHeadBsSum += bs; sHeadAcSum += ac; sHeadBcSum += bc;
            if (cs >= 8) { sHeadCsSum += cs; sHeadCcSum += cc; }
          }
        }
      }
      totalHeadPx += sHeadN;
      totalBodyPx += sN - sHeadN;
      const evalWholeSmall = (n: number, abSum: number, csSum: number, ccSum: number, asSum: number, bsSum: number, acSum: number, bcSum: number, tAb: number, tHue: number, tCloss: number, isHead: boolean) => {
        if (n <= 0) return;
        const ab = abSum / n;
        const mAs = asSum / n, mBs = bsSum / n, mAc = acSum / n, mBc = bcSum / n;
        const hue = Math.hypot(mAs, mBs) >= 8 && Math.hypot(mAc, mBc) >= 4
          ? wrapAngle180((Math.atan2(mBc, mAc) - Math.atan2(mBs, mAs)) * (180 / Math.PI))
          : 0;
        const closs = csSum > 1e-6 ? Math.max(0, (csSum - ccSum) / csSum) : 0;
        const combined = Math.hypot(ab / tAb, hue / tHue, closs / tCloss);
        if (isHead) {
          if (ab > worstHeadAb) worstHeadAb = ab;
          if (hue > worstHeadHue) worstHeadHue = hue;
          if (closs > worstHeadChromaLoss) worstHeadChromaLoss = closs;
          if (combined > worstHeadCombined) worstHeadCombined = combined;
        } else {
          if (ab > worstBodyAb) worstBodyAb = ab;
          if (hue > worstBodyHue) worstBodyHue = hue;
          if (closs > worstBodyChromaLoss) worstBodyChromaLoss = closs;
          if (combined > worstBodyCombined) worstBodyCombined = combined;
        }
        if (ab >= tAb || hue >= tHue || (combined >= 1.0 && Math.max(ab / tAb, hue / tHue) >= 0.5)) toneTriggered = true;
        if (closs >= tCloss || (combined >= 1.0 && closs / tCloss >= 0.5)) greyTriggered = true;
      };
      if (sHeadN >= 8) {
        evalWholeSmall(sHeadN, sHeadAbSum, sHeadCsSum, sHeadCcSum, sHeadAsSum, sHeadBsSum, sHeadAcSum, sHeadBcSum,
          thresholds.personHeadAbMean, thresholds.personHeadHueDeg, thresholds.personHeadChromaLoss, true);
      }
      evalWholeSmall(sN, sAbSum, sCsSum, sCcSum, sAsSum, sBsSum, sAcSum, sBcSum,
        thresholds.personHeadAbMean, thresholds.personHeadHueDeg, thresholds.personHeadChromaLoss, sHeadN < 8);
      continue;
    }

    const interiorBand = new Uint8Array(N); // 0 = outside/rim, 1 = head interior, 2 = body interior
    let headN = 0, headAbSum = 0, headHueSum = 0, headHueN = 0, headCsSum = 0, headCcSum = 0;
    let bodyN = 0, bodyAbSum = 0, bodyHueSum = 0, bodyHueN = 0, bodyCsSum = 0, bodyCcSum = 0;
    const ringVals: number[] = [], coreVals: number[] = [];
    let headInnerN = 0, headSsimSum = 0;
    let headNS = 0, headNC = 0, headTpC = 0, headTpS = 0;

    for (let y = minY; y <= maxY; y++) {
      const row = y * w;
      for (let x = minX; x <= maxX; x++) {
        const i = row + x;
        if (!mask[i]) continue;
        const d2 = distSq[i]!;
        const inHead = useFaceBox
          ? x >= fb!.x0 && x < fb!.x1 && y >= fb!.y0 && y < fb!.y1
          : y <= headCutoffY;
        const ls = labS[i * 3]!, as = labS[i * 3 + 1]!, bs = labS[i * 3 + 2]!;
        const lc = labC[i * 3]!, ac = labC[i * 3 + 1]!, bc = labC[i * 3 + 2]!;
        const de76 = Math.hypot(lc - ls, ac - as, bc - bs);
        if (d2 > nominalSq && d2 <= maxBandSq) ringVals.push(de76);
        else if (d2 > maxBandSq) coreVals.push(de76);

        if (d2 > interiorSq) {
          interiorBand[i] = inHead ? 1 : 2;
          const dab = Math.hypot(ac - as, bc - bs);
          const cs = Math.hypot(as, bs), cc = Math.hypot(ac, bc);
          const dh = cs >= 8 && cc >= 4 ? wrapAngle180((Math.atan2(bc, ac) - Math.atan2(bs, as)) * (180 / Math.PI)) : -1;
          if (inHead) {
            headN++; headAbSum += dab;
            if (cs >= 8) { headCsSum += cs; headCcSum += cc; }
            if (dh >= 0) { headHueSum += dh; headHueN++; }
          } else {
            bodyN++; bodyAbSum += dab;
            if (cs >= 8) { bodyCsSum += cs; bodyCcSum += cc; }
            if (dh >= 0) { bodyHueSum += dh; bodyHueN++; }
          }
        }
        if (inHead && d2 > headEdgeErodeSq) {
          headInnerN++;
          headSsimSum += ssim[i]!;
          if (edgesS[i] || edgesC[i]) {
            if (!edgesSDilated) { edgesSDilated = dilate(edgesS, w, h, 1); edgesCDilated = dilate(edgesC, w, h, 1); }
            if (edgesS[i]) { headNS++; if (edgesCDilated![i]) headTpS++; }
            if (edgesC[i]) { headNC++; if (edgesSDilated[i]) headTpC++; }
          }
        }
      }
    }

    totalHeadPx += headN;
    totalBodyPx += bodyN;
    if (headN > 0) {
      const abMean = headAbSum / headN;
      const hueMean = headHueN > 0 ? headHueSum / headHueN : 0;
      const chromaLoss = headCsSum > 1e-6 ? Math.max(0, (headCsSum - headCcSum) / headCsSum) : 0;
      if (abMean > worstHeadAb) worstHeadAb = abMean;
      if (hueMean > worstHeadHue) worstHeadHue = hueMean;
      if (chromaLoss > worstHeadChromaLoss) worstHeadChromaLoss = chromaLoss;
    }
    if (bodyN > 0) {
      const abMean = bodyAbSum / bodyN;
      const hueMean = bodyHueN > 0 ? bodyHueSum / bodyHueN : 0;
      const chromaLoss = bodyCsSum > 1e-6 ? Math.max(0, (bodyCsSum - bodyCcSum) / bodyCsSum) : 0;
      if (abMean > worstBodyAb) worstBodyAb = abMean;
      if (hueMean > worstBodyHue) worstBodyHue = hueMean;
      if (chromaLoss > worstBodyChromaLoss) worstBodyChromaLoss = chromaLoss;
    }

    // Local overlapping tile checks so single-region damage (half a face, a greyed hand) cannot be averaged away.
    const tileSize = Math.max(8, Math.min(16, Math.round(bboxH / 20)));
    if (headN > 0) {
      const headTiles = measureBandTiles(
        labS, labC, interiorBand, w, minX, minY, maxX + 1, maxY + 1, 1, tileSize,
        thresholds.personHeadAbMean, thresholds.personHeadHueDeg, thresholds.personHeadChromaLoss,
      );
      if (headTiles.abP95 > worstHeadTileAbP95) worstHeadTileAbP95 = headTiles.abP95;
      if (headTiles.abMax > worstHeadTileAbMax) worstHeadTileAbMax = headTiles.abMax;
      if (headTiles.combinedMax > worstHeadCombined) worstHeadCombined = headTiles.combinedMax;
      if (headTiles.toneTriggered) toneTriggered = true;
      if (headTiles.greyTriggered) greyTriggered = true;
    }
    if (bodyN > 0) {
      const bodyTiles = measureBandTiles(
        labS, labC, interiorBand, w, minX, minY, maxX + 1, maxY + 1, 2, tileSize,
        thresholds.personBodyAbMean, thresholds.personBodyHueDeg, thresholds.personBodyChromaLoss,
      );
      if (bodyTiles.abP95 > worstBodyTileAbP95) worstBodyTileAbP95 = bodyTiles.abP95;
      if (bodyTiles.abMax > worstBodyTileAbMax) worstBodyTileAbMax = bodyTiles.abMax;
      if (bodyTiles.combinedMax > worstBodyCombined) worstBodyCombined = bodyTiles.combinedMax;
      if (bodyTiles.toneTriggered) toneTriggered = true;
      if (bodyTiles.greyTriggered) greyTriggered = true;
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
        if (!interiorBand[i]) continue;
        let jump = 0;
        const il = i - halfStep, ir = i + halfStep;
        if (interiorBand[il] && interiorBand[ir]) {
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
        if (interiorBand[iu] && interiorBand[id]) {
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

    if (headInnerN >= 64) {
      const fSsim = headSsimSum / headInnerN;
      if (worstFaceSsim === null || fSsim < worstFaceSsim) worstFaceSsim = fSsim;
      if (headNS >= 16) {
        const prec = headTpC / Math.max(1, headNC), rec = headTpS / Math.max(1, headNS);
        const f1 = (2 * prec * rec) / Math.max(1e-9, prec + rec);
        if (worstFaceEdgeF1 === null || f1 < worstFaceEdgeF1) worstFaceEdgeF1 = f1;
      }
    }
  }

  const reasons: string[] = [];
  if (
    toneTriggered ||
    worstHeadAb >= thresholds.personHeadAbMean || worstHeadHue >= thresholds.personHeadHueDeg ||
    worstBodyAb >= thresholds.personBodyAbMean || worstBodyHue >= thresholds.personBodyHueDeg
  ) {
    reasons.push(IDENTITY_GATE_REASONS.personToneShifted);
  }
  if (
    greyTriggered ||
    worstHeadChromaLoss >= thresholds.personHeadChromaLoss || worstBodyChromaLoss >= thresholds.personBodyChromaLoss
  ) {
    reasons.push(IDENTITY_GATE_REASONS.personGreyed);
  }
  if (seamTriggered) {
    reasons.push(IDENTITY_GATE_REASONS.personSeam);
  }
  if (
    worstEdgeSevereFrac >= thresholds.personEdgeBandSevereFrac ||
    (worstEdgeExcessP95 >= thresholds.personEdgeBandExcessDeP95 && worstEdgeDeP95 >= thresholds.personEdgeBandMinDeP95)
  ) {
    reasons.push(IDENTITY_GATE_REASONS.edgesSmeared);
  }
  if (
    (worstFaceSsim !== null && worstFaceSsim < thresholds.personFaceSsim) ||
    (worstFaceEdgeF1 !== null && worstFaceEdgeF1 < thresholds.personFaceEdgeF1)
  ) {
    reasons.push(IDENTITY_GATE_REASONS.facialFeaturesShifted);
  }

  return {
    head_px: totalHeadPx,
    body_px: totalBodyPx,
    head_ab_mean: round(worstHeadAb, 3),
    head_hue_deg: round(worstHeadHue, 3),
    head_chroma_loss: round(worstHeadChromaLoss, 4),
    head_tile_ab_p95: round(worstHeadTileAbP95, 3),
    head_tile_ab_max: round(worstHeadTileAbMax, 3),
    head_combined_max: round(worstHeadCombined, 3),
    body_ab_mean: round(worstBodyAb, 3),
    body_hue_deg: round(worstBodyHue, 3),
    body_chroma_loss: round(worstBodyChromaLoss, 4),
    body_tile_ab_p95: round(worstBodyTileAbP95, 3),
    body_tile_ab_max: round(worstBodyTileAbMax, 3),
    body_combined_max: round(worstBodyCombined, 3),
    seam_lab_p98: round(worstSeamP98, 3),
    edge_band_de_p95: round(worstEdgeDeP95, 3),
    edge_band_excess_de_p95: round(worstEdgeExcessP95, 3),
    edge_band_severe_frac: round(worstEdgeSevereFrac, 4),
    face_ssim: worstFaceSsim === null ? null : round(worstFaceSsim, 4),
    face_edge_f1: worstFaceEdgeF1 === null ? null : round(worstFaceEdgeF1, 4),
    global_transform_applied: globalTransformApplied,
    notes,
    reasons,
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
  if (input.collateralRegions && (input.collateralRegions.width !== W || input.collateralRegions.height !== H)) return dimensions(`collateral regions must be ${W}x${H}`);

  const e = identityErodeRadius(W, H), unmeasured: Partial<Record<IdentityGateCheck, string>> = {};
  const isTarget = (instance: IdentityInstance) => instance.role === 'target';
  const productsAll = instances.filter(instance => instance.kind === 'product');
  const protectedPeopleInstances = instances.filter(instance => instance.kind === 'person' && !isTarget(instance));
  const protectedPeopleMasks = protectedPeopleInstances.map(instance => instance.mask);
  const regionOf = (masks: readonly Uint8Array[]) => { const union = unionMask(masks, N); return union && union.some(Boolean) ? erode(union, W, H, e) : null; };
  const hueRegion = regionOf(productsAll.filter(instance => !isTarget(instance)).map(instance => instance.mask));
  const letteringRegion = productsAll.some(isTarget) ? regionOf(productsAll.map(instance => instance.mask)) : hueRegion;
  const rawPeopleUnion = unionMask(protectedPeopleMasks, N);
  const erodedPeopleRegion = rawPeopleUnion && rawPeopleUnion.some(Boolean) ? erode(rawPeopleUnion, W, H, e) : null;
  const nonEmpty = (region: Uint8Array | null) => !!region && region.some(Boolean);
  // Never drop a detected person when erosion empties a small mask; fall back to the uneroded region.
  const peopleRegion = nonEmpty(erodedPeopleRegion) ? erodedPeopleRegion : (nonEmpty(rawPeopleUnion) ? rawPeopleUnion : null);

  let products: IdentityRegionMetrics | null = null, lettering: IdentityTextProxy | null = null, people: IdentityRegionMetrics | null = null;
  let residualPeople: IdentityRegionMetrics | null = null;
  let personSafety: IdentityPersonSafetyMetrics | null = null;
  let frameP95: number | null = null, frameMedian: number | null = null;
  if (nonEmpty(hueRegion) || nonEmpty(letteringRegion) || nonEmpty(peopleRegion)) {
    const labS = blurredLab(source, W, H), labC = blurredLab(candidate, W, H), de = new Float32Array(N);
    for (let i = 0; i < N; i++) de[i] = ciede2000(labS[i * 3]!, labS[i * 3 + 1]!, labS[i * 3 + 2]!, labC[i * 3]!, labC[i * 3 + 1]!, labC[i * 3 + 2]!);
    const Ls = lightnessPlane(source, N), Lc = lightnessPlane(candidate, N);
    const frame: Frame = { w: W, h: H, labS, labC, de, ssim: ssimMap(Ls, Lc, W, H), edgesS: skimageCanny(Ls, W, H), edgesC: skimageCanny(Lc, W, H) };
    const sorted = Float32Array.from(de).sort();
    frameP95 = round(sortedPercentile(sorted, 95), 3); frameMedian = round(sortedPercentile(sorted, 50), 3);
    if (hueRegion) products = regionMetrics(frame, hueRegion);
    if (letteringRegion) lettering = letteringRegion === hueRegion ? (products ? { text_tiles: products.text_tiles, edge_change: products.edge_change, edge_f1: products.edge_f1 } : null) : (nonEmpty(letteringRegion) ? textProxy(frame, letteringRegion) : null);
    if (peopleRegion) {
      people = regionMetrics(frame, peopleRegion);
      if (people) {
        const rawSafety = evaluatePersonSafety(frame, protectedPeopleInstances, thresholds, false);
        const rawWholeBodyFailed = people.ssim < thresholds.personSsim || people.de_p95 >= thresholds.personDeP95;
        if (!rawWholeBodyFailed && rawSafety.reasons.length === 0) {
          residualPeople = people;
          personSafety = rawSafety;
        } else {
          const allPersonMasks = instances.filter(instance => instance.kind === 'person').map(instance => instance.mask);
          const targetMasks = instances.filter(isTarget).map(instance => instance.mask);
          const expected = estimateGlobalSceneExpected(source, candidate, W, H, allPersonMasks, targetMasks);
          if (expected) {
            const labE = blurredLab(expected, W, H), deRes = new Float32Array(N);
            for (let i = 0; i < N; i++) deRes[i] = ciede2000(labE[i * 3]!, labE[i * 3 + 1]!, labE[i * 3 + 2]!, labC[i * 3]!, labC[i * 3 + 1]!, labC[i * 3 + 2]!);
            const Le = lightnessPlane(expected, N);
            const personFrame: Frame = { w: W, h: H, labS: labE, labC, de: deRes, ssim: ssimMap(Le, Lc, W, H), edgesS: skimageCanny(Le, W, H), edgesC: frame.edgesC };
            residualPeople = regionMetrics(personFrame, peopleRegion);
            personSafety = evaluatePersonSafety(personFrame, protectedPeopleInstances, thresholds, true);
          } else {
            residualPeople = people;
            personSafety = rawSafety;
          }
        }
      }
    }
  }

  const measured: IdentityGateCheck[] = [], failures: IdentityGateFailure[] = [], reasons: string[] = [];
  if (products) {
    measured.push('product-hue');
    if (hard.productHue && products.de_p95 >= thresholds.productHueDeP95) { failures.push('product-hue'); reasons.push(IDENTITY_GATE_REASONS.productHue); }
  } else unmeasured['product-hue'] = hueRegion ? 'protected product region is empty after erosion' : 'no protected product mask';
  if (lettering && lettering.edge_f1 !== null) {
    measured.push('product-lettering');
    if (hard.productLettering && lettering.edge_f1 < thresholds.productLetteringEdgeF1) { failures.push('product-lettering'); reasons.push(IDENTITY_GATE_REASONS.productLettering); }
  } else unmeasured['product-lettering'] = !letteringRegion ? 'no product mask' : !nonEmpty(letteringRegion) ? 'product region is empty after erosion' : 'no text tile';
  if (people) {
    measured.push('person-identity');
    const bodyCheck = residualPeople ?? people;
    const wholeBodyFailed = bodyCheck.ssim < thresholds.personSsim || bodyCheck.de_p95 >= thresholds.personDeP95;
    const safetyReasons = personSafety?.reasons ?? [];
    if (hard.personIdentity && (wholeBodyFailed || safetyReasons.length > 0)) {
      failures.push('person-identity');
      if (safetyReasons.length > 0) reasons.push(...safetyReasons);
      else reasons.push(IDENTITY_GATE_REASONS.personChanged);
    }
  } else unmeasured['person-identity'] = input.expectPeople
    ? 'people could not be checked'
    : peopleRegion ? 'protected person region is empty after erosion' : 'no protected person mask';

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
  if (input.expectPeople && !people) noteList.push('people could not be checked');
  const notes = noteList.length > 0 ? noteList : undefined;
  return { pass: failures.length === 0, failures, reasons, ...(notes ? { notes } : {}), measured, metrics: { width: W, height: H, erode_px: e, frame_de_p95: frameP95, frame_de_median: frameMedian, products, lettering, people, personSafety, collateral, unmeasured } };
}
