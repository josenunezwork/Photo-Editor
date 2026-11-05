/**
 * Deterministic collateral gate for generated deliverables (pure, CPU only).
 *
 * Ported from the offline calibration of 2026-11-05 (102 blind-judged sides): five metrics, any one over its threshold
 * fails the image. At these thresholds the gate flagged 8 of 14 critic-accepted deliverables that lost blind for added
 * damage (7 at the cited location) with 0 of 42 blind winners and 1 of 18 null-control images (a correct halo catch).
 * Defects that sit inside the allowed subject edge band (hair blob, redrawn hem, pale blob between legs, cabinet seam)
 * are not separable by these metrics; they need a check aimed at the cited spot.
 *
 * Every metric compares the candidate with the task source after a sigma-1 Gaussian in sRGB, converted to CIE Lab (D65)
 * and compared with CIEDE2000.
 *
 * Version 2 (2026-11-05 detector lens) splits findings into two tiers. Strong findings (changed area outside the allowed
 * region, whole-object mean shift over 1.4, rim halo) keep the v1 thresholds and alone set `flagged`, so best-of and the
 * summary fact behave as in v1. Evidence findings are crop generators for the critic, never grounds to reject: their
 * leave-one-task-out pairwise accuracy is about 0.56-0.59 and most positives sit in one task each. The evidence tier
 * measures a smaller mean shift, chroma and lightness drift on neutral protected surfaces, new near-white blobs and
 * far-field frame drift, and holds the v1 face and tile metrics, which failed leave-one-task-out. Only the metrics that
 * passed the held-out acceptance raise evidence findings (see COLLATERAL_GATE_MEASUREMENT_ONLY); h_resid is measured only.
 */
import type { GeneralImageInspectionRect } from '@/lib/automation/generalImage/types';
import { squaredDistanceTransform } from './selectivePaste';

export const COLLATERAL_GATE_VERSION = 2;
/** v1 thresholds, unchanged. a, d and c are the strong tier; b_tile and b_face now raise evidence findings only. */
export const COLLATERAL_GATE_THRESHOLDS = Object.freeze({ d_meanshift_max: 1.4, a_task_comparea: 0.02, b_tile_max: 16, b_face_mean_max: 7, c_halo_dL_max: 26 });
/** Evidence-tier thresholds from the detector lens, frozen at review and not refit (crops for the critic only). */
export const COLLATERAL_GATE_EVIDENCE_THRESHOLDS = Object.freeze({ d_meanshift_max: 0.5, p_prot_dC: 2.0, p_metal_absdL: 1.0, w_pale_area: 2e-4, f_far_p75: 0.5 });
export type CollateralV1Metric = keyof typeof COLLATERAL_GATE_THRESHOLDS;
export type CollateralEvidenceMetric = keyof typeof COLLATERAL_GATE_EVIDENCE_THRESHOLDS;
export type CollateralMetric = CollateralV1Metric | CollateralEvidenceMetric | 'h_resid';
/**
 * Evidence metrics that failed the held-out acceptance (eval/gate-labels.mjs over the 96 decided blind pairs, thresholds
 * frozen): each flagged a winner of a high-confidence pair on some held-out task (d 0.5 on s03 and s05, p_prot_dC and
 * p_metal_absdL on s05, f_far_p75 on s04). They are still measured and reported in `metrics`, but raise no finding.
 * d_meanshift_max here is its evidence tier only; its strong tier (over 1.4) is unaffected.
 */
export const COLLATERAL_GATE_MEASUREMENT_ONLY: readonly CollateralEvidenceMetric[] = Object.freeze(['d_meanshift_max', 'p_prot_dC', 'p_metal_absdL', 'f_far_p75']);
export interface CollateralEvidenceOptions {
  readonly thresholds?: Readonly<Record<CollateralEvidenceMetric, number>>;
  /** Evidence metrics measured without findings; defaults to COLLATERAL_GATE_MEASUREMENT_ONLY. */
  readonly measurementOnly?: readonly CollateralEvidenceMetric[];
}
export type CollateralSeverity = 'strong' | 'evidence';
const STRONG_METRICS: readonly CollateralV1Metric[] = ['a_task_comparea', 'd_meanshift_max', 'c_halo_dL_max'];
const NEUTRAL_SOURCE_CHROMA = 12;
const FAR_FIELD_FRACTION = 0.06;
const CHANGED_DE = 5;
const MIN_COMPONENT_FRACTION = 2e-4;
const MIN_COMPONENT_PIXELS = 48;
const HALO_CELL = 24;

