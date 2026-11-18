import type { GeneralImageMethodLogoCorner, GeneralImageMethodRecipeArtifact } from './methodRecipeTypes';
import { chooseMarketplaceCutout, estimateStudioSweepField, studioGlassContour, studioSweepCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { contrastSubjectCutout } from '@/lib/marketplace/contrastSubjectCutout';
import { isBusySceneOrMultiObject, segmentBusySceneSubject } from '@/lib/marketplace/busySceneCutout';
import { maskSanity } from '@/lib/marketplace/subject';
import { labelComponents } from '@/lib/marketplace/morphology';
import { measureMaxSourceEdgeContact, measureSourceEdgeContacts } from '@/lib/marketplace/qualification';
import { assessSubjectMatteConfidenceV1, assessSubjectMattePlacementV1 } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { measureStudioRimAgreement, studioBaseHasResidual, STUDIO_GLASS_MIN_RIM_AGREEMENT } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutQuality';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';
import type { SubjectCutoutMethod } from '@/lib/selection/subjectMask';
import { METHOD_CLIPPED_CONTACT } from './methodLocalFraming';

export const STUDIO_GLASS_SUBJECT_ROUTE = 'plain-background-glass';
export const LOCAL_OBJECT_ROUTE = 'local-object-model';

export function methodRequiresSubject(artifact: GeneralImageMethodRecipeArtifact): boolean {
  return artifact.helpers.some(h => h.op !== 'measure-source' && h.op !== 'reference-tone')
    || artifact.checks.some(c => c.scope === 'subject' || c.scope === 'background');
}

export interface LocalSubjectEvidence {
  readonly alpha: Uint8Array | null;
  /** Deterministic admission score, not an empirical probability of photographic correctness. */
  readonly confidence: number;
  readonly reason: string | null;
  readonly route: string;
  readonly borderContact: number;
}
export function localMethodWorkingSource(source: { width: number; height: number; rgba: Uint8Array }, maxEdge = 768) {
  const scale = Math.min(1, maxEdge / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale)), height = Math.max(1, Math.round(source.height * scale));
  if (scale === 1) return { width, height, data: source.rgba };
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const x0 = Math.floor(x * source.width / width), x1 = Math.ceil((x + 1) * source.width / width);
    const y0 = Math.floor(y * source.height / height), y1 = Math.ceil((y + 1) * source.height / height);
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) {
      const p = (sy * source.width + sx) * 4;
      r += source.rgba[p]!; g += source.rgba[p + 1]!; b += source.rgba[p + 2]!; a += source.rgba[p + 3]!;
    }
    const count = (x1 - x0) * (y1 - y0), p = (y * width + x) * 4;
    data[p] = Math.round(r / count); data[p + 1] = Math.round(g / count); data[p + 2] = Math.round(b / count); data[p + 3] = Math.round(a / count);
  }
  return { width, height, data };
}

