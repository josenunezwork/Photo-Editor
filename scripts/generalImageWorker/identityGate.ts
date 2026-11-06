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

export const IDENTITY_GATE_VERSION = 1;
export const IDENTITY_GATE_THRESHOLDS = Object.freeze({ productHueDeP95: 5, productLetteringEdgeF1: 0.9945, personSsim: 0.6, personDeP95: 15 });
export type IdentityGateThresholds = { readonly [K in keyof typeof IDENTITY_GATE_THRESHOLDS]: number };
/** Rules that can fail an image; product-lettering is measured only (see the header). */
export const IDENTITY_GATE_HARD_RULES = Object.freeze({ productHue: true, productLettering: false, personIdentity: true });
/** collateralGate strong findings that fail the image when the caller passes collateral regions. */
export const IDENTITY_GATE_COLLATERAL_STRONG: readonly CollateralMetric[] = Object.freeze(['a_task_comparea', 'c_halo_dL_max']);

export type IdentityInstanceKind = 'product' | 'person';
export type IdentityInstanceRole = 'protected' | 'target';
export interface IdentityInstance {
  readonly kind: IdentityInstanceKind;
  /** W*H values (nonzero = inside) or W*H*4 RGBA (alpha > 0 = inside), on the source frame. */
  readonly mask: Uint8Array;
  readonly id?: string;
  /** Default 'protected'. */
  readonly role?: IdentityInstanceRole;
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
  readonly collateral: { readonly strong: readonly { metric: CollateralMetric; value: number; threshold: number }[] } | null;
  /** Unmeasured checks with the reason (no mask, empty after erosion, no text tile, no collateral regions). */
  readonly unmeasured: Readonly<Partial<Record<IdentityGateCheck, string>>>;
  readonly reason?: string;
}
export interface IdentityGateResult {
  readonly pass: boolean;
  readonly failures: readonly IdentityGateFailure[];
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

function emptyMetrics(width: number, height: number, reason?: string): IdentityGateMetrics {
  return { width, height, erode_px: 0, frame_de_p95: null, frame_de_median: null, products: null, lettering: null, people: null, collateral: null, unmeasured: {}, ...(reason ? { reason } : {}) };
}

/** Evaluates the identity gate. Never throws on valid buffers; size mismatches fail as 'dimensions'. */
export function evaluateIdentityGate(input: IdentityGateInput, options: IdentityGateOptions = {}): IdentityGateResult {
  const { source, candidate, width: W, height: H } = input, thresholds = options.thresholds ?? IDENTITY_GATE_THRESHOLDS, hard = options.hardRules ?? IDENTITY_GATE_HARD_RULES;
  const dimensions = (reason: string): IdentityGateResult => ({ pass: false, failures: ['dimensions'], measured: [], metrics: emptyMetrics(W, H, reason) });
  if (!Number.isSafeInteger(W) || !Number.isSafeInteger(H) || W <= 0 || H <= 0) return dimensions('width and height must be positive integers');
  const N = W * H;
  if (!isRGBA(source, N) || !isRGBA(candidate, N)) return dimensions(`source and candidate must both be ${W}x${H} RGBA`);
  const instances = input.instances ?? [];
  if (instances.some(instance => !(instance.mask instanceof Uint8Array) || (instance.mask.length !== N && instance.mask.length !== N * 4))) return dimensions(`every instance mask must be ${W}x${H}`);
  if (input.collateralRegions && (input.collateralRegions.width !== W || input.collateralRegions.height !== H)) return dimensions(`collateral regions must be ${W}x${H}`);

  const e = identityErodeRadius(W, H), unmeasured: Partial<Record<IdentityGateCheck, string>> = {};
  const isTarget = (instance: IdentityInstance) => instance.role === 'target';
  const productsAll = instances.filter(instance => instance.kind === 'product');
  const regionOf = (masks: readonly Uint8Array[]) => { const union = unionMask(masks, N); return union && union.some(Boolean) ? erode(union, W, H, e) : null; };
  const hueRegion = regionOf(productsAll.filter(instance => !isTarget(instance)).map(instance => instance.mask));
  const letteringRegion = productsAll.some(isTarget) ? regionOf(productsAll.map(instance => instance.mask)) : hueRegion;
  const peopleRegion = regionOf(instances.filter(instance => instance.kind === 'person' && !isTarget(instance)).map(instance => instance.mask));
  const nonEmpty = (region: Uint8Array | null) => !!region && region.some(Boolean);

  let products: IdentityRegionMetrics | null = null, lettering: IdentityTextProxy | null = null, people: IdentityRegionMetrics | null = null;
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
    if (peopleRegion) people = regionMetrics(frame, peopleRegion);
  }

  const measured: IdentityGateCheck[] = [], failures: IdentityGateFailure[] = [];
  if (products) { measured.push('product-hue'); if (hard.productHue && products.de_p95 >= thresholds.productHueDeP95) failures.push('product-hue'); }
  else unmeasured['product-hue'] = hueRegion ? 'protected product region is empty after erosion' : 'no protected product mask';
  if (lettering && lettering.edge_f1 !== null) { measured.push('product-lettering'); if (hard.productLettering && lettering.edge_f1 < thresholds.productLetteringEdgeF1) failures.push('product-lettering'); }
  else unmeasured['product-lettering'] = !letteringRegion ? 'no product mask' : !nonEmpty(letteringRegion) ? 'product region is empty after erosion' : 'no text tile';
  if (people) { measured.push('person-identity'); if (hard.personIdentity && (people.ssim < thresholds.personSsim || people.de_p95 >= thresholds.personDeP95)) failures.push('person-identity'); }
  else unmeasured['person-identity'] = peopleRegion ? 'protected person region is empty after erosion' : 'no protected person mask';

  let collateral: IdentityGateMetrics['collateral'] = null;
  if (input.collateralRegions) {
    let report: CollateralGateReport | null = null;
    try { report = evaluateCollateralGate(source, candidate, input.collateralRegions); } catch { report = null; }
    if (report) {
      const strong = report.findings.filter(f => f.severity === 'strong' && IDENTITY_GATE_COLLATERAL_STRONG.includes(f.metric)).map(f => ({ metric: f.metric, value: f.value, threshold: f.threshold }));
      collateral = { strong };
      measured.push('collateral-strong');
      if (strong.length) failures.push('collateral-strong');
    } else unmeasured['collateral-strong'] = 'collateral gate could not evaluate the regions';
  } else unmeasured['collateral-strong'] = 'no collateral regions';

  return { pass: failures.length === 0, failures, measured, metrics: { width: W, height: H, erode_px: e, frame_de_p95: frameP95, frame_de_median: frameMedian, products, lettering, people, collateral, unmeasured } };
}
