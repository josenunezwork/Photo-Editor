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
 */
import type { GeneralImageInspectionRect } from '@/lib/automation/generalImage/types';
import { squaredDistanceTransform } from './selectivePaste';

export const COLLATERAL_GATE_VERSION = 1;
export const COLLATERAL_GATE_THRESHOLDS = Object.freeze({ d_meanshift_max: 1.4, a_task_comparea: 0.02, b_tile_max: 16, b_face_mean_max: 7, c_halo_dL_max: 26 });
export type CollateralMetric = keyof typeof COLLATERAL_GATE_THRESHOLDS;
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
}
export interface CollateralFinding { readonly metric: CollateralMetric; readonly value: number; readonly threshold: number; readonly box: GeneralImageInspectionRect; readonly reason: string }
export interface CollateralGateReport {
  readonly version: number;
  readonly flagged: boolean;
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
  return Object.freeze({ width: W, height: H, allowed, protected: protectedInstances, faces, subjects: subjects.some(Boolean) ? subjects : null, band });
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

/** Evaluates the gate; metrics whose regions are absent are reported as 0 and left out of `evaluated`. */
export function evaluateCollateralGate(source: Uint8Array, candidate: Uint8Array, regions: CollateralRegions, thresholds: Readonly<Record<CollateralMetric, number>> = COLLATERAL_GATE_THRESHOLDS): CollateralGateReport {
  const { width: W, height: H } = regions, N = W * H, md = Math.max(W, H);
  if (source.length !== N * 4 || candidate.length !== N * 4) throw new Error('Collateral gate image dimensions are invalid.');
  const srcLab = blurredLab(source, W, H), candLab = blurredLab(candidate, W, H);
  const dE = new Float32Array(N), changed = new Uint8Array(N);
  let changedCount = 0;
  for (let i = 0; i < N; i++) {
    dE[i] = ciede2000(srcLab[i * 3]!, srcLab[i * 3 + 1]!, srcLab[i * 3 + 2]!, candLab[i * 3]!, candLab[i * 3 + 1]!, candLab[i * 3 + 2]!);
    if (dE[i]! > CHANGED_DE) { changed[i] = 1; changedCount++; }
  }
  const metrics: Record<CollateralMetric, number> = { d_meanshift_max: 0, a_task_comparea: 0, b_tile_max: 0, b_face_mean_max: 0, c_halo_dL_max: 0 };
  const evaluated: CollateralMetric[] = [], findings: CollateralFinding[] = [];
  const over = (metric: CollateralMetric, value: number) => value > thresholds[metric];

  // (a) changed components outside the allowed region.
  if (regions.allowed) {
    evaluated.push('a_task_comparea');
    const allowed = toBinary(regions.allowed, N), outside = new Uint8Array(N);
    for (let i = 0; i < N; i++) outside[i] = changed[i] && !allowed[i] ? 1 : 0;
    const parts = components(outside, W, H, Math.max(MIN_COMPONENT_PIXELS, Math.trunc(MIN_COMPONENT_FRACTION * N)));
    metrics.a_task_comparea = parts.reduce((sum, part) => sum + part.pixels, 0) / N;
    if (over('a_task_comparea', metrics.a_task_comparea)) for (const part of parts.slice(0, 6)) findings.push({ metric: 'a_task_comparea', value: part.pixels / N, threshold: thresholds.a_task_comparea, box: part.box, reason: `changed area of ${part.pixels} px outside the region the edit was allowed to touch` });
  }
  // (b, d) protected interiors: mean-colour shift and local hot spots.
  const interiors: { kind: CollateralInstanceKind; mask: Uint8Array; count: number }[] = [];
  for (const instance of regions.protected) {
    const mask = erode(toBinary(instance.mask, N), W, H, regions.band);
    let count = 0; for (let i = 0; i < N; i++) count += mask[i]!;
    if (count >= 200) interiors.push({ kind: instance.kind, mask, count });
  }
  if (interiors.length) {
    evaluated.push('d_meanshift_max', 'b_tile_max');
    for (const interior of interiors) {
      const s = [0, 0, 0], c = [0, 0, 0];
      for (let i = 0; i < N; i++) if (interior.mask[i]) for (let k = 0; k < 3; k++) { s[k]! += srcLab[i * 3 + k]!; c[k]! += candLab[i * 3 + k]!; }
      const shift = ciede2000(s[0]! / interior.count, s[1]! / interior.count, s[2]! / interior.count, c[0]! / interior.count, c[1]! / interior.count, c[2]! / interior.count);
      if (shift > metrics.d_meanshift_max) metrics.d_meanshift_max = shift;
      if (over('d_meanshift_max', shift)) findings.push({ metric: 'd_meanshift_max', value: shift, threshold: thresholds.d_meanshift_max, box: boundingBox(interior.mask, W)!, reason: `the whole ${interior.kind}'s mean colour shifted by dE ${shift.toFixed(1)} (re-graded, darkened or tinted)` });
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
    if (over('b_tile_max', metrics.b_tile_max)) for (const part of components(hot, W, H, 1).slice(0, 4)) findings.push({ metric: 'b_tile_max', value: metrics.b_tile_max, threshold: thresholds.b_tile_max, box: pad(part.box, Math.ceil(tile / 2), W, H), reason: 'a protected object was locally repainted (tile mean dE over the hot-spot limit)' });
  }
  // (b) face / head proxy.
  if (regions.faces.length) {
    evaluated.push('b_face_mean_max');
    for (const face of regions.faces) {
      const refined = skinRefine(source, toBinary(face, N));
      let total = 0, count = 0;
      for (let i = 0; i < N; i++) if (refined[i]) { total += dE[i]!; count++; }
      const mean = count ? total / count : 0;
      if (mean > metrics.b_face_mean_max) metrics.b_face_mean_max = mean;
      if (over('b_face_mean_max', mean)) findings.push({ metric: 'b_face_mean_max', value: mean, threshold: thresholds.b_face_mean_max, box: boundingBox(refined, W)!, reason: `a face or head changed (mean dE ${mean.toFixed(1)}): identity may have been regenerated` });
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
    if (best && over('c_halo_dL_max', metrics.c_halo_dL_max)) findings.push({ metric: 'c_halo_dL_max', value: metrics.c_halo_dL_max, threshold: thresholds.c_halo_dL_max, box: best, reason: `the rim just outside the subject got paler than its surroundings (dL* ${metrics.c_halo_dL_max.toFixed(1)}): a halo or pale fringe` });
  }
  const flagged = evaluated.some(metric => over(metric, metrics[metric]));
  return Object.freeze({ version: COLLATERAL_GATE_VERSION, flagged, metrics: Object.freeze(metrics), evaluated: Object.freeze(evaluated), findings: Object.freeze(findings), changedFraction: changedCount / N });
}

/** Up to `limit` inspection crops (1-512 px a side, inside the frame) around flagged components, for critic evidence. */
export function collateralEvidenceCrops(report: CollateralGateReport, width: number, height: number, limit = 4): GeneralImageInspectionRect[] {
  const crops: GeneralImageInspectionRect[] = [];
  for (const finding of report.findings) {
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
/** One factual sentence for a summary or journal; empty when nothing is flagged. */
export function collateralGateFact(report: CollateralGateReport, limit = 3): string {
  if (!report.flagged) return '';
  const parts = report.findings.slice(0, limit).map(f => `${f.reason} at x ${f.box.x}-${f.box.x + f.box.width}, y ${f.box.y}-${f.box.y + f.box.height}`);
  return `Host collateral check flagged possible damage outside the requested change: ${parts.join('; ')}. Compare source and candidate crops there before accepting.`;
}