/** The classical routes on the working grid. Their refusal is kept, and so is any mask they had, for the model route to be compared against. */
export function deriveClassicalSubject(source: { width: number; height: number; rgba: Uint8Array }, anchorClipped = false): { evidence: LocalSubjectEvidence; working: ReturnType<typeof localMethodWorkingSource>; workingAlpha: Uint8Array | null; hasAlpha: boolean; busy: boolean } {
  const working = localMethodWorkingSource(source);
  const { width, height, data: rgba } = working;
  let alpha: Uint8Array | null = null, method: SubjectCutoutMethod = 'plain-background', route = 'source-alpha';
  let hasAlpha = false, busy = false;
  for (let i = 3; i < source.rgba.length; i += 4) if (source.rgba[i] !== 255) { hasAlpha = true; break; }
  const result = (evidence: LocalSubjectEvidence) => ({ evidence, working, workingAlpha: alpha, hasAlpha, busy });
  if (hasAlpha) {
    alpha = Uint8Array.from({ length: width * height }, (_, i) => rgba[i * 4 + 3]!);
  } else {
    const plain = chooseMarketplaceCutout(working, null);
    if (plain) {
      alpha = plain.alpha; method = plain.method; route = 'plain-background';
      const studio = plain.sweep && plain.seedAlpha
        ? { alpha: plain.alpha, unfeathered: plain.seedAlpha, sweep: plain.sweep }
        : studioSweepCutout(working);
      const glass = studio && studioGlassContour(working, studio);
      if (studio && glass) {
        if (glass.widenedBase || studioBaseHasResidual(width, height, rgba, glass.alpha, studio.sweep)
          || measureStudioRimAgreement(width, height, rgba, glass.alpha, studio.sweep) < STUDIO_GLASS_MIN_RIM_AGREEMENT) {
          return result({ alpha: null, confidence: 0, reason: 'not-separated', route, borderContact: 0 });
        }
        alpha = glass.alpha;
        route = STUDIO_GLASS_SUBJECT_ROUTE;
      }
    } else {
      const contrast = contrastSubjectCutout(working);
      if (isBusySceneOrMultiObject(working, contrast)) {
        busy = true;
        const scene = segmentBusySceneSubject(working);
        if (scene?.status === 'ambiguous') return result({ alpha: null, confidence: 0, reason: scene.reason, route: 'busy-scene', borderContact: 1 });
        if (scene?.status === 'cutout') { alpha = scene.alpha; route = 'busy-scene'; method = 'contrast'; }
      } else if (contrast) { alpha = contrast.alpha; route = 'contrast'; method = 'contrast'; }
    }
  }
  if (!alpha) return result({ alpha: null, confidence: 0, reason: 'no-subject', route, borderContact: 1 });
  const sanity = maskSanity(alpha, { width, height });
  const borderContact = Math.max(sanity.borderContact, measureMaxSourceEdgeContact(alpha, { width, height }));
  const clipped = borderContact > METHOD_CLIPPED_CONTACT;
  // The source's own matte explicitly supplies the product. An opaque clipped scene still needs product evidence.
  let reason: string | null = !sanity.sane ? sanity.reason ?? 'mask-sanity-failed'
    : clipped && !(anchorClipped && hasAlpha) ? 'cropped-at-source-frame' : null;
  if (!reason && clipped && consolidateSubjectMatte(alpha, width, height).pieces > 1) reason = 'more-than-one-product';
  const assess = route === STUDIO_GLASS_SUBJECT_ROUTE ? assessSubjectMattePlacementV1 : assessSubjectMatteConfidenceV1;
  if (!reason && !hasAlpha && assess({ width, height, rgba, subjectAlpha: alpha, method, hasFace: false }) === 'low') reason = 'not-separated';
  if (!reason && consolidateSubjectMatte(alpha, width, height).pieces > 1) reason = 'more-than-one-product';
  return result({ alpha: reason ? null : hasAlpha ? Uint8Array.from({ length: source.width * source.height }, (_, i) => source.rgba[i * 4 + 3]!)
    : upsampleAlpha8Bilinear(alpha, width, height, source.width, source.height),
  confidence: reason ? 0 : route === 'source-alpha' ? 1 : 0.95, reason, route, borderContact });
}

/** The object model may answer only an opaque, quiet photo whose classical outline is missing or unreliable. */
export function localObjectModelMayAnswer(classical: ReturnType<typeof deriveClassicalSubject>): boolean {
  const reason = classical.evidence.reason;
  if (!reason || classical.hasAlpha || classical.busy || classical.evidence.route === 'busy-scene') return false;
  return reason === 'not-separated' || reason === 'no-subject' || reason.startsWith('mask covers');
}