export type CollateralInstanceKind = 'person' | 'product' | 'prop';
/** One byte per pixel (nonzero = inside), or RGBA with alpha > 0. */
export interface CollateralInstance { readonly kind: CollateralInstanceKind; readonly mask: Uint8Array; readonly id?: string }
export interface CollateralRegions {
  readonly width: number;
  readonly height: number;
  /** Change outside this region counts toward metric a; null skips metric a. */
  readonly allowed: Uint8Array | null;
  readonly protected: readonly CollateralInstance[];
  /** Head proxies (top 16% of each person's box); skin-refined against the source at evaluation. */
  readonly faces: readonly Uint8Array[];
  /** Union of subject instances for the halo ring; null skips metric c. */
  readonly subjects: Uint8Array | null;
  /** Edge band half-width in pixels (1.2% of the long side, at least 4); protected interiors are eroded by it. */
  readonly band: number;
  /** Target boxes and allowed rects; a face whose box overlaps one is the edit itself, so b_face skips it. */
  readonly faceExempt?: readonly GeneralImageInspectionRect[];
}
export interface CollateralFinding { readonly metric: CollateralMetric; readonly severity: CollateralSeverity; readonly value: number; readonly threshold: number; readonly box: GeneralImageInspectionRect; readonly reason: string }
export interface CollateralGateReport {
  readonly version: number;
  /** Strong tier only (the v1 meaning for every consumer). */
  readonly flagged: boolean;
  readonly strong: boolean;
  readonly evidence: boolean;
  readonly metrics: Readonly<Record<CollateralMetric, number>>;
  readonly evaluated: readonly CollateralMetric[];
  readonly findings: readonly CollateralFinding[];
  readonly changedFraction: number;
}