/** All segmentation is local. A refusal survives every fallback, including a supplied coarse matte. */
export function deriveLocalSubjectEvidence(source: { width: number; height: number; rgba: Uint8Array }, admitted?: LocalSubjectEvidence, anchorClipped = false): LocalSubjectEvidence {
  if (admitted?.reason) return { ...admitted, alpha: null };
  if (!admitted?.alpha) return deriveClassicalSubject(source, anchorClipped).evidence;
  const working = localMethodWorkingSource(source);
  const { width, height } = working;
  if (admitted.alpha.length !== source.width * source.height || !Number.isFinite(admitted.confidence) || admitted.confidence < 0.95) return { alpha: null, confidence: 0, reason: 'matte-confidence-unavailable', route: admitted.route, borderContact: 1 };
  const alpha = upsampleAlpha8Bilinear(admitted.alpha, source.width, source.height, width, height);
  const sanity = maskSanity(alpha, { width, height });
  const borderContact = Math.max(sanity.borderContact, measureMaxSourceEdgeContact(alpha, { width, height }));
  const clipped = borderContact > METHOD_CLIPPED_CONTACT;
  const verifiedPair = admitted.route === 'sam31-text' || admitted.route === 'sam31-text+source-contour';
  const reason: string | null = !sanity.sane ? sanity.reason ?? 'mask-sanity-failed'
    : clipped && !anchorClipped ? 'cropped-at-source-frame'
    : (clipped || !verifiedPair) && consolidateSubjectMatte(alpha, width, height).pieces > 1 ? 'more-than-one-product' : null;
  return { alpha: reason ? null : admitted.alpha.slice(), confidence: reason ? 0 : admitted.confidence, reason, route: admitted.route, borderContact };
}

/** Thresholds for admitting a matte the classical routes did not produce (a local model's, or one an agent supplied). */
export const SUBJECT_MATTE_ADMISSION = Object.freeze({
  /** Share of the frame the subject may cover; outside this it is specks or the whole frame. */
  minimumCoverage: 0.01, maximumCoverage: 0.8,
  /** Largest per-side share of the outermost pixel ring the subject may touch: a product cut by the frame is incomplete. */
  maximumFrameContact: 0.025,
  /** A second piece at least this share of the largest makes the matte split rather than one product. */
  significantPiece: 0.02,
  /** Share of contour pixels that must sit on a real edge in the photograph. */
  minimumEdgeAgreement: 0.85,
  /** Least source gradient (0..255 per channel) that counts as an edge under the contour. */
  edgeGradient: 6,
  /** An edge must also be this many times the median texture 3 to 8 px either side of the contour. */
  edgeOverTexture: 2,
  /**
   * The model's own confidence: SAM's predicted IoU for the box answer and detector confidence for a text answer.
   * A sneaker torn apart by a swing tag scored 0.90 and 0.52 while every clean product scored at least 0.97 or 0.88.
   */
  minimumBoxScore: 0.95, minimumTextScore: 0.8,
  /** The object model's decisiveness over its own matte (see `objectModelDecisiveness`). */
  minimumObjectScore: 0.9,
  /** A second shoe can be partly occluded. The higher-scoring instance and classical silhouette must corroborate it. */
  minimumPairedTextScore: 0.7,
  /** Intersection over union also catches a plausible contour that leaves part of the product behind. */
  minimumClassicalOverlap: 0.75,
  /** The object model only rules out gross contradictions of the classical outline. */
  minimumObjectClassicalOverlap: 0.3,
  /** Two individually plausible masks can still omit a visible attachment from the shared silhouette. */
  minimumPairedClassicalCoverage: 0.9,
  /** Share of the subject a detected person or animal may cover before the matte is refused. */
  maximumExcludedOverlap: 0.3,
});

export interface SubjectMatteMeasures {
  readonly modelScore?: number;
  readonly pieces: number;
  readonly coverage: number;
  readonly frameContact: number;
  readonly edgeAgreement: number;
  readonly classicalOverlap: number | null;
  readonly classicalCoverage: number | null;
  readonly excludedOverlap: number;
}

/** Area-average resample of an alpha8 plane; exact for downscales, blocky but safe for the rare upscale. */
export function resampleAlphaArea(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  if (sw === dw && sh === dh) return src.slice();
  const out = new Uint8Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor(y * sh / dh), y1 = Math.max(y0 + 1, Math.ceil((y + 1) * sh / dh));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor(x * sw / dw), x1 = Math.max(x0 + 1, Math.ceil((x + 1) * sw / dw));
      let sum = 0;
      for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) sum += src[sy * sw + sx]!;
      out[y * dw + x] = Math.round(sum / ((x1 - x0) * (y1 - y0)));
    }
  }
  return out;
}

/**
 * Keeps the largest piece of a binary matte, or both significant pieces of a verified pair, and fills pinholes.
 * Returns how many pieces were large enough to count, so a split subject is still refused.
 */
export function consolidateSubjectMatte(mask: Uint8Array, width: number, height: number, pair = false): { mask: Uint8Array; pieces: number } {
  const on = Uint8Array.from(mask, v => (v >= 128 ? 1 : 0));
  const { labels, components } = labelComponents(on, width, height, 8);
  if (!components.length) return { mask: new Uint8Array(mask.length), pieces: 0 };
  const largest = components.reduce((a, b) => (b.pixels > a.pixels ? b : a));
  const significant = components.filter(c => c.pixels >= largest.pixels * SUBJECT_MATTE_ADMISSION.significantPiece);
  const pieces = significant.length;
  const keep = new Set(pair && pieces === 2 ? significant.map(c => c.id) : [largest.id]);
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < out.length; i++) if (keep.has(labels[i]!)) out[i] = 255;
  // Holes smaller than a speck are model noise; larger openings (a handle, a strap loop) stay background.
  const holes = labelComponents(Uint8Array.from(out, v => (v ? 0 : 1)), width, height, 4);
  const pinhole = Math.max(4, largest.pixels * 0.002);
  const small = new Set(holes.components.filter(c => !c.touchesFrame && c.pixels <= pinhole).map(c => c.id));
  if (small.size) for (let i = 0; i < out.length; i++) if (!out[i] && small.has(holes.labels[i]!)) out[i] = 255;
  return { mask: out, pieces };
}

function sourceGradient(working: { width: number; height: number; data: Uint8Array }): Float32Array {
  const { width: w, height: h, data } = working;
  const gradient = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    let best = 0;
    for (let c = 0; c < 3; c++) {
      const p = (dx: number, dy: number) => data[((y + dy) * w + x + dx) * 4 + c]!;
      const gx = p(1, -1) + 2 * p(1, 0) + p(1, 1) - p(-1, -1) - 2 * p(-1, 0) - p(-1, 1);
      const gy = p(-1, 1) + 2 * p(0, 1) + p(1, 1) - p(-1, -1) - 2 * p(0, -1) - p(1, -1);
      best = Math.max(best, Math.hypot(gx, gy) / 4);
    }
    gradient[y * w + x] = best;
  }
  return gradient;
}

/**
 * Share of contour pixels that sit on an edge clearly stronger than the texture beside the contour. Measured on the
 * photographs: true product contours score 0.86 to 1.0; the same contours moved 8 px score 0.39 to 0.77 and grown
 * 6 px score at most 0.48. Comparing with the nearby band, not an absolute level, keeps faint glass edges on white
 * and busy shelves on the same scale.
 */
function edgeAgreement(working: { width: number; height: number; data: Uint8Array }, on: Uint8Array): number {
  const { width: w, height: h } = working;
  const gradient = sourceGradient(working);
  // Two-pass chamfer distance to the contour, on both sides of it.
  const distance = new Float32Array(w * h).fill(1e9);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    if (on[i] !== on[i - 1] || on[i] !== on[i + 1] || on[i] !== on[i - w] || on[i] !== on[i + w]) distance[i] = 0;
  }
  for (let y = 1; y < h; y++) for (let x = 1; x < w; x++) { const i = y * w + x; distance[i] = Math.min(distance[i]!, distance[i - 1]! + 1, distance[i - w]! + 1); }
  for (let y = h - 2; y >= 0; y--) for (let x = w - 2; x >= 0; x--) { const i = y * w + x; distance[i] = Math.min(distance[i]!, distance[i + 1]! + 1, distance[i + w]! + 1); }
  const contour: number[] = [], band: number[] = [];
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x, d = distance[i]!;
    if (d === 0) {
      let best = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) best = Math.max(best, gradient[i + dy * w + dx]!);
      contour.push(best);
    } else if (d >= 3 && d <= 8) band.push(gradient[i]!);
  }
  if (!contour.length) return 0;
  band.sort((p, q) => p - q);
  const texture = band[band.length >> 1] ?? 0;
  const edge = Math.max(SUBJECT_MATTE_ADMISSION.edgeGradient, SUBJECT_MATTE_ADMISSION.edgeOverTexture * texture);
  return contour.filter(v => v >= edge).length / contour.length;
}