// ----------------------------------------------------------------------------- colour
function linearize(c: number): number { return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92; }
const labF = (t: number) => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
/** skimage rgb2lab on float sRGB in [0, 1] (D65, 2 degree observer). */
export function srgbToLab(r: number, g: number, b: number): [number, number, number] {
  const R = linearize(r), G = linearize(g), B = linearize(b);
  const x = (0.412453 * R + 0.357580 * G + 0.180423 * B) / 0.95047;
  const y = 0.212671 * R + 0.715160 * G + 0.072169 * B;
  const z = (0.019334 * R + 0.119193 * G + 0.950227 * B) / 1.08883;
  const fx = labF(x), fy = labF(y), fz = labF(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
const DEG = Math.PI / 180;
/** CIEDE2000 with kL = kC = kH = 1 (skimage deltaE_ciede2000). */
export function ciede2000(L1: number, a1: number, b1: number, L2: number, a2: number, b2: number): number {
  const cbar0 = 0.5 * (Math.hypot(a1, b1) + Math.hypot(a2, b2)), c7 = cbar0 ** 7;
  const scale = 1 + 0.5 * (1 - Math.sqrt(c7 / (c7 + 25 ** 7)));
  const C1 = Math.hypot(a1 * scale, b1), C2 = Math.hypot(a2 * scale, b2);
  let h1 = Math.atan2(b1, a1 * scale), h2 = Math.atan2(b2, a2 * scale);
  if (h1 < 0) h1 += 2 * Math.PI;
  if (h2 < 0) h2 += 2 * Math.PI;
  const Lbar = 0.5 * (L1 + L2), lb = (Lbar - 50) ** 2;
  const Lterm = (L2 - L1) / (1 + 0.015 * lb / Math.sqrt(20 + lb));
  const Cbar = 0.5 * (C1 + C2), Cterm = (C2 - C1) / (1 + 0.045 * Cbar);
  const hdiff = h2 - h1, hsum = h1 + h2, CC = C1 * C2;
  let dH = hdiff;
  if (hdiff > Math.PI) dH -= 2 * Math.PI; else if (hdiff < -Math.PI) dH += 2 * Math.PI;
  if (CC === 0) dH = 0;
  const dHterm = 2 * Math.sqrt(CC) * Math.sin(dH / 2);
  let Hbar = hsum;
  if (CC !== 0 && Math.abs(hdiff) > Math.PI) Hbar += hsum < 2 * Math.PI ? 2 * Math.PI : -2 * Math.PI;
  if (CC === 0) Hbar *= 2;
  Hbar *= 0.5;
  const T = 1 - 0.17 * Math.cos(Hbar - 30 * DEG) + 0.24 * Math.cos(2 * Hbar) + 0.32 * Math.cos(3 * Hbar + 6 * DEG) - 0.20 * Math.cos(4 * Hbar - 63 * DEG);
  const Hterm = dHterm / (1 + 0.015 * Cbar * T);
  const Rc = 2 * Math.sqrt(Cbar ** 7 / (Cbar ** 7 + 25 ** 7));
  const dtheta = 30 * DEG * Math.exp(-((((Hbar / DEG) - 275) / 25) ** 2));
  const Rterm = -Math.sin(2 * dtheta) * Rc * Cterm * Hterm;
  return Math.sqrt(Math.max(0, Lterm * Lterm + Cterm * Cterm + Hterm * Hterm + Rterm));
}

// ----------------------------------------------------------------------------- filters and morphology
function reflect(i: number, n: number): number { const period = 2 * n; const r = ((i % period) + period) % period; return r < n ? r : period - 1 - r; }
/** scipy.ndimage.gaussian_filter (truncate 4, mode reflect) on one plane. */
function gaussianPlane(plane: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const radius = Math.floor(4 * sigma + 0.5), kernel = new Float64Array(2 * radius + 1);
  let total = 0;
  for (let i = -radius; i <= radius; i++) total += kernel[i + radius] = Math.exp(-0.5 * (i * i) / (sigma * sigma));
  for (let i = 0; i < kernel.length; i++) kernel[i]! /= total;
  const temp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let i = -radius; i <= radius; i++) s += kernel[i + radius]! * plane[y * w + reflect(x + i, w)]!; temp[y * w + x] = s; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let i = -radius; i <= radius; i++) s += kernel[i + radius]! * temp[reflect(y + i, h) * w + x]!; out[y * w + x] = s; }
  return out;
}
/** Lab planes of an RGBA image after a sigma-1 blur in float sRGB (alpha ignored, as the calibration loaded RGB). */
export function blurredLab(rgba: Uint8Array, width: number, height: number, sigma = 1): Float32Array {
  const pixels = width * height, planes = [0, 1, 2].map(channel => { const p = new Float32Array(pixels); for (let i = 0; i < pixels; i++) p[i] = rgba[i * 4 + channel]! / 255; return sigma ? gaussianPlane(p, width, height, sigma) : p; });
  const lab = new Float32Array(pixels * 3);
  for (let i = 0; i < pixels; i++) { const [L, a, b] = srgbToLab(planes[0]![i]!, planes[1]![i]!, planes[2]![i]!); lab[i * 3] = L; lab[i * 3 + 1] = a; lab[i * 3 + 2] = b; }
  return lab;
}
export function toBinary(mask: Uint8Array, pixels: number): Uint8Array {
  const alpha = mask.length === pixels * 4;
  if (!alpha && mask.length !== pixels) throw new Error('Collateral gate mask dimensions are invalid.');
  const out = new Uint8Array(pixels);
  for (let i = 0; i < pixels; i++) out[i] = (alpha ? mask[i * 4 + 3]! : mask[i]!) > 0 ? 1 : 0;
  return out;
}
/** Disk dilation (x² + y² ≤ r²). */
export function dilate(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return new Uint8Array(mask);
  const distance = squaredDistanceTransform(mask, width, height), out = new Uint8Array(mask.length), limit = radius * radius;
  for (let i = 0; i < mask.length; i++) out[i] = distance[i]! <= limit ? 1 : 0;
  return out;
}
/** Disk erosion with the frame exterior counted as background (scipy border_value 0). */
export function erode(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return new Uint8Array(mask);
  const outside = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) outside[i] = mask[i] ? 0 : 1;
  const distance = squaredDistanceTransform(outside, width, height), out = new Uint8Array(mask.length), limit = radius * radius;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, frame = Math.min(x + 1, width - x, y + 1, height - y);
    out[i] = mask[i] && distance[i]! > limit && frame * frame > limit ? 1 : 0;
  }
  return out;
}
interface Component { readonly pixels: number; readonly box: GeneralImageInspectionRect }
/** 8-connected components of at least `minPixels`. */
export function components(mask: Uint8Array, width: number, height: number, minPixels: number): Component[] {
  const label = new Int32Array(mask.length), stack: number[] = [], out: Component[] = [];
  let next = 0;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || label[start]) continue;
    next++; label[start] = next; stack.push(start);
    let count = 0, minX = width, minY = height, maxX = -1, maxY = -1;
    while (stack.length) {
      const i = stack.pop()!, x = i % width, y = (i - x) / width;
      count++; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const j = ny * width + nx;
        if (mask[j] && !label[j]) { label[j] = next; stack.push(j); }
      }
    }
    if (count >= minPixels) out.push({ pixels: count, box: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } });
  }
  return out.sort((a, b) => b.pixels - a.pixels);
}
function boundingBox(mask: Uint8Array, width: number): GeneralImageInspectionRect | null {
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let i = 0; i < mask.length; i++) if (mask[i]) { const x = i % width, y = (i - x) / width; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  return maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

// ----------------------------------------------------------------------------- regions
export interface CollateralRegionInput {
  readonly width: number;
  readonly height: number;
  readonly people?: readonly Uint8Array[];
  readonly products?: readonly Uint8Array[];
  readonly props?: readonly Uint8Array[];
  /** Recolor targets: the allowed region becomes the dilated subjects. */
  readonly targets?: readonly Uint8Array[];
  /** Small background people that are themselves the edit target (allowed, dilated 4% of the long side). */
  readonly backgroundTargets?: readonly Uint8Array[];
  readonly recolor?: boolean;
  /** Extra allowed pixels, e.g. the lineage's padded prompt box. */
  readonly extraAllowed?: Uint8Array | null;
  /** Cited target boxes or allowed rects; faces overlapping one (or a `targets` mask's box) are exempt from b_face. */
  readonly targetBoxes?: readonly GeneralImageInspectionRect[];
}
/** Port of the calibration's task regions: subject edge band, contact-shadow zone, recolor target, background target. */
export function buildCollateralRegions(input: CollateralRegionInput): CollateralRegions {
  const { width: W, height: H } = input, N = W * H, md = Math.max(W, H);
  const bin = (masks?: readonly Uint8Array[]) => (masks ?? []).map(mask => toBinary(mask, N)).filter(mask => mask.some(Boolean));
  const people = bin(input.people), products = bin(input.products), props = bin(input.props), targets = bin(input.targets), backgroundTargets = bin(input.backgroundTargets);
  const band = Math.max(4, Math.round(0.012 * md));
  const subjects = new Uint8Array(N);
  for (const mask of [...people, ...products, ...targets, ...props]) for (let i = 0; i < N; i++) if (mask[i]) subjects[i] = 1;
  const grown = dilate(subjects, W, H, band), inner = erode(subjects, W, H, band);
  let allowed: Uint8Array = new Uint8Array(N);
  if (input.recolor) allowed = grown;
  else {
    for (let i = 0; i < N; i++) allowed[i] = grown[i] && !inner[i] ? 1 : 0;
    const contact = new Uint8Array(N);
    for (const mask of [...people, ...products]) {
      const box = boundingBox(mask, W)!;
      const y1 = box.y + box.height - 1, x0 = box.x, x1 = box.x + box.width - 1, h = box.height - 1, w = box.width - 1;
      if (y1 >= H - 2) continue;
      const cy0 = Math.trunc(y1 - 0.10 * h), cy1 = Math.trunc(Math.min(H, y1 + 0.05 * md));
      const cx0 = Math.trunc(Math.max(0, x0 - 0.15 * w)), cx1 = Math.trunc(Math.min(W, x1 + 0.15 * w));
      for (let y = Math.max(0, cy0); y < cy1; y++) for (let x = cx0; x < cx1; x++) contact[y * W + x] = 1;
    }
    for (let i = 0; i < N; i++) if (contact[i] && !inner[i]) allowed[i] = 1;
    for (const mask of backgroundTargets) { const zone = dilate(mask, W, H, Math.trunc(0.04 * md)); for (let i = 0; i < N; i++) if (zone[i]) allowed[i] = 1; }
  }
  if (input.extraAllowed) { const extra = toBinary(input.extraAllowed, N); for (let i = 0; i < N; i++) if (extra[i]) allowed[i] = 1; }
  const faces: Uint8Array[] = [];
  for (const mask of people) {
    const box = boundingBox(mask, W)!, h = box.height - 1, limit = Math.trunc(box.y + 0.16 * h) + 1;
    const head = new Uint8Array(N);
    let count = 0;
    for (let y = box.y; y < Math.min(H, limit); y++) for (let x = 0; x < W; x++) if (mask[y * W + x]) { head[y * W + x] = 1; count++; }
    if (count >= 80) faces.push(head);
  }
  const protectedInstances: CollateralInstance[] = [...people.map(mask => ({ kind: 'person' as const, mask })), ...products.map(mask => ({ kind: 'product' as const, mask })), ...props.map(mask => ({ kind: 'prop' as const, mask }))];
  const faceExempt = [...(input.targetBoxes ?? []), ...targets.map(mask => boundingBox(mask, W)!)];
  return Object.freeze({ width: W, height: H, allowed, protected: protectedInstances, faces, subjects: subjects.some(Boolean) ? subjects : null, band, faceExempt });
}
/** An allowed region from cited boxes padded by 3% of the long side (the calibration's lineage box), optionally ∪ mask. */
export function allowedFromBoxes(boxes: readonly GeneralImageInspectionRect[], width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height), margin = Math.trunc(0.03 * Math.max(width, height));
  for (const box of boxes) {
    const x0 = Math.max(0, Math.floor(box.x) - margin), y0 = Math.max(0, Math.floor(box.y) - margin);
    const x1 = Math.min(width, Math.ceil(box.x + box.width) + margin), y1 = Math.min(height, Math.ceil(box.y + box.height) + margin);
    for (let y = y0; y < y1; y++) out.fill(1, y * width + x0, y * width + Math.max(x0, x1));
  }
  return out;
}