export function subjectMaskOverlap(mask: Uint8Array, other: Uint8Array) {
  let overlap = 0, area = 0, union = 0;
  for (let i = 0; i < mask.length; i++) {
    const a = mask[i]! >= 128, b = other[i]! >= 128;
    if (a) area++;
    if (a && b) overlap++;
    if (a || b) union++;
  }
  const otherArea = union + overlap - area;
  return { iou: union ? overlap / union : 0, inside: area ? overlap / area : 0, otherInside: otherArea ? overlap / otherArea : 0 };
}

/**
 * Admission checks the contour against the photo and, when available, the non-busy classical silhouette. Only a
 * pair supported by distinct detections can have two pieces.
 */
export function assessSubjectMatte(working: { width: number; height: number; data: Uint8Array }, alpha: Uint8Array, options: { pieces: number; pair?: boolean; anchorClipped?: boolean; classical?: Uint8Array | null; excluded?: readonly Uint8Array[]; modelScore?: { kind: 'box' | 'text' | 'object'; value: number } }): { measures: SubjectMatteMeasures; reason: string | null } {
  const { width, height } = working, n = width * height;
  const on = Uint8Array.from(alpha, v => (v >= 128 ? 1 : 0));
  let area = 0;
  for (let i = 0; i < n; i++) area += on[i]!;
  const coverage = area / n;
  const frameContact = measureMaxSourceEdgeContact(alpha, { width, height });
  const agreement = area ? edgeAgreement(working, on) : 0;
  const comparison = options.classical ? subjectMaskOverlap(alpha, options.classical) : null;
  const objectModel = options.modelScore?.kind === 'object';
  const classicalOverlap = comparison ? (objectModel ? Math.max(comparison.inside, comparison.otherInside) : comparison.iou) : null;
  const classicalCoverage = comparison?.otherInside ?? null;
  const excludedOverlap = Math.max(0, ...(options.excluded ?? []).map(mask => subjectMaskOverlap(alpha, mask).inside));
  const limits = SUBJECT_MATTE_ADMISSION;
  const model = options.modelScore;
  const clippedSides = options.anchorClipped && options.excluded && model
    ? Object.values(measureSourceEdgeContacts(alpha, working)).filter(contact => contact > METHOD_CLIPPED_CONTACT).length : 0;
  const canAnchor = clippedSides >= 1 && clippedSides <= 2 && excludedOverlap === 0;
  const minimumScore = objectModel ? limits.minimumObjectScore : model?.kind === 'box' ? limits.minimumBoxScore
    : options.pair ? limits.minimumPairedTextScore : limits.minimumTextScore;
  const minimumOverlap = objectModel ? limits.minimumObjectClassicalOverlap : limits.minimumClassicalOverlap;
  const reason = model && model.value < minimumScore ? 'model-unsure'
    : options.pieces !== 1 && !(options.pair && options.pieces === 2) ? (options.pieces ? 'split-subject' : 'no-subject')
    : coverage < limits.minimumCoverage || coverage > limits.maximumCoverage ? 'implausible-subject-size'
    : frameContact > limits.maximumFrameContact && !canAnchor ? 'cropped-at-source-frame'
    : excludedOverlap > limits.maximumExcludedOverlap ? 'person-or-animal'
    : agreement < limits.minimumEdgeAgreement ? 'edge-disagreement'
    : classicalOverlap !== null && classicalOverlap < minimumOverlap ? 'contradicts-classical-mask'
    : options.pair && (classicalCoverage ?? 0) < limits.minimumPairedClassicalCoverage ? 'incomplete-pair' : null;
  return { measures: { ...(model ? { modelScore: model.value } : {}), pieces: options.pieces, coverage, frameContact, edgeAgreement: agreement, classicalOverlap, classicalCoverage, excludedOverlap }, reason };
}

/** A deterministic admission score above the runner's floor, rising with how well the contour sits on photographic edges. */
export function admittedMatteConfidence(measures: SubjectMatteMeasures): number {
  const floor = SUBJECT_MATTE_ADMISSION.minimumEdgeAgreement;
  return 0.95 + 0.04 * Math.max(0, Math.min(1, (measures.edgeAgreement - floor) / (1 - floor)));
}
export { estimateStudioSweepField };

export interface LocalMethodMarkFindingInput {
  readonly template: string;
  readonly corner: GeneralImageMethodLogoCorner;
  readonly box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  /** `box.width * box.height` bytes, positive on the mark's ink and zero elsewhere. */
  readonly ink: Uint8Array;
  readonly onPlainBackground: boolean;
  readonly touchesProduct?: boolean;
  readonly confidence: number;
}
export interface LocalMethodMarkEvidence {
  readonly width: number;
  readonly height: number;
  readonly pixelDigest: string;
  readonly mark?: LocalMethodMarkFindingInput | null;
  readonly overlayText?: { readonly confidence: 'high' | 'low' } | null;
}
export interface ValidatedLocalMethodMark {
  readonly template: string;
  readonly corner: GeneralImageMethodLogoCorner;
  readonly box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly ink: Uint8Array;
  readonly onPlainBackground: boolean;
  readonly fillRgb: readonly [number, number, number];
  /** Working copy of `source.rgba` with plain-background mark ink replaced by `fillRgb`, or null when not plain. */
  readonly cleanedRgba: Uint8Array | null;
}
export type ValidatedLocalMethodMarkEvidence =
  | { readonly ok: false; readonly reason: 'stale-mark-evidence' | 'invalid-mark-evidence' }
  | { readonly ok: true; readonly overlayHigh: boolean; readonly mark: ValidatedLocalMethodMark | null };

const MARK_CORNERS: readonly GeneralImageMethodLogoCorner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
const medianByte = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[sorted.length >> 1]! : 255;
};
const maxChannelDiff = (rgba: Uint8Array, p: number, rgb: readonly number[]) =>
  Math.max(Math.abs(rgba[p]! - rgb[0]!), Math.abs(rgba[p + 1]! - rgb[1]!), Math.abs(rgba[p + 2]! - rgb[2]!));

/**
 * Validates untrusted set-level mark evidence against the exact `source.rgba` bytes the runner is about to process.
 * Even when the caller claims `onPlainBackground: true`, the runner re-checks the corner border, frame perimeter,
 * inward probe and immediate ink boundary on `source.rgba` before allowing any pixel to be masked as backdrop.
 */