// ----------------------------------------------------------------------------- gate
function skinRefine(source: Uint8Array, head: Uint8Array): Uint8Array {
  const skin = new Uint8Array(head.length);
  let skinCount = 0, headCount = 0;
  for (let i = 0; i < head.length; i++) {
    if (!head[i]) continue;
    headCount++;
    const r = source[i * 4]!, g = source[i * 4 + 1]!, b = source[i * 4 + 2]!;
    const cr = 0.5 * r - 0.4187 * g - 0.0813 * b + 128, cb = -0.1687 * r - 0.3313 * g + 0.5 * b + 128;
    if (cr > 135 && cr < 180 && cb > 85 && cb < 135) { skin[i] = 1; skinCount++; }
  }
  return skinCount >= 0.15 * headCount && skinCount >= 60 ? skin : head;
}
/** scipy uniform_filter(size t, mode reflect) via a reflected integral image. */
function boxMean(plane: Float32Array, w: number, h: number, size: number): Float32Array {
  const lo = Math.floor(size / 2), hi = size - lo - 1;
  const rows = new Float64Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let sum = 0;
    for (let i = -lo; i <= hi; i++) sum += plane[y * w + reflect(i, w)]!;
    for (let x = 0; x < w; x++) { rows[y * w + x] = sum; sum += plane[y * w + reflect(x + hi + 1, w)]! - plane[y * w + reflect(x - lo, w)]!; }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let i = -lo; i <= hi; i++) sum += rows[reflect(i, h) * w + x]!;
    for (let y = 0; y < h; y++) { out[y * w + x] = sum / (size * size); sum += rows[reflect(y + hi + 1, h) * w + x]! - rows[reflect(y - lo, h) * w + x]!; }
  }
  return out;
}
const pad = (box: GeneralImageInspectionRect, by: number, width: number, height: number): GeneralImageInspectionRect => {
  const x0 = Math.max(0, box.x - by), y0 = Math.max(0, box.y - by), x1 = Math.min(width, box.x + box.width + by), y1 = Math.min(height, box.y + box.height + by);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
};