export function validateLocalMethodMarkEvidence(
  source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array },
  pixelDigest: string,
  raw: LocalMethodMarkEvidence | undefined,
): ValidatedLocalMethodMarkEvidence {
  if (raw === undefined) return { ok: true, overlayHigh: false, mark: null };
  if (!raw || typeof raw !== 'object' || raw.pixelDigest !== pixelDigest || raw.width !== source.width || raw.height !== source.height) {
    return { ok: false, reason: 'stale-mark-evidence' };
  }
  let overlayHigh = false;
  if (raw.overlayText !== undefined && raw.overlayText !== null) {
    if (typeof raw.overlayText !== 'object' || (raw.overlayText.confidence !== 'high' && raw.overlayText.confidence !== 'low')) {
      return { ok: false, reason: 'invalid-mark-evidence' };
    }
    overlayHigh = raw.overlayText.confidence === 'high';
  }
  if (raw.mark === undefined || raw.mark === null) return { ok: true, overlayHigh, mark: null };
  const m = raw.mark;
  if (typeof m !== 'object' || typeof m.template !== 'string' || m.template.length < 1 || m.template.length > 80
    || !MARK_CORNERS.includes(m.corner) || typeof m.onPlainBackground !== 'boolean'
    || (m.touchesProduct !== undefined && typeof m.touchesProduct !== 'boolean')
    || typeof m.confidence !== 'number' || !Number.isFinite(m.confidence) || m.confidence < 0.5 || m.confidence > 1
    || !m.box || typeof m.box !== 'object') {
    return { ok: false, reason: 'invalid-mark-evidence' };
  }
  const { x, y, width: bw, height: bh } = m.box;
  const { width, height, rgba } = source;
  if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || !Number.isSafeInteger(bw) || !Number.isSafeInteger(bh)
    || x < 0 || y < 0 || bw < 4 || bh < 4 || x + bw > width || y + bh > height
    || bw > width * 0.40 || bh > height * 0.20 || bw * bh > width * height * 0.10
    || !(m.ink instanceof Uint8Array) || m.ink.length !== bw * bh) {
    return { ok: false, reason: 'invalid-mark-evidence' };
  }
  const isRight = m.corner.endsWith('right'), isBottom = m.corner.startsWith('bottom');
  const insetX = isRight ? width - (x + bw) : x, insetY = isBottom ? height - (y + bh) : y;
  if (insetX > width * 0.12 || insetY > height * 0.12) return { ok: false, reason: 'invalid-mark-evidence' };
  let inkPixels = 0;
  for (let i = 0; i < m.ink.length; i++) if (m.ink[i]! > 0) inkPixels++;
  if (inkPixels === 0) return { ok: false, reason: 'invalid-mark-evidence' };

  const box = { x, y, width: bw, height: bh };
  const ink = m.ink.slice();
  if (!m.onPlainBackground || m.touchesProduct === true || width < 64 || height < 64) {
    return { ok: true, overlayHigh, mark: { template: m.template, corner: m.corner, box, ink, onPlainBackground: false, fillRgb: [255, 255, 255], cleanedRgba: null } };
  }

  // Re-verify plain background directly on `source.rgba` before filling a single pixel.
  const winW = Math.max(24, Math.round(width * 0.34)), winH = Math.max(16, Math.round(height * 0.16));
  const winX = isRight ? width - winW : 0, winY = isBottom ? height - winH : 0;
  const channels: number[][] = [[], [], []];
  let opaqueCorner = true;
  const outerYs = isBottom ? [height - 1, Math.max(0, height - 2)] : [0, Math.min(height - 1, 1)];
  const outerXs = isRight ? [width - 1, Math.max(0, width - 2)] : [0, Math.min(width - 1, 1)];
  for (let cx = winX; cx < winX + winW && opaqueCorner; cx++) for (const cy of outerYs) {
    const p = (cy * width + cx) * 4;
    if (rgba[p + 3]! < 240) { opaqueCorner = false; break; }
    for (let c = 0; c < 3; c++) channels[c]!.push(rgba[p + c]!);
  }
  for (let cy = winY; cy < winY + winH && opaqueCorner; cy++) for (const cx of outerXs) {
    const p = (cy * width + cx) * 4;
    if (rgba[p + 3]! < 240) { opaqueCorner = false; break; }
    for (let c = 0; c < 3; c++) channels[c]!.push(rgba[p + c]!);
  }
  if (!opaqueCorner) {
    return { ok: true, overlayHigh, mark: { template: m.template, corner: m.corner, box, ink, onPlainBackground: false, fillRgb: [255, 255, 255], cleanedRgba: null } };
  }
  for (const ch of channels) ch.sort((a, b) => a - b);
  const spread = Math.max(...channels.map(ch => (ch[Math.floor(ch.length * 0.85)] ?? 255) - (ch[Math.floor(ch.length * 0.15)] ?? 0)));
  const cornerRgb: [number, number, number] = [medianByte(channels[0]!), medianByte(channels[1]!), medianByte(channels[2]!)];
  const cornerPlain = spread <= 12 && Math.min(...cornerRgb) >= 175 && Math.max(...cornerRgb) - Math.min(...cornerRgb) <= 35;

  let frameClean = 0, frameTotal = 0, transparentBorder = false;
  const checkBorder = (px: number, py: number) => {
    const p = (py * width + px) * 4;
    if (rgba[p + 3]! < 240) transparentBorder = true;
    frameTotal++;
    if (maxChannelDiff(rgba, p, cornerRgb) <= 28) frameClean++;
  };
  for (let px = 0; px < width; px += 2) { checkBorder(px, 0); checkBorder(px, height - 1); }
  for (let py = 0; py < height; py += 2) { checkBorder(0, py); checkBorder(width - 1, py); }

  const probe = Math.max(3, Math.round(Math.min(width, height) * 0.025));
  const ring: number[][] = [[], [], []];
  let ringClean = 0, ringTotal = 0;
  const sampleRing = (px: number, py: number) => {
    const p = (py * width + px) * 4;
    ringTotal++;
    if (rgba[p + 3]! >= 240 && maxChannelDiff(rgba, p, cornerRgb) <= 22) {
      ringClean++;
      for (let c = 0; c < 3; c++) ring[c]!.push(rgba[p + c]!);
    }
  };
  const inwardY = isBottom ? y - probe : y + bh - 1 + probe;
  const inwardX = isRight ? x - probe : x + bw - 1 + probe;
  if (inwardY >= 0 && inwardY < height) for (let px = Math.max(0, x - probe); px < Math.min(width, x + bw); px++) sampleRing(px, inwardY);
  if (inwardX >= 0 && inwardX < width) for (let py = Math.max(0, y - probe); py < Math.min(height, y + bh); py++) sampleRing(inwardX, py);
  const fillRgb: [number, number, number] = ring[0]!.length >= 8
    ? [medianByte(ring[0]!), medianByte(ring[1]!), medianByte(ring[2]!)]
    : cornerRgb;

  // Immediate 1-px outer boundary of `ink > 0` plus background share inside `box` prevent erasing a solid product block.
  let boundaryClean = 0, boundaryTotal = 0, boxPlain = 0;
  const hasInkAt = (px: number, py: number) => px >= x && px < x + bw && py >= y && py < y + bh && ink[(py - y) * bw + (px - x)]! > 0;
  for (let py = Math.max(0, y - 1); py <= Math.min(height - 1, y + bh); py++) {
    for (let px = Math.max(0, x - 1); px <= Math.min(width - 1, x + bw); px++) {
      const inBox = px >= x && px < x + bw && py >= y && py < y + bh;
      const p = (py * width + px) * 4;
      if (inBox && (!ink[(py - y) * bw + (px - x)] || maxChannelDiff(rgba, p, fillRgb) <= 28)) boxPlain++;
      if (hasInkAt(px, py)) continue;
      if (hasInkAt(px - 1, py) || hasInkAt(px + 1, py) || hasInkAt(px, py - 1) || hasInkAt(px, py + 1)) {
        boundaryTotal++;
        if (rgba[p + 3]! >= 240 && maxChannelDiff(rgba, p, fillRgb) <= 32) boundaryClean++;
      }
    }
  }
  const verifiedPlain = !transparentBorder && cornerPlain
    && frameClean / Math.max(1, frameTotal) >= 0.50
    && ringTotal > 0 && ringClean / ringTotal >= 0.60
    && boundaryTotal > 0 && boundaryClean / boundaryTotal >= 0.70
    && boxPlain / (bw * bh) >= 0.08;
  if (!verifiedPlain) {
    return { ok: true, overlayHigh, mark: { template: m.template, corner: m.corner, box, ink, onPlainBackground: false, fillRgb, cleanedRgba: null } };
  }
  const cleanedRgba = rgba.slice();
  for (let ly = 0; ly < bh; ly++) for (let lx = 0; lx < bw; lx++) {
    if (!ink[ly * bw + lx]) continue;
    const p = ((y + ly) * width + (x + lx)) * 4;
    cleanedRgba[p] = fillRgb[0];
    cleanedRgba[p + 1] = fillRgb[1];
    cleanedRgba[p + 2] = fillRgb[2];
    cleanedRgba[p + 3] = 255;
  }
  return { ok: true, overlayHigh, mark: { template: m.template, corner: m.corner, box, ink, onPlainBackground: true, fillRgb, cleanedRgba } };
}

export function clearMarkFromAlpha(alpha: Uint8Array, sourceWidth: number, mark: ValidatedLocalMethodMark | null): void {
  if (!mark?.onPlainBackground) return;
  const { x, y, width: bw, height: bh } = mark.box;
  for (let ly = 0; ly < bh; ly++) for (let lx = 0; lx < bw; lx++) {
    if (mark.ink[ly * bw + lx]) alpha[(y + ly) * sourceWidth + (x + lx)] = 0;
  }
}