const overlaps = (a: GeneralImageInspectionRect, b: GeneralImageInspectionRect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
/** numpy.percentile (linear interpolation) of the values; 0 for none. */
function percentile(values: Float32Array, q: number): number {
  if (!values.length) return 0;
  const sorted = Float32Array.from(values).sort(), at = (q / 100) * (sorted.length - 1), lo = Math.floor(at), hi = Math.min(sorted.length - 1, lo + 1);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (at - lo);
}
/** The `cell`-sided grid cell (at least half far-field) with the highest mean dE over its far-field pixels. */
function worstFarCell(dE: Float32Array, far: Uint8Array, width: number, height: number, cell: number): GeneralImageInspectionRect | null {
  let best: GeneralImageInspectionRect | null = null, bestMean = -1;
  for (let y0 = 0; y0 < height; y0 += cell) for (let x0 = 0; x0 < width; x0 += cell) {
    const y1 = Math.min(height, y0 + cell), x1 = Math.min(width, x0 + cell);
    let total = 0, count = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * width + x; if (far[i]) { total += dE[i]!; count++; } }
    if (count * 2 < (y1 - y0) * (x1 - x0)) continue;
    if (total / count > bestMean) { bestMean = total / count; best = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }; }
  }
  return best;
}

/** Evaluates the gate; metrics whose regions are absent are reported as 0 and left out of `evaluated`. */
export function evaluateCollateralGate(source: Uint8Array, candidate: Uint8Array, regions: CollateralRegions, thresholds: Readonly<Record<CollateralV1Metric, number>> = COLLATERAL_GATE_THRESHOLDS, evidenceOptions: CollateralEvidenceOptions = {}): CollateralGateReport {
  const { width: W, height: H } = regions, N = W * H, md = Math.max(W, H);
  const evidenceThresholds = evidenceOptions.thresholds ?? COLLATERAL_GATE_EVIDENCE_THRESHOLDS, measurementOnly = evidenceOptions.measurementOnly ?? COLLATERAL_GATE_MEASUREMENT_ONLY;
  /** The value crosses an evidence threshold and the metric is admitted to raise evidence findings. */
  const evident = (metric: CollateralEvidenceMetric, value: number) => value > evidenceThresholds[metric] && !measurementOnly.includes(metric);
  if (source.length !== N * 4 || candidate.length !== N * 4) throw new Error('Collateral gate image dimensions are invalid.');
  const srcLab = blurredLab(source, W, H), candLab = blurredLab(candidate, W, H);
  const dE = new Float32Array(N), changed = new Uint8Array(N);
  let changedCount = 0;
  for (let i = 0; i < N; i++) {
    dE[i] = ciede2000(srcLab[i * 3]!, srcLab[i * 3 + 1]!, srcLab[i * 3 + 2]!, candLab[i * 3]!, candLab[i * 3 + 1]!, candLab[i * 3 + 2]!);
    if (dE[i]! > CHANGED_DE) { changed[i] = 1; changedCount++; }
  }
  const metrics: Record<CollateralMetric, number> = { d_meanshift_max: 0, a_task_comparea: 0, b_tile_max: 0, b_face_mean_max: 0, c_halo_dL_max: 0, p_prot_dC: 0, p_metal_absdL: 0, w_pale_area: 0, f_far_p75: 0, h_resid: 0 };
  const evaluated: CollateralMetric[] = [], findings: CollateralFinding[] = [];
  const over = (metric: CollateralV1Metric, value: number) => value > thresholds[metric];
  const chroma = (lab: Float32Array, i: number) => Math.hypot(lab[i * 3 + 1]!, lab[i * 3 + 2]!);

  // (a) changed components outside the allowed region.
  if (regions.allowed) {
    evaluated.push('a_task_comparea');
    const allowed = toBinary(regions.allowed, N), outside = new Uint8Array(N);
    for (let i = 0; i < N; i++) outside[i] = changed[i] && !allowed[i] ? 1 : 0;
    const parts = components(outside, W, H, Math.max(MIN_COMPONENT_PIXELS, Math.trunc(MIN_COMPONENT_FRACTION * N)));
    metrics.a_task_comparea = parts.reduce((sum, part) => sum + part.pixels, 0) / N;
    if (over('a_task_comparea', metrics.a_task_comparea)) for (const part of parts.slice(0, 6)) findings.push({ metric: 'a_task_comparea', severity: 'strong', value: part.pixels / N, threshold: thresholds.a_task_comparea, box: part.box, reason: `changed area of ${part.pixels} px outside the region the edit was allowed to touch` });
  }
  // (b, d) protected interiors: mean-colour shift and local hot spots. `protectedInterior` is the union of every eroded
  // instance (no size floor), as the lens measured it for the neutral-surface and pale-blob metrics.
  const interiors: { kind: CollateralInstanceKind; mask: Uint8Array; count: number }[] = [], protectedInterior = new Uint8Array(N);
  for (const instance of regions.protected) {
    const mask = erode(toBinary(instance.mask, N), W, H, regions.band);
    let count = 0; for (let i = 0; i < N; i++) if (mask[i]) { count++; protectedInterior[i] = 1; }
    if (count >= 200) interiors.push({ kind: instance.kind, mask, count });
  }
  if (interiors.length) {
    evaluated.push('d_meanshift_max', 'b_tile_max');
    for (const interior of interiors) {
      const s = [0, 0, 0], c = [0, 0, 0];
      for (let i = 0; i < N; i++) if (interior.mask[i]) for (let k = 0; k < 3; k++) { s[k]! += srcLab[i * 3 + k]!; c[k]! += candLab[i * 3 + k]!; }
      const shift = ciede2000(s[0]! / interior.count, s[1]! / interior.count, s[2]! / interior.count, c[0]! / interior.count, c[1]! / interior.count, c[2]! / interior.count);
      if (shift > metrics.d_meanshift_max) metrics.d_meanshift_max = shift;
      const strong = over('d_meanshift_max', shift);
      if (strong || evident('d_meanshift_max', shift)) findings.push({ metric: 'd_meanshift_max', severity: strong ? 'strong' : 'evidence', value: shift, threshold: strong ? thresholds.d_meanshift_max : evidenceThresholds.d_meanshift_max, box: boundingBox(interior.mask, W)!, reason: `the whole ${interior.kind}'s mean colour shifted by dE ${shift.toFixed(1)} (re-graded, darkened or tinted)` });
    }
    const tile = Math.max(12, Math.trunc(0.02 * md)), protectedPlane = new Float32Array(N), dePlane = new Float32Array(N);
    for (const interior of interiors) for (let i = 0; i < N; i++) if (interior.mask[i]) protectedPlane[i] = 1;
    for (let i = 0; i < N; i++) dePlane[i] = protectedPlane[i] ? dE[i]! : 0;
    const sum = boxMean(dePlane, W, H, tile), coverage = boxMean(protectedPlane, W, H, tile), hot = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      if (coverage[i]! < 0.5) continue;
      const mean = sum[i]! / Math.max(coverage[i]!, 1e-6);
      if (mean > metrics.b_tile_max) metrics.b_tile_max = mean;
      if (mean > thresholds.b_tile_max) hot[i] = 1;
    }
    if (over('b_tile_max', metrics.b_tile_max)) for (const part of components(hot, W, H, 1).slice(0, 4)) findings.push({ metric: 'b_tile_max', severity: 'evidence', value: metrics.b_tile_max, threshold: thresholds.b_tile_max, box: pad(part.box, Math.ceil(tile / 2), W, H), reason: 'a protected object was locally repainted (tile mean dE over the hot-spot limit)' });
  }
  // (p) neutral protected surfaces (source C* below 12: metal, grey, white): chroma gained and |mean dL*|.
  const neutral = new Uint8Array(N);
  let neutralCount = 0, dC = 0, dL = 0;
  for (let i = 0; i < N; i++) if (protectedInterior[i] && chroma(srcLab, i) < NEUTRAL_SOURCE_CHROMA) { neutral[i] = 1; neutralCount++; dC += chroma(candLab, i) - chroma(srcLab, i); dL += candLab[i * 3]! - srcLab[i * 3]!; }
  if (neutralCount > 200) {
    evaluated.push('p_prot_dC', 'p_metal_absdL');
    metrics.p_prot_dC = dC / neutralCount; metrics.p_metal_absdL = Math.abs(dL / neutralCount);
    const box = boundingBox(neutral, W)!;
    if (evident('p_prot_dC', metrics.p_prot_dC)) findings.push({ metric: 'p_prot_dC', severity: 'evidence', value: metrics.p_prot_dC, threshold: evidenceThresholds.p_prot_dC, box, reason: `product re-graded or tinted (chroma +${metrics.p_prot_dC.toFixed(1)} on neutral metal)` });
    if (evident('p_metal_absdL', metrics.p_metal_absdL)) findings.push({ metric: 'p_metal_absdL', severity: 'evidence', value: metrics.p_metal_absdL, threshold: evidenceThresholds.p_metal_absdL, box, reason: `neutral protected surfaces got ${dL > 0 ? 'lighter' : 'darker'} (mean dL* ${(dL / neutralCount).toFixed(1)})` });
  }
  // (b) face / head proxy; a face overlapping a target box or allowed rect is the edit itself and is skipped.
  if (regions.faces.length) {
    evaluated.push('b_face_mean_max');
    for (const face of regions.faces) {
      const refined = skinRefine(source, toBinary(face, N)), box = boundingBox(refined, W)!;
      if ((regions.faceExempt ?? []).some(rect => overlaps(rect, box))) continue;
      let total = 0, count = 0;
      for (let i = 0; i < N; i++) if (refined[i]) { total += dE[i]!; count++; }
      const mean = count ? total / count : 0;
      if (mean > metrics.b_face_mean_max) metrics.b_face_mean_max = mean;
      if (over('b_face_mean_max', mean)) findings.push({ metric: 'b_face_mean_max', severity: 'evidence', value: mean, threshold: thresholds.b_face_mean_max, box, reason: `a face or head changed (mean dE ${mean.toFixed(1)}): identity may have been regenerated` });
    }
  }
  // (c) halo: per 24-px contour cell, rim (1-4 px outside the subject) minus local background (8-16 px) in L*, candidate
  // excess minus source excess; positive means the rim got paler.
  if (regions.subjects) {
    evaluated.push('c_halo_dL_max');
    const subjects = toBinary(regions.subjects, N);
    const distance = squaredDistanceTransform(subjects, W, H);
    const ring = new Uint8Array(N), background = new Uint8Array(N);
    for (let i = 0; i < N; i++) { const d = distance[i]!; ring[i] = d <= 16 && d > 1 ? 1 : 0; background[i] = d <= 256 && d > 64 ? 1 : 0; }
    const cells = new Set<number>(), cols = Math.ceil(W / HALO_CELL);
    for (let i = 0; i < N; i++) if (ring[i]) { const x = i % W, y = (i - x) / W; cells.add(Math.floor(y / HALO_CELL) * cols + Math.floor(x / HALO_CELL)); }
    let best: GeneralImageInspectionRect | null = null;
    for (const key of cells) {
      const cx = key % cols, cy = (key - cx) / cols, x0 = cx * HALO_CELL, y0 = cy * HALO_CELL, half = HALO_CELL >> 1;
      const ys = Math.max(0, y0 - half), ye = Math.min(H, y0 + HALO_CELL + half), xs = Math.max(0, x0 - half), xe = Math.min(W, x0 + HALO_CELL + half);
      let rn = 0, bn = 0, rs = 0, rc = 0, bs = 0, bc = 0;
      for (let y = ys; y < ye; y++) for (let x = xs; x < xe; x++) {
        const i = y * W + x;
        if (ring[i]) { rn++; rs += srcLab[i * 3]!; rc += candLab[i * 3]!; }
        if (background[i]) { bn++; bs += srcLab[i * 3]!; bc += candLab[i * 3]!; }
      }
      if (rn < 12 || bn < 12) continue;
      const dL = (rc / rn - bc / bn) - (rs / rn - bs / bn);
      if (dL > metrics.c_halo_dL_max) { metrics.c_halo_dL_max = dL; best = { x: xs, y: ys, width: xe - xs, height: ye - ys }; }
    }
    if (best && over('c_halo_dL_max', metrics.c_halo_dL_max)) findings.push({ metric: 'c_halo_dL_max', severity: 'strong', value: metrics.c_halo_dL_max, threshold: thresholds.c_halo_dL_max, box: best, reason: `the rim just outside the subject got paler than its surroundings (dL* ${metrics.c_halo_dL_max.toFixed(1)}): a halo or pale fringe` });

    // (w) new near-white low-chroma blobs (L* > 78, C* < 10, L* up by more than 12) outside protected interiors.
    evaluated.push('w_pale_area', 'f_far_p75', 'h_resid');
    const pale = new Uint8Array(N);
    for (let i = 0; i < N; i++) { const Lc = candLab[i * 3]!; pale[i] = !protectedInterior[i] && Lc > 78 && chroma(candLab, i) < 10 && Lc > srcLab[i * 3]! + 12 ? 1 : 0; }
    const blobs = components(pale, W, H, Math.max(24, Math.trunc(2e-5 * N)));
    metrics.w_pale_area = blobs.reduce((total, blob) => total + blob.pixels, 0) / N;
    if (evident('w_pale_area', metrics.w_pale_area)) findings.push({ metric: 'w_pale_area', severity: 'evidence', value: metrics.w_pale_area, threshold: evidenceThresholds.w_pale_area, box: blobs[0]!.box, reason: `a new near-white blob appeared (${blobs[0]!.pixels} px; ${blobs.length} in all)` });

    // (f) far-field drift: p75 dE over pixels more than 6% of the long side from every subject.
    const reach = Math.trunc(FAR_FIELD_FRACTION * md) ** 2, far = new Uint8Array(N);
    let farCount = 0;
    for (let i = 0; i < N; i++) if (distance[i]! > reach) { far[i] = 1; farCount++; }
    const farValues = new Float32Array(farCount);
    for (let i = 0, k = 0; i < N; i++) if (far[i]) farValues[k++] = dE[i]!;
    metrics.f_far_p75 = percentile(farValues, 75);
    const farBox = evident('f_far_p75', metrics.f_far_p75) ? worstFarCell(dE, far, W, H, Math.max(32, Math.trunc(0.1 * md))) : null;
    if (farBox) findings.push({ metric: 'f_far_p75', severity: 'evidence', value: metrics.f_far_p75, threshold: evidenceThresholds.f_far_p75, box: farBox, reason: `the frame drifted outside the edit (full-frame regeneration; far-field p75 dE ${metrics.f_far_p75.toFixed(2)})` });

    // (h) measurement only: pale excess left on rim pixels whose source rim excess over the local background (25-px
    // masked box mean of the 8-16 px band) was above 8.
    const bgPlane = new Float32Array(N), bgSource = new Float32Array(N), bgCandidate = new Float32Array(N);
    for (let i = 0; i < N; i++) if (background[i]) { bgPlane[i] = 1; bgSource[i] = srcLab[i * 3]!; bgCandidate[i] = candLab[i * 3]!; }
    const bgCover = boxMean(bgPlane, W, H, 25), bgMeanSource = boxMean(bgSource, W, H, 25), bgMeanCandidate = boxMean(bgCandidate, W, H, 25);
    let residue = 0, paleRim = 0;
    for (let i = 0; i < N; i++) {
      if (!ring[i] || bgCover[i]! <= 0.02) continue;
      const cover = Math.max(bgCover[i]!, 1e-6);
      if (srcLab[i * 3]! - bgMeanSource[i]! / cover <= 8) continue;
      paleRim++; residue += Math.max(0, candLab[i * 3]! - bgMeanCandidate[i]! / cover);
    }
    metrics.h_resid = paleRim ? residue / paleRim : 0;
  }
  const strong = STRONG_METRICS.some(metric => evaluated.includes(metric) && over(metric, metrics[metric]));
  const ordered = [...findings.filter(f => f.severity === 'strong'), ...findings.filter(f => f.severity === 'evidence')];
  return Object.freeze({ version: COLLATERAL_GATE_VERSION, flagged: strong, strong, evidence: ordered.some(f => f.severity === 'evidence'), metrics: Object.freeze(metrics), evaluated: Object.freeze(evaluated), findings: Object.freeze(ordered), changedFraction: changedCount / N });
}

/** Up to `limit` inspection crops (1-512 px a side, inside the frame) around findings, strong first, for critic evidence. */
export function collateralEvidenceCrops(report: CollateralGateReport, width: number, height: number, limit = 4): GeneralImageInspectionRect[] {
  const crops: GeneralImageInspectionRect[] = [];
  for (const finding of [...report.findings.filter(f => f.severity !== 'evidence'), ...report.findings.filter(f => f.severity === 'evidence')]) {
    if (crops.length >= limit) break;
    const margin = Math.max(16, Math.round(0.25 * Math.max(finding.box.width, finding.box.height)));
    let box = pad(finding.box, margin, width, height);
    if (box.width > 512 || box.height > 512) {
      const cx = box.x + box.width / 2, cy = box.y + box.height / 2, w = Math.min(512, box.width), h = Math.min(512, box.height);
      const x = Math.max(0, Math.min(width - w, Math.round(cx - w / 2))), y = Math.max(0, Math.min(height - h, Math.round(cy - h / 2)));
      box = { x, y, width: w, height: h };
    }
    if (box.width >= 1 && box.height >= 1 && !crops.some(c => c.x === box.x && c.y === box.y && c.width === box.width && c.height === box.height)) crops.push(box);
  }
  return crops;
}
const findingPlace = (f: CollateralFinding) => `${f.reason} at x ${f.box.x}-${f.box.x + f.box.width}, y ${f.box.y}-${f.box.y + f.box.height}`;
/** One factual sentence for a summary or journal, strong findings only; empty when nothing is flagged. */
export function collateralGateFact(report: CollateralGateReport, limit = 3): string {
  if (!report.flagged) return '';
  const parts = report.findings.filter(f => f.severity !== 'evidence').slice(0, limit).map(findingPlace);
  return `Host collateral check flagged possible damage outside the requested change: ${parts.join('; ')}. Compare source and candidate crops there before accepting.`;
}
/** Evidence-tier findings as one sentence for the critic only (never the summary); empty when there are none. */
export function collateralEvidenceFact(report: CollateralGateReport, limit = 3): string {
  const parts = report.findings.filter(f => f.severity === 'evidence').slice(0, limit).map(findingPlace);
  if (!parts.length) return '';
  return `Host collateral evidence (weak signals for inspection, not proof of damage): ${parts.join('; ')}. Look at source and candidate crops there and judge each on sight.`;
}
