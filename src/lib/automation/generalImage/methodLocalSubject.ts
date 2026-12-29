import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { inspectPlainPngBase64 } from '@/lib/image/plainPng';
import { canDecodePngWithoutColorConversion, decodePngPixels } from '@/lib/image/pngDecoder';
import { inspectCredentialSafePlainPngBase64 } from './methodCredentialSafePng';
import {
  GENERAL_IMAGE_METHOD_MARK_LIMITS,
  resolveReplacementMarkInsets,
  type GeneralImageMethodLogoCorner,
  type GeneralImageMethodMarginText,
  type GeneralImageMethodRecipeArtifact,
  type GeneralImageMethodReplacementMark,
} from './methodRecipeTypes';
import {
  cleanApprovedDetachedMarginMarks,
  detectOverlayText,
  matchReplacementMarkOnSource,
  verifyBrandMarkTemplateOnSource,
  type BrandMarkRaster,
  type OverlayTextFinding,
  type OverlayTextKind,
  type ReplacementMarkMatchInput,
} from '@/lib/marketplace/brandMarks';
import { chooseMarketplaceCutout, estimateStudioSweepField, sampleStudioSweepAt, studioGlassContour, studioSweepCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { areaAverageAlpha as resampleAlphaArea, areaAverageRgba } from '@/lib/selection/areaAverage';
import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { contrastSubjectCutout } from '@/lib/marketplace/contrastSubjectCutout';
import { isBusySceneOrMultiObject, segmentBusySceneSubject, type BusySubjectSceneEvidence } from '@/lib/marketplace/busySceneCutout';
import { judgeMaskSanity, judgeOnStudioBackdrop, MASK_COVERAGE_MAX, maskSanity } from '@/lib/marketplace/maskSanity';
import { dilate, erode, labelComponents, type MaskComponent } from '@/lib/marketplace/morphology';
import { measureMaxSourceEdgeContact, measureSourceEdgeContacts } from '@/lib/marketplace/qualification';
import { assessSubjectMatteConfidenceV1, assessSubjectMattePlacementV1, restorePunchedLabels } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { measureStudioRimAgreement, studioBaseHasResidual, STUDIO_GLASS_MIN_RIM_AGREEMENT } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutQuality';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';
import { srgb8ToLab } from '@/lib/marketplace/color';
import type { SubjectCutoutMethod } from '@/lib/selection/subjectMask';
import { admitBrandMarkInk } from './logoPlacement';
import { METHOD_CLIPPED_CONTACT, VISIBLE_INK_FLOOR } from './methodLocalFraming';
import { outlineHoldsBackdrop } from './methodLocalLeakedBackdrop';
import { SOURCE_CUTOUT_TRANSPARENT_ALPHA, sourceHasTransparentExterior } from './methodLocalSourceAlpha';

export { resampleAlphaArea };
export { SOURCE_CUTOUT_MIN_TRANSPARENT, SOURCE_CUTOUT_TRANSPARENT_ALPHA, sourceHasTransparentExterior } from './methodLocalSourceAlpha';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Constants and Classical Subject Separation — Route identifiers, working-grid downsampling, classical cutouts, and subject-evidence dispatch.
//   2. Matte Admission and Consolidation          — Contour edge-agreement scoring, component consolidation, and capability subject-mask admission.
//   3. Brand Mark and Overlay-Text Validation     — Template verification, overlay-text classification, replacement-logo matching, and matte mark clearing.
//   4. Approved Detached Margin Marks             — Human-approved margin-mark template decoding and fail-closed leave-out application.
//   5. Capability Exclusion-Mask Guards           — Product non-erasure, plain-backdrop ring verification, and post-mark exclusion composition.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Constants and Classical Subject Separation ──────────────────────────────

export const STUDIO_GLASS_SUBJECT_ROUTE = 'plain-background-glass';
export const LOCAL_OBJECT_ROUTE = 'local-object-model';
/** The outline a person showed in Review for this very photo; it is never read as found by the app alone. */
export const PERSON_OUTLINE_ROUTE = 'person-outline';
/** An outline that was seen as a shape, not worked out from the backdrop's color: a second witness beside the colors. */
export const outlineWasSeen = (route: string | undefined): boolean => route === LOCAL_OBJECT_ROUTE || route === PERSON_OUTLINE_ROUTE;
export const CAPABILITY_SUBJECT_ROUTE = 'capability-subject-mask';
export const CAPABILITY_MAX_PRODUCT_SET_PIECES = 16;
export const CAPABILITY_SUBJECT_MIN_COVERAGE = 0.005;
export const CAPABILITY_SUBJECT_MAX_FRAME_CONTACT = 0.02;

export function methodRequiresSubject(artifact: GeneralImageMethodRecipeArtifact): boolean {
  return artifact.helpers.some(h => h.op !== 'measure-source' && h.op !== 'reference-tone')
    || artifact.checks.some(c => c.scope === 'subject' || c.scope === 'background');
}

export interface LocalSubjectExcludedMask {
  readonly width: number;
  readonly height: number;
  readonly alpha: Uint8Array;
}

export interface LocalSubjectEvidence {
  readonly alpha: Uint8Array | null;
  /** Deterministic admission score, not an empirical probability of photographic correctness. */
  readonly confidence: number;
  readonly reason: string | null;
  readonly route: string;
  readonly borderContact: number;
  /** Admitted piece count for a verified multi-piece `capability-subject-mask` product set (`1..16`). */
  readonly allowedPieces?: number;
  /** How many things that stand apart a person showed; absent for one. */
  readonly things?: number;
  /** Person/animal exclusion masks returned by local SAM (`[]` = checked, none found; `undefined` = not checked). */
  readonly excludedMasks?: readonly LocalSubjectExcludedMask[];
  /** Detached corner pieces left out of the matte as logo or badge evidence (see `CORNER_MARK_PIECE`); absent when none. */
  readonly cornerMarksSetAside?: number;
  /** Specks of compression noise cleared from the outline (see `clearBackdropNoise`); absent when none. */
  readonly noiseCleared?: number;
  /** A source-alpha cut-out trimmed to its own outline (matte on all four frame edges): framed whole, never as source-clipped. */
  readonly trimmedCutout?: true;
  /** The outline reads as one product only because punched-out plates were given back to it (see `judgeGivenBackPlates`). */
  readonly platesGivenBack?: true;
}

export function resampleSubjectExcludedMasks(
  excludedMasks: readonly LocalSubjectExcludedMask[] | undefined,
  targetWidth: number,
  targetHeight: number,
): { readonly ok: true; readonly masks: readonly Uint8Array[] | undefined } | { readonly ok: false } {
  if (excludedMasks === undefined) return { ok: true, masks: undefined };
  if (!Array.isArray(excludedMasks)) return { ok: false };
  const masks: Uint8Array[] = [];
  for (const entry of excludedMasks) {
    if (!entry || typeof entry !== 'object'
      || !Number.isSafeInteger(entry.width) || !Number.isSafeInteger(entry.height)
      || entry.width < 1 || entry.height < 1
      || !(entry.alpha instanceof Uint8Array) || entry.alpha.length !== entry.width * entry.height) {
      return { ok: false };
    }
    masks.push(resampleAlphaArea(entry.alpha, entry.width, entry.height, targetWidth, targetHeight));
  }
  return { ok: true, masks };
}
function localMethodWorkingGeometry(source: { width: number; height: number }, maxEdge = 768) {
  const scale = Math.min(1, maxEdge / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale)), height = Math.max(1, Math.round(source.height * scale));
  return { width, height, scale };
}

/** Per-source-buffer cache of box-downscaled working images; dies with the buffer (no strong refs). */
const workingSourceMemo = new WeakMap<Uint8Array, Map<number, {
  srcWidth: number; srcHeight: number; fingerprint: number;
  result: { width: number; height: number; data: Uint8Array };
}>>();
/** Cheap in-place-mutation guard: 64 strided pixels folded into one number. */
function workingSourceFingerprint(rgba: Uint8Array): number {
  const pixels = rgba.length >> 2, step = Math.max(1, Math.floor(pixels / 64));
  let h = rgba.length | 0;
  for (let i = 0, n = 0; i < pixels && n < 64; i += step, n++) {
    const p = i * 4;
    h = (Math.imul(h, 31) + rgba[p]!) | 0; h = (Math.imul(h, 31) + rgba[p + 1]!) | 0;
    h = (Math.imul(h, 31) + rgba[p + 2]!) | 0; h = (Math.imul(h, 31) + rgba[p + 3]!) | 0;
  }
  return h;
}

/** Memoised on the source buffer identity: repeat callers share one result object; treat `data` as read-only. */
export function localMethodWorkingSource(source: { width: number; height: number; rgba: Uint8Array }, maxEdge = 768) {
  const { width, height, scale } = localMethodWorkingGeometry(source, maxEdge);
  if (scale === 1) return { width, height, data: source.rgba };
  const fingerprint = workingSourceFingerprint(source.rgba);
  let byEdge = workingSourceMemo.get(source.rgba);
  const hit = byEdge?.get(maxEdge);
  if (hit && hit.srcWidth === source.width && hit.srcHeight === source.height && hit.fingerprint === fingerprint) return hit.result;
  const result = { width, height, data: areaAverageRgba(source, { width, height }) };
  if (!byEdge) workingSourceMemo.set(source.rgba, byEdge = new Map());
  byEdge.set(maxEdge, { srcWidth: source.width, srcHeight: source.height, fingerprint, result });
  return result;
}

/** An optional browser reader supplies only evidence for the live digest and requested framing. */
export type PreparedClassicalReader = (
  pixelDigest: string, anchorClipped: boolean,
) => Promise<ReturnType<typeof deriveClassicalSubject> | undefined>;

/**
 * A busy reading on a studio photo: the outer border is studio-plain, the backdrop is not varied and the contrast
 * candidate is not cut by the frame. This is the negation of the room evidence `roomLikeBackdrop` reads in
 * methodLocalSam.ts, so a room is never quiet. Only the object-model bar reads it; the busy flag itself is unchanged.
 */
export function quietBusyScene(scene: BusySubjectSceneEvidence | null): boolean {
  return !!scene && scene.studioBorder && !scene.variedBackdrop && (scene.contrastFrameContact ?? 0) <= METHOD_CLIPPED_CONTACT;
}

/** A trimmed cut-out leaves at least this many of the four frame corners genuinely transparent. */
export const TRIMMED_CUTOUT_MIN_CLEAR_CORNERS = 2;

/** How many of the source's four corner pixels are genuinely transparent. */
function sourceClearCorners(source: { width: number; height: number; rgba: Uint8Array }): number {
  const { width: w, height: h, rgba } = source;
  return [0, w - 1, (h - 1) * w, h * w - 1].filter(i => rgba[i * 4 + 3]! <= SOURCE_CUTOUT_TRANSPARENT_ALPHA).length;
}

/** The alpha bytes of the first `pixels` RGBA pixels (a plain loop: `Uint8Array.from` with a map callback is ~20x slower). */
function alphaChannel(rgba: Uint8Array, pixels: number): Uint8Array {
  const out = new Uint8Array(pixels);
  for (let i = 0, p = 3; i < pixels; i++, p += 4) out[i] = rgba[p]!;
  return out;
}

/** Working pixels around a detached piece that hold its feather, its local backdrop and any piece it belongs with. */
const NOISE_REACH = 4;
/** A piece, with the pieces round it, under this share of the product's area in visible ink cannot be a part of it. */
const NOISE_INK_SHARE = 0.00003;
const NOISE_MAX_PIECES = 256;
/** JPEG codes 8x8 px blocks one by one, so an edge rings only inside its own block, at under a fifth of full contrast. */
const JPEG_BLOCK = 8, RINGING_CONTRAST = 48;
/** Outside those blocks ringing is fainter, and lies within a block's width of ink standing out this many times more than it. */
const RINGING_FAINT = 24, RINGING_SOURCE = 5;
/** A product part has at least one 3x3 block that differs from the backdrop; compression noise and hairlines do not. */
const PART_CORE = 1;

/**
 * Clears compression noise from a plain-backdrop outline. The flood keeps any pixel about 12 levels off the backdrop, so
 * JPEG ringing round print, an erased logo or the product itself stays as detached opaque specks, and one of them at the
 * frame's edge sets the framing box. A lost part is worse than a speck, so a piece goes only when its colour and place
 * both say ringing: nearly the backdrop's colour, right beside ink strong enough to have caused it, and too little of it
 * to be a part. Anything else stays, and the later checks hold the photo if it matters. Pieces within `NOISE_REACH` of one
 * another are judged together, so a chain of faint links stays. Strong compression can ring harder than that, but only in
 * the blocks the erased logo's ink touched: there a faint piece is ringing at any size. Returns how many pieces went.
 */
function clearBackdropNoise(alpha: Uint8Array, { width, height, data }: ReturnType<typeof localMethodWorkingSource>,
  source: { width: number; height: number }, erased?: ValidatedLocalMethodMark | null): number {
  const onMatte = new Uint8Array(alpha.length);
  for (let i = 0; i < alpha.length; i++) if (alpha[i]! >= MARK_MATTE_CONTACT_ALPHA) onMatte[i] = 1;
  const { components, labels } = labelComponents(onMatte, width, height, 8);
  // Hundreds of pieces are a torn outline, which the later checks judge whole.
  if (components.length < 2 || components.length > NOISE_MAX_PIECES) return 0;
  const main = components.reduce((a, b) => (b.pixels > a.pixels ? b : a));
  const limit = NOISE_INK_SHARE * main.pixels;
  const inked = new Set<number>(), blocks = Math.ceil(source.width / JPEG_BLOCK);
  if (erased?.onPlainBackground) erased.ink.forEach((on, i) => {
    const x = erased.box.x + i % erased.box.width, y = erased.box.y + Math.floor(i / erased.box.width);
    if (on) inked.add(Math.floor(y / JPEG_BLOCK) * blocks + Math.floor(x / JPEG_BLOCK));
  });
  const rings = (x: number, y: number) => inked.has(Math.floor((y + 0.5) * source.height / height / JPEG_BLOCK) * blocks
    + Math.floor((x + 0.5) * source.width / width / JPEG_BLOCK));
  const window = ({ box }: MaskComponent, reach: number) => ({
    x0: Math.max(0, box.x - reach), x1: Math.min(width - 1, box.x + box.width - 1 + reach),
    y0: Math.max(0, box.y - reach), y1: Math.min(height - 1, box.y + box.height - 1 + reach),
  });
  /** Whether ink that could ring this hard, or the erased logo, lies within a JPEG block of the piece. */
  const besideInk = (part: MaskComponent, local: readonly number[], strongest: number) => {
    const { x0, x1, y0, y1 } = window(part, Math.max(1, Math.round(JPEG_BLOCK * width / source.width)));
    const kx = source.width / width, ky = source.height / height;
    if (erased && x1 * kx >= erased.box.x && x0 * kx < erased.box.x + erased.box.width
      && y1 * ky >= erased.box.y && y0 * ky < erased.box.y + erased.box.height) return true;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const p = (y * width + x) * 4;
      if (local.some((value, c) => Math.abs(data[p + c]! - value) >= RINGING_SOURCE * strongest)) return true;
    }
    return false;
  };
  const visibleInk = (part: MaskComponent): number => {
    const { x0, x1, y0, y1 } = window(part, NOISE_REACH), w = x1 - x0 + 1;
    const backdrop: [number[], number[], number[]] = [[], [], []];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * width + x;
      if (!labels[i]) for (let c = 0; c < 3; c++) backdrop[c]!.push(data[i * 4 + c]!);
    }
    if (!backdrop[0].length) return Infinity;
    const local = backdrop.map(values => values.sort((a, b) => a - b)[values.length >> 1]!);
    const contrast = new Uint8Array(w * (y1 - y0 + 1));
    for (let i = 0; i < contrast.length; i++) {
      const p = ((y0 + Math.floor(i / w)) * width + x0 + i % w) * 4;
      contrast[i] = Math.max(...local.map((value, c) => Math.abs(data[p + c]! - value)));
    }
    let ink = 0, strongest = 0, partCore = false, ringing = inked.size > 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      if (labels[y * width + x] !== part.id) continue;
      const i = (y - y0) * w + x - x0;
      // The feather reaches a pixel past the block; only the piece itself has to lie inside.
      if (contrast[i]! > RINGING_CONTRAST || alpha[y * width + x]! >= 128 && !rings(x, y)) ringing = false;
      strongest = Math.max(strongest, contrast[i]!);
      ink += alpha[y * width + x]! / 255 * Math.max(VISIBLE_INK_FLOOR, contrast[i]!) / 255;
      let core = x - PART_CORE >= x0 && x + PART_CORE <= x1 && y - PART_CORE >= y0 && y + PART_CORE <= y1;
      for (let dy = -PART_CORE; core && dy <= PART_CORE; dy++) for (let dx = -PART_CORE; dx <= PART_CORE; dx++) {
        if (contrast[i + dy * w + dx]! < VISIBLE_INK_FLOOR) core = false;
      }
      if (core) partCore = true;
    }
    return ringing ? 0 : partCore || strongest > RINGING_FAINT || !besideInk(part, local, strongest) ? Infinity : ink;
  };
  const groups = components.filter(part => part !== main).map(part => ({ parts: [part], ink: part.pixels > 0.02 * main.pixels ? Infinity : visibleInk(part) }));
  const near = (a: MaskComponent, b: MaskComponent) => {
    const w = window(a, NOISE_REACH);
    return b.box.x <= w.x1 && b.box.x + b.box.width > w.x0 && b.box.y <= w.y1 && b.box.y + b.box.height > w.y0;
  };
  for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
    if (!groups[i]!.parts.some(a => groups[j]!.parts.some(b => near(a, b)))) continue;
    const [joined] = groups.splice(j, 1);
    groups[i]!.parts.push(...joined!.parts);
    groups[i]!.ink += joined!.ink;
    j = i;
  }
  let cleared = 0;
  for (const { parts, ink } of groups) {
    if (ink > limit) continue;
    for (const part of parts) {
      cleared += 1;
      const { x0, x1, y0, y1 } = window(part, 0);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (labels[y * width + x] === part.id) alpha[y * width + x] = 0;
    }
  }
  return cleared;
}

/**
 * The classical routes on the working grid. Their refusal is kept, and so is any mask they had, for the model route to
 * be compared against. `freeStanding` reads a plain-backdrop outline by the ceiling of `judgeOnStudioBackdrop`; only a
 * caller whose object model has looked and refused may set it, since such an outline may hold the product's shadow.
 */
export function deriveClassicalSubject(source: { width: number; height: number; rgba: Uint8Array }, anchorClipped = false,
  clearedMark?: ValidatedLocalMethodMark | null, working = localMethodWorkingSource(source),
  onBusyScene?: (scene: BusySubjectSceneEvidence) => void, setAsideCornerMarks = false, freeStanding = false,
): {
  evidence: LocalSubjectEvidence; working: ReturnType<typeof localMethodWorkingSource>; workingAlpha: Uint8Array | null; hasAlpha: boolean; busy: boolean;
  /** Present (true) only when the busy reading is `quietBusyScene`: the object model may answer it off the busy-scene route. */
  quietBusy?: true;
  /** `estimateStudioSweepField(working)` when the plain route measured it (null: no sweep); absent when it was not measured. */
  sweep?: ReturnType<typeof estimateStudioSweepField>;
} {
  const { width, height, data: rgba } = working;
  let alpha: Uint8Array | null = null, method: SubjectCutoutMethod = 'plain-background', route = 'source-alpha';
  let hasAlpha = false, busy = false, quietBusy = false;
  let sweep: ReturnType<typeof estimateStudioSweepField> | undefined;
  for (let i = 3; i < source.rgba.length; i += 4) if (source.rgba[i] !== 255) { hasAlpha = true; break; }
  const result = (evidence: LocalSubjectEvidence) => ({ evidence, working, workingAlpha: alpha, hasAlpha, busy,
    ...(quietBusy ? { quietBusy: true as const } : {}), ...(sweep !== undefined ? { sweep } : {}) });
  if (hasAlpha) {
    alpha = alphaChannel(rgba, width * height);
  } else {
    const plain = chooseMarketplaceCutout(working, null);
    if (plain) {
      alpha = plain.alpha; method = plain.method; route = 'plain-background';
      // Both arms hold the default-option field of this working raster; callers reuse it instead of measuring again.
      sweep = plain.sweep ?? estimateStudioSweepField(working);
      const studio = plain.sweep && plain.seedAlpha
        ? { alpha: plain.alpha, unfeathered: plain.seedAlpha, sweep: plain.sweep }
        : studioSweepCutout(working, sweep);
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
      let reading = null as BusySubjectSceneEvidence | null;
      if (isBusySceneOrMultiObject(working, contrast, measured => { reading = measured; onBusyScene?.(measured); })) {
        busy = true;
        quietBusy = quietBusyScene(reading);
        const scene = segmentBusySceneSubject(working, null, undefined, { source: working, cutout: contrast });
        if (scene?.status === 'ambiguous') return result({ alpha: null, confidence: 0, reason: scene.reason, route: 'busy-scene', borderContact: 1 });
        if (scene?.status === 'cutout') { alpha = scene.alpha; route = 'busy-scene'; method = 'contrast'; }
      } else if (contrast) { alpha = contrast.alpha; route = 'contrast'; method = 'contrast'; }
    }
  }
  if (!alpha) return result({ alpha: null, confidence: 0, reason: 'no-subject', route, borderContact: 1 });
  const noiseCleared = route !== 'plain-background' ? 0 : clearBackdropNoise(alpha, working, source, clearedMark);
  let sanity = maskSanity(alpha, { width, height });
  if (freeStanding && route === 'plain-background' && cutoutBorderStatistics(working)) sanity = judgeOnStudioBackdrop(sanity);
  const cutout = hasAlpha && sourceHasTransparentExterior(source.rgba);
  // A real cut-out whose matte reaches all four frame edges was trimmed to its own outline by the vendor: there the
  // frame edge is the trim, not where the camera cut the product. One or two edges still read as a camera cut.
  // The trim also leaves clear frame corners where the outline turns away from the edges: at least two of the four.
  // A full-bleed photo with a clear notch or an interior hole touches every edge but keeps fewer clear corners.
  const edges = cutout && sourceClearCorners(source) >= TRIMMED_CUTOUT_MIN_CLEAR_CORNERS
    ? measureSourceEdgeContacts(alpha, { width, height }) : null;
  const trimmedCutout = !!edges && edges.top > 0 && edges.bottom > 0 && edges.left > 0 && edges.right > 0;
  // A real cut-out's own matte may fill most of a tight frame; the coverage ceiling catches flood fills on opaque photos.
  if (cutout && (trimmedCutout || sanity.coverage > MASK_COVERAGE_MAX)) {
    sanity = judgeMaskSanity(trimmedCutout ? 0 : sanity.borderContact, Math.min(sanity.coverage, MASK_COVERAGE_MAX));
  }
  const borderContact = Math.max(sanity.borderContact, measureMaxSourceEdgeContact(alpha, { width, height }));
  const clipped = !trimmedCutout && borderContact > METHOD_CLIPPED_CONTACT;
  // The source's own matte explicitly supplies the product. An opaque clipped scene still needs product evidence.
  let reason: string | null = !sanity.sane ? sanity.reason ?? 'mask-sanity-failed'
    : clipped && !(anchorClipped && hasAlpha) ? 'cropped-at-source-frame' : null;
  // A corner mark is set aside before the product count; the matte changes only for a photo the count would refuse.
  const markAside = !reason && setAsideCornerMarks ? setAsideCornerMarkPieces(alpha, width, height) : null;
  if (markAside) alpha = markAside.alpha;
  if (!reason && clipped && countSubjectMattePieces(alpha, width, height) > 1) reason = 'more-than-one-product';
  const assess = route === STUDIO_GLASS_SUBJECT_ROUTE ? assessSubjectMattePlacementV1 : assessSubjectMatteConfidenceV1;
  const unreliable = (subjectAlpha: Uint8Array) => assess({ width, height, rgba, subjectAlpha, method, hasFace: false }) === 'low';
  const restored = !reason && route === 'plain-background' ? restorePunchedLabels(width, height, alpha, rgba) : null;
  const platesGivenBack = !!restored && unreliable(alpha);
  if (restored) alpha = restored;
  if (!reason && !hasAlpha && unreliable(alpha)) reason = 'not-separated';
  // A model that knows the product may still answer; without one the photo is held as not separated.
  if (!reason && (route === 'plain-background' || route === 'contrast')
    && outlineHoldsBackdrop(alpha, working, sweep ??= estimateStudioSweepField(working))) reason = 'not-separated';
  if (!reason && !clipped && countSubjectMattePieces(alpha, width, height) > 1) reason = 'more-than-one-product';
  let full: Uint8Array | null = null;
  if (!reason) {
    full = hasAlpha ? alphaChannel(source.rgba, source.width * source.height)
      : upsampleAlpha8Bilinear(alpha, width, height, source.width, source.height);
    if (markAside && hasAlpha) clearSetAsideAtSource(full, source.width, source.height, markAside.aside, width, height);
  }
  return result({ alpha: full,
    confidence: reason ? 0 : route === 'source-alpha' ? 1 : 0.95, reason, route, borderContact,
    ...(markAside && !reason ? { cornerMarksSetAside: markAside.pieces } : {}),
    ...(noiseCleared ? { noiseCleared } : {}),
    ...(trimmedCutout && !reason ? { trimmedCutout: true as const } : {}),
    ...(platesGivenBack && !reason ? { platesGivenBack: true as const } : {}) });
}

/** A new background this near the old one (CIELAB) hides whether a patch of the old one is a plate or a gap. */
const PLATE_BACKDROP_MATCH = 5;

/**
 * Plates a few pixels high are given back to an outline on their shape alone. On the old backdrop's own colour a wrong
 * guess cannot be seen; on any other it can, so there such an outline stays as unseparated as it was without them.
 * `background` is the new background as `#rrggbb`, or null when the photo keeps its own.
 */
export function judgeGivenBackPlates(evidence: LocalSubjectEvidence, working: ReturnType<typeof localMethodWorkingSource>, background: string | null): LocalSubjectEvidence {
  if (!evidence.platesGivenBack) return evidence;
  const { platesGivenBack: _given, ...settled } = evidence;
  const old = background ? cutoutBorderStatistics(working)?.mean : null;
  if (!background || !old) return settled;
  const [r, g, b] = [1, 3, 5].map(k => parseInt(background.slice(k, k + 2), 16));
  const to = srgb8ToLab(r!, g!, b!), from = srgb8ToLab(old[0]!, old[1]!, old[2]!);
  return Math.hypot(to.l - from.l, to.a - from.a, to.b - from.b) <= PLATE_BACKDROP_MATCH ? settled
    : { ...settled, alpha: null, confidence: 0, reason: 'not-separated' };
}

/**
 * The object model may answer only an opaque, quiet photo whose classical outline is missing or unreliable. A busy
 * reading bars it unless the reading is a quiet studio one (`quietBusy`); the busy-scene route stays barred.
 */
export function localObjectModelMayAnswer(classical: Pick<ReturnType<typeof deriveClassicalSubject>, 'evidence' | 'hasAlpha' | 'busy' | 'quietBusy'>): boolean {
  const reason = classical.evidence.reason;
  if (!reason || classical.hasAlpha || (classical.busy && !classical.quietBusy) || classical.evidence.route === 'busy-scene') return false;
  return reason === 'not-separated' || reason === 'no-subject' || reason.startsWith('mask covers');
}

/** All segmentation is local. A refusal survives every fallback, including a supplied coarse matte. */
export function deriveLocalSubjectEvidence(source: { width: number; height: number; rgba: Uint8Array }, admitted?: LocalSubjectEvidence,
  anchorClipped = false, clearedMark?: ValidatedLocalMethodMark | null, setAsideCornerMarks = false,
): LocalSubjectEvidence {
  if (admitted?.reason) return { ...admitted, alpha: null };
  if (!admitted?.alpha) {
    return deriveClassicalSubject(source, anchorClipped, clearedMark, undefined, undefined, setAsideCornerMarks).evidence;
  }
  if (admitted.alpha.length !== source.width * source.height || !Number.isFinite(admitted.confidence) || admitted.confidence < 0.95) return { alpha: null, confidence: 0, reason: 'matte-confidence-unavailable', route: admitted.route, borderContact: 1 };
  // A source-alpha matte on a real cut-out is the source's own alpha: the classical cut-out judgement (coverage, trim)
  // applies, not the generic admission. Its refusal stands; admitted, the supplied matte is kept within the classical one.
  // The judgement reads the supplied matte (within the source alpha), so a corner mark set aside upstream stays aside.
  if (admitted.route === 'source-alpha' && sourceHasTransparentExterior(source.rgba)) {
    const judged = { width: source.width, height: source.height, rgba: source.rgba.slice() };
    for (let i = 0; i < admitted.alpha.length; i += 1) judged.rgba[i * 4 + 3] = Math.min(judged.rgba[i * 4 + 3]!, admitted.alpha[i]!);
    const classical = deriveClassicalSubject(judged, anchorClipped, clearedMark, undefined, undefined, setAsideCornerMarks).evidence;
    if (classical.reason || !classical.alpha) return { ...classical, alpha: null };
    const kept = admitted.alpha.slice();
    for (let i = 0; i < kept.length; i += 1) kept[i] = Math.min(kept[i]!, classical.alpha[i]!);
    return { ...classical, alpha: kept, confidence: admitted.confidence };
  }
  if (admitted.route === CAPABILITY_SUBJECT_ROUTE) {
    const working = localMethodWorkingSource(source);
    const { width, height } = working;
    const resampledExcluded = resampleSubjectExcludedMasks(admitted.excludedMasks, width, height);
    if (!resampledExcluded.ok) {
      return {
        alpha: null,
        confidence: 0,
        reason: 'capability-subject-mask:invalid-excluded-masks',
        route: CAPABILITY_SUBJECT_ROUTE,
        borderContact: 1,
      };
    }
    const consolidated = consolidateCapabilitySubjectMatte(admitted.alpha, source.width, source.height, CAPABILITY_MAX_PRODUCT_SET_PIECES);
    const workingCap = resampleAlphaArea(consolidated.mask, source.width, source.height, width, height);
    const assessed = assessCapabilitySubjectMatte(working, workingCap, {
      pieces: consolidated.pieces,
      maxPieces: CAPABILITY_MAX_PRODUCT_SET_PIECES,
      anchorClipped,
      excluded: resampledExcluded.masks,
    });
    if (assessed.reason) {
      return {
        alpha: null,
        confidence: 0,
        reason: `capability-subject-mask:${assessed.reason}`,
        route: CAPABILITY_SUBJECT_ROUTE,
        borderContact: assessed.measures.frameContact,
      };
    }
    return {
      alpha: consolidated.mask,
      confidence: admittedMatteConfidence(assessed.measures),
      reason: null,
      route: CAPABILITY_SUBJECT_ROUTE,
      borderContact: assessed.measures.frameContact,
      allowedPieces: consolidated.pieces,
    };
  }
  const { width, height } = localMethodWorkingGeometry(source);
  const alpha = upsampleAlpha8Bilinear(admitted.alpha, source.width, source.height, width, height);
  // The backdrop and the object model were asked when this outline was made: only then does it pass the ordinary ceiling.
  const sanity = admitted.route === 'plain-background' ? judgeOnStudioBackdrop(maskSanity(alpha, { width, height })) : maskSanity(alpha, { width, height });
  const borderContact = Math.max(sanity.borderContact, measureMaxSourceEdgeContact(alpha, { width, height }));
  const clipped = borderContact > METHOD_CLIPPED_CONTACT;
  const verifiedPair = admitted.route === 'sam31-text' || admitted.route === 'sam31-text+source-contour' || admitted.route === PERSON_OUTLINE_ROUTE;
  const counted = !setAsideCornerMarks || !sanity.sane || (clipped && !anchorClipped) || !(clipped || !verifiedPair) ? null
    : setAsideCornerMarkPieces(alpha, width, height);
  const reason: string | null = !sanity.sane ? sanity.reason ?? 'mask-sanity-failed'
    : clipped && !anchorClipped ? 'cropped-at-source-frame'
    : (clipped || !verifiedPair) && countSubjectMattePieces(counted?.alpha ?? alpha, width, height) > 1 ? 'more-than-one-product' : null;
  const kept = reason ? null : admitted.alpha.slice();
  if (kept && counted) clearSetAsideAtSource(kept, source.width, source.height, counted.aside, width, height);
  const things = kept && admitted.route === PERSON_OUTLINE_ROUTE ? consolidateCapabilitySubjectMatte(alpha, width, height).pieces : 1;
  return { alpha: kept, confidence: reason ? 0 : admitted.confidence, reason, route: admitted.route, borderContact, ...(things > 1 ? { things } : {}),
    ...(kept && counted ? { cornerMarksSetAside: counted.pieces } : {}),
    ...(kept && admitted.noiseCleared ? { noiseCleared: admitted.noiseCleared } : {}),
    ...(kept && admitted.platesGivenBack ? { platesGivenBack: true as const } : {}) };
}

// ── 2. Matte Admission and Consolidation ───────────────────────────────────────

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

function significantSubjectMatte(mask: Uint8Array, width: number, height: number) {
  const on = new Uint8Array(mask.length);
  for (let i = 0; i < on.length; i++) on[i] = mask[i]! >= 128 ? 1 : 0;
  const { labels, components } = labelComponents(on, width, height, 8);
  const largest = components.reduce<(typeof components)[number] | undefined>((a, b) => !a || b.pixels > a.pixels ? b : a, undefined);
  const significant = largest
    ? components.filter(c => c.pixels >= largest.pixels * SUBJECT_MATTE_ADMISSION.significantPiece)
    : [];
  return { labels, components, largest, significant };
}

/** Admission can count the same pieces without building a new mask or labelling its background. */
export function countSubjectMattePieces(mask: Uint8Array, width: number, height: number): number {
  return significantSubjectMatte(mask, width, height).significant.length;
}

/** The second largest piece of a matte as a share of the largest: 0 for one piece. It says what a hold is about; it admits nothing. */
export function secondPieceShare(mask: Uint8Array, width: number, height: number): number {
  const [first = 0, second = 0] = significantSubjectMatte(mask, width, height).significant.map(piece => piece.pixels).sort((a, b) => b - a);
  return first ? second / first : 0;
}

/**
 * When a small detached piece of a plain-backdrop matte reads as a corner logo or badge rather than a second product.
 * Measured on drawn corner badges (11% of the short edge, inset 3%) over 1000 px to 24 MP sources: 0.4-1.1% of the
 * frame, 2-7% of the product, far edge at most 15% of the short edge from both frame edges. Two products side by side
 * fail on size; a piece off the corner, touching the frame, or within the gap of the product's own pixels stays
 * counted.
 */
export const CORNER_MARK_PIECE = Object.freeze({
  maximumFrameShare: 0.03,
  maximumProductShare: 0.15,
  /** Corner zone, as a share of the short edge, measured from both frame edges of one corner. */
  cornerZone: 0.22,
  /** Least gap between the piece's pixels and the product's pixels, as a share of the short edge. */
  minimumGap: 0.02,
  maximumAspect: 4,
  /** Least share of its own box the piece fills: a compact mark, not a strap or cable curving out of view. */
  minimumBoxFill: 0.25,
  /**
   * Least share of the frame for a mark found only after a one-pixel opening (the badges measured 0.4% and up), and
   * for a detached mark below the significant-piece share of the product (`SUBJECT_MATTE_ADMISSION.significantPiece`):
   * released corner badges measured 1.56-1.90% of the product (0.4-0.6% of the frame) on four photos, uncounted and
   * left in the matte as ink islands until they were set aside too.
   */
  minimumBridgedFrameShare: 0.002,
});

/**
 * Whether a Method run sets corner marks aside before the product count. A Look that keeps logos counts every piece,
 * so a badge there is still held as a second product. The catalogue's keep-logo retry of a remove Look
 * (`releaseRetryOfRemoveLook`) is a remove Look and sets them aside.
 */
export function setsAsideCornerMarks(logosPolicy: 'keep' | 'remove' | 'replace' | undefined, releaseRetryOfRemoveLook = false): boolean {
  return logosPolicy === 'remove' || logosPolicy === 'replace' || releaseRetryOfRemoveLook;
}

/**
 * Removes the significant matte pieces that are corner marks, so the product count sees only products and the mark is
 * left to the background fill. Returns null unless something was set aside and exactly one product piece remains, so
 * a photo the count already accepts, or one with two products, keeps its matte unchanged.
 */
export function setAsideCornerMarkPieces(mask: Uint8Array, width: number, height: number): { alpha: Uint8Array; aside: Uint8Array; pieces: number } | null {
  const { labels, components, largest, significant } = significantSubjectMatte(mask, width, height);
  if (!largest) return null;
  if (significant.length < 2) {
    const bridged = setAsideBridgedCornerMark(mask, width, height, labels, largest);
    if (bridged) return bridged;
    // A detached badge too small to count as a piece still widens the product's bounds and renders as an island.
    const minimum = CORNER_MARK_PIECE.minimumBridgedFrameShare * width * height;
    const small = components.filter(c => c !== largest && c.pixels >= minimum && isCornerMarkPiece(c, labels, largest, width, height));
    return small.length ? setAsideDetachedCornerMarks(mask, width, height, labels, components, largest, small) : null;
  }
  const marks = significant.filter(c => c !== largest && isCornerMarkPiece(c, labels, largest, width, height));
  if (!marks.length || significant.length - marks.length !== 1) return null;
  return setAsideDetachedCornerMarks(mask, width, height, labels, components, largest, marks);
}

function setAsideDetachedCornerMarks(mask: Uint8Array, width: number, height: number, labels: Int32Array,
  components: readonly MaskComponent[], largest: MaskComponent, marks: readonly MaskComponent[]) {
  const ids = new Set(marks.map(c => c.id));
  // Specks too small to count (a JPEG fringe, a stroke split off the badge) go with the mark they sit beside.
  const reach = 2 * cornerMarkGap(width, height);
  for (const c of components) {
    if (c.id === largest.id || ids.has(c.id)) continue;
    const b = c.box;
    if (marks.some(m => b.x >= m.box.x - reach && b.y >= m.box.y - reach
      && b.x + b.width <= m.box.x + m.box.width + reach && b.y + b.height <= m.box.y + m.box.height + reach)) ids.add(c.id);
  }
  const aside = new Uint8Array(mask.length);
  for (let i = 0; i < aside.length; i++) if (ids.has(labels[i]!)) aside[i] = 1;
  return clearCornerMarkAside(mask, aside, width, height, marks.length);
}

function cornerMarkGap(width: number, height: number) {
  return Math.max(1, Math.round(CORNER_MARK_PIECE.minimumGap * Math.min(width, height)));
}

/** Size, shape, corner and distance evidence for one detached piece; `labels` and `product` give the product's pixels. */
function isCornerMarkPiece(c: MaskComponent, labels: Int32Array, product: MaskComponent, width: number, height: number): boolean {
  const limits = CORNER_MARK_PIECE, zone = limits.cornerZone * Math.min(width, height), b = c.box;
  if (c.touchesFrame) return false;
  if (c.pixels > limits.maximumFrameShare * width * height || c.pixels > limits.maximumProductShare * product.pixels) return false;
  if (Math.max(b.width, b.height) > limits.maximumAspect * Math.min(b.width, b.height) || c.pixels < limits.minimumBoxFill * b.width * b.height) return false;
  const nearX = b.x + b.width <= zone || b.x >= width - zone, nearY = b.y + b.height <= zone || b.y >= height - zone;
  if (!nearX || !nearY) return false;
  // Pixel distance, not box distance: a wide product's box may reach into the corner the mark sits in.
  const piece = new Uint8Array(labels.length);
  for (let y = b.y; y < b.y + b.height; y++) for (let x = b.x; x < b.x + b.width; x++) if (labels[y * width + x] === c.id) piece[y * width + x] = 1;
  const reach = dilate(piece, width, height, cornerMarkGap(width, height));
  for (let i = 0; i < reach.length; i++) if (reach[i] && labels[i] === product.id) return false;
  return true;
}

/**
 * A corner mark the cutout joined to the product by a one-pixel trail (a backdrop row the plain-background cutout
 * kept). Only a one-pixel opening is tried, so a mark that truly touches the product, or a strap, never qualifies;
 * the mark must have been part of the product piece, so a matte whose mark is already apart stays as it was.
 */
function setAsideBridgedCornerMark(mask: Uint8Array, width: number, height: number, labels: Int32Array, product: MaskComponent) {
  const on = Uint8Array.from(mask, v => (v >= 128 ? 1 : 0));
  const opened = dilate(erode(on, width, height, 1), width, height, 1);
  const split = labelComponents(opened, width, height, 8);
  const body = split.components.reduce<MaskComponent | undefined>((a, b) => !a || b.pixels > a.pixels ? b : a, undefined);
  if (!body) return null;
  const minimum = CORNER_MARK_PIECE.minimumBridgedFrameShare * width * height;
  const marks = split.components.filter(c => c !== body && c.pixels >= minimum
    && labels[(c.box.y + (c.box.height >> 1)) * width + c.box.x + (c.box.width >> 1)] === product.id
    && isCornerMarkPiece(c, split.labels, body, width, height));
  if (!marks.length) return null;
  const ids = new Set(marks.map(c => c.id));
  const aside = new Uint8Array(mask.length);
  for (let i = 0; i < aside.length; i++) if (ids.has(split.labels[i]!)) aside[i] = 1;
  // The trail is what the opening removed and still reaches the mark; the product's own rim is not connected to it.
  const trail = new Uint8Array(mask.length);
  for (let i = 0; i < trail.length; i++) if (on[i] && !opened[i]) trail[i] = 1;
  const pieces = labelComponents(trail, width, height, 8);
  const near = dilate(aside, width, height, 1);
  const trailIds = new Set<number>();
  for (let i = 0; i < trail.length; i++) if (trail[i] && near[i]) trailIds.add(pieces.labels[i]!);
  for (let i = 0; i < trail.length; i++) if (trailIds.has(pieces.labels[i]!)) aside[i] = 1;
  const cleared = clearCornerMarkAside(mask, aside, width, height, marks.length);
  return countSubjectMattePieces(cleared.alpha, width, height) === 1 ? cleared : null;
}

function clearCornerMarkAside(mask: Uint8Array, aside: Uint8Array, width: number, height: number, pieces: number) {
  const alpha = mask.slice();
  // One working pixel of margin takes the soft rim below the 128 threshold too; the gap keeps it off the product.
  const grown = dilate(aside, width, height, 1);
  for (let i = 0; i < alpha.length; i++) if (grown[i]) alpha[i] = 0;
  return { alpha, aside: grown, pieces };
}

/** Clears, on a full-size alpha, the source pixels whose working-grid cell was set aside as a corner mark. */
function clearSetAsideAtSource(alpha: Uint8Array, sourceWidth: number, sourceHeight: number, aside: Uint8Array, width: number, height: number) {
  for (let y = 0; y < sourceHeight; y++) {
    const wy = Math.min(height - 1, Math.floor(y * height / sourceHeight));
    for (let x = 0; x < sourceWidth; x++) {
      if (aside[wy * width + Math.min(width - 1, Math.floor(x * width / sourceWidth))]) alpha[y * sourceWidth + x] = 0;
    }
  }
}

/**
 * Keeps the largest piece of a binary matte, or both significant pieces of a verified pair, and fills pinholes.
 * Returns how many pieces were large enough to count, so a split subject is still refused.
 *
 * On-device limit: two touching or overlapping items share one connected silhouette and read as one product here;
 * the review step is the check for touching multi-item shots, and an engine-written capability is the planned route.
 */
export function consolidateSubjectMatte(mask: Uint8Array, width: number, height: number, pair = false): { mask: Uint8Array; pieces: number } {
  const { labels, largest, significant } = significantSubjectMatte(mask, width, height);
  if (!largest) return { mask: new Uint8Array(mask.length), pieces: 0 };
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

export function sourceGradient(working: { width: number; height: number; data: Uint8Array }): Float32Array {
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

/**
 * Consolidates a capability-authored binary `subject-mask` representing a 1..16 piece studio product set,
 * dropping tiny single-pixel dust while preserving every significant piece and filling internal pinholes.
 */
export function consolidateCapabilitySubjectMatte(
  mask: Uint8Array,
  width: number,
  height: number,
  maxPieces = CAPABILITY_MAX_PRODUCT_SET_PIECES,
): { readonly mask: Uint8Array; readonly pieces: number } {
  const on = Uint8Array.from(mask, v => (v >= 128 ? 1 : 0));
  const { labels, components } = labelComponents(on, width, height, 8);
  if (!components.length) return { mask: new Uint8Array(mask.length), pieces: 0 };
  const largest = components.reduce((a, b) => (b.pixels > a.pixels ? b : a));
  const minPiecePixels = Math.max(16, Math.floor(largest.pixels * 0.005));
  const significant = components.filter(c => c.pixels >= minPiecePixels);
  const pieces = significant.length;
  if (pieces < 1 || pieces > maxPieces) {
    return { mask: new Uint8Array(mask.length), pieces };
  }
  const keep = new Set(significant.map(c => c.id));
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < out.length; i++) if (keep.has(labels[i]!)) out[i] = 255;
  const holes = labelComponents(Uint8Array.from(out, v => (v ? 0 : 1)), width, height, 4);
  const pinhole = Math.max(4, largest.pixels * 0.002);
  const small = new Set(holes.components.filter(c => !c.touchesFrame && c.pixels <= pinhole).map(c => c.id));
  if (small.size) for (let i = 0; i < out.length; i++) if (!out[i] && small.has(holes.labels[i]!)) out[i] = 255;
  return { mask: out, pieces };
}

/**
 * Independent host admission gate for a `post-subject` `subject-mask` capability.
 * Enforces piece bounds (`1..16`), coverage (`0.005..0.80`), photographic edge agreement (`>= 0.85`),
 * no frame contact (`<= 0.02` unless anchored), and no person/animal overlap (`<= 0.30`).
 */
export function assessCapabilitySubjectMatte(
  working: { readonly width: number; readonly height: number; readonly data: Uint8Array },
  alpha: Uint8Array,
  options: {
    readonly pieces?: number;
    readonly maxPieces?: number;
    readonly anchorClipped?: boolean;
    readonly excluded?: readonly Uint8Array[];
  } = {},
): { readonly measures: SubjectMatteMeasures; readonly reason: string | null } {
  const { width, height } = working;
  const n = width * height;
  const maxPieces = Math.max(1, Math.min(CAPABILITY_MAX_PRODUCT_SET_PIECES, options.maxPieces ?? CAPABILITY_MAX_PRODUCT_SET_PIECES));
  const on = Uint8Array.from(alpha, v => (v >= 128 ? 1 : 0));
  let area = 0;
  for (let i = 0; i < n; i++) area += on[i]!;
  const pieces = options.pieces ?? consolidateCapabilitySubjectMatte(alpha, width, height, maxPieces).pieces;
  const coverage = n > 0 ? area / n : 0;
  const frameContact = measureMaxSourceEdgeContact(alpha, { width, height });
  const agreement = area > 0 ? edgeAgreement(working, on) : 0;
  const excludedOverlap = Math.max(0, ...(options.excluded ?? []).map(mask => subjectMaskOverlap(alpha, mask).inside));
  const clippedSides = options.anchorClipped && options.excluded !== undefined
    ? Object.values(measureSourceEdgeContacts(alpha, working)).filter(contact => contact > METHOD_CLIPPED_CONTACT).length
    : 0;
  const canAnchor = clippedSides >= 1 && clippedSides <= 2 && excludedOverlap === 0;
  const limits = SUBJECT_MATTE_ADMISSION;
  const reason = pieces < 1 ? 'no-subject'
    : pieces > maxPieces ? 'split-subject'
    : coverage < CAPABILITY_SUBJECT_MIN_COVERAGE || coverage > limits.maximumCoverage ? 'implausible-subject-size'
    : frameContact > CAPABILITY_SUBJECT_MAX_FRAME_CONTACT && !canAnchor ? 'cropped-at-source-frame'
    : excludedOverlap > limits.maximumExcludedOverlap ? 'person-or-animal'
    : agreement < limits.minimumEdgeAgreement ? 'edge-disagreement' : null;
  return {
    measures: {
      pieces,
      coverage,
      frameContact,
      edgeAgreement: agreement,
      classicalOverlap: null,
      classicalCoverage: null,
      excludedOverlap,
    },
    reason,
  };
}

/** A deterministic admission score above the runner's floor, rising with how well the contour sits on photographic edges. */
export function admittedMatteConfidence(measures: SubjectMatteMeasures): number {
  const floor = SUBJECT_MATTE_ADMISSION.minimumEdgeAgreement;
  return 0.95 + 0.04 * Math.max(0, Math.min(1, (measures.edgeAgreement - floor) / (1 - floor)));
}

/**
 * An outline handed in for one photo, by a person in Review or by an agent on the command line: it is an answer, so it
 * is judged here and never quietly replaced by another route's. A person may show a set of things.
 */
export function admitSuppliedOutline(source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array }, supplied: Uint8Array,
  maximumPieces = 1): { readonly measures: SubjectMatteMeasures; readonly reason: string | null; readonly confidence: number } {
  const working = localMethodWorkingSource(source);
  const small = resampleAlphaArea(supplied, source.width, source.height, working.width, working.height);
  const { pieces } = consolidateSubjectMatte(small, working.width, working.height);
  const { measures, reason } = assessSubjectMatte(working, small, { pieces: pieces > 0 && pieces <= maximumPieces ? 1 : pieces });
  return { measures: { ...measures, pieces }, reason, confidence: admittedMatteConfidence(measures) };
}
export { estimateStudioSweepField };

// ── 3. Brand Mark and Overlay-Text Validation ──────────────────────────────────

export interface LocalMethodMarkFindingInput {
  readonly template: string;
  readonly corner: GeneralImageMethodLogoCorner;
  readonly templateBox: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly templatePatchRgba: Uint8Array;
  readonly templatePatchInk: Uint8Array;
  readonly box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  /** `box.width * box.height` bytes, positive on the mark's ink and zero elsewhere. */
  readonly ink: Uint8Array;
  readonly onPlainBackground: boolean;
  readonly touchesProduct?: boolean;
  readonly hasUnexplainedInk?: boolean;
  readonly confidence: number;
}
export type LocalMethodMarkNotCheckedReason = 'too-few-photos';

export interface LocalMethodMarkBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface LocalMethodMarkEvidence {
  readonly width: number;
  readonly height: number;
  readonly pixelDigest: string;
  readonly mark?: LocalMethodMarkFindingInput | null;
  readonly overlayText?: {
    readonly confidence: 'high' | 'low';
    readonly kinds?: readonly OverlayTextKind[];
    readonly boxes?: readonly LocalMethodMarkBox[];
  } | null;
  readonly notCheckedReason?: LocalMethodMarkNotCheckedReason;
  /** Whether the run's brand-mark learner learned at least one shared template for this set. */
  readonly setLearnedLogos?: boolean;
}
export interface ValidatedLocalMethodMark {
  readonly template: string;
  readonly corner: GeneralImageMethodLogoCorner;
  readonly box: LocalMethodMarkBox;
  readonly ink: Uint8Array;
  readonly onPlainBackground: boolean;
  readonly hasUnexplainedInk: boolean;
  readonly fillRgb: readonly [number, number, number];
  /** Working copy of `source.rgba` with plain-background mark ink replaced by `fillRgb`, or null when not plain. */
  readonly cleanedRgba: Uint8Array | null;
}
export type ValidatedLocalMethodMarkEvidence =
  | { readonly ok: false; readonly reason: 'stale-mark-evidence' | 'invalid-mark-evidence' }
  | {
      readonly ok: true;
      readonly overlayText: 'high' | 'low' | null;
      readonly overlayTextPlacement?: 'over' | 'beside';
      readonly mark: ValidatedLocalMethodMark | null;
      readonly replacementMarkDiffers?: boolean;
      readonly markNotCheckedReason?: LocalMethodMarkNotCheckedReason;
      readonly setLearnedLogos?: boolean;
    };

const MARK_CORNERS: readonly GeneralImageMethodLogoCorner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
const OVERLAY_TEXT_KINDS: readonly OverlayTextKind[] = [
  'diagonal-stamp',
  'cross-boundary-text',
  'in-bounds-coloured-text',
  'outlined-caption',
  'margin-text',
  'repeated-overlay',
];

function mergeOverlayConfidence(a: 'high' | 'low' | null, b: 'high' | 'low' | null): 'high' | 'low' | null {
  if (a === 'high' || b === 'high') return 'high';
  if (a === 'low' || b === 'low') return 'low';
  return null;
}

function allOverlayBoxesInsideMark(
  boxes: readonly LocalMethodMarkBox[],
  markBox: LocalMethodMarkBox,
  sourceWidth: number,
  sourceHeight: number,
): boolean {
  if (boxes.length === 0) return false;
  // Allow only the native-pixel rounding slack from `detectOverlayText`'s 500-px working grid.
  const pad = Math.max(2, Math.ceil(Math.max(sourceWidth, sourceHeight) / 500) + 1);
  const mx0 = markBox.x - pad;
  const my0 = markBox.y - pad;
  const mx1 = markBox.x + markBox.width + pad;
  const my1 = markBox.y + markBox.height + pad;
  return boxes.every(b => b.x >= mx0 && b.y >= my0 && b.x + b.width <= mx1 && b.y + b.height <= my1);
}

function mergeOverlayFindings(a: OverlayTextFinding | null, b: OverlayTextFinding | null): OverlayTextFinding | null {
  if (!a) return b;
  if (!b) return a;
  return {
    confidence: a.confidence === 'high' || b.confidence === 'high' ? 'high' : 'low',
    kinds: [...new Set([...a.kinds, ...b.kinds])],
    boxes: [...a.boxes, ...b.boxes],
  };
}

function resolveOverlayResult(
  suppliedConfidence: 'high' | 'low' | null,
  suppliedKinds: readonly OverlayTextKind[] | null,
  suppliedBoxes: readonly LocalMethodMarkBox[] | null,
  detected: OverlayTextFinding | null,
  excusedBox: LocalMethodMarkBox | null,
  sourceSize: { readonly width: number; readonly height: number },
): { readonly overlayText: 'high' | 'low' | null; readonly overlayTextPlacement?: 'over' | 'beside' } {
  // Recognising a corner logo may discount supplied overlay evidence ONLY when every supplied box lies
  // inside that logo's box and no set-level repeated-overlay or untyped claim is present. Text anywhere
  // else on the photo stays fail-closed.
  let effConf = suppliedConfidence;
  let effKinds = suppliedKinds;
  if (
    excusedBox !== null
    && suppliedKinds !== null
    && !suppliedKinds.includes('repeated-overlay')
    && suppliedBoxes !== null
    && allOverlayBoxesInsideMark(suppliedBoxes, excusedBox, sourceSize.width, sourceSize.height)
  ) {
    effConf = null;
    effKinds = [];
  }
  const overlayText = mergeOverlayConfidence(effConf, detected?.confidence ?? null);
  if (overlayText !== 'high') return { overlayText };
  if (effConf === 'high' && effKinds === null) {
    return { overlayText, overlayTextPlacement: 'over' };
  }
  const allKinds = [...(effKinds ?? []), ...(detected?.kinds ?? [])];
  const overlayTextPlacement = allKinds.length > 0 && allKinds.every(k => k === 'margin-text') ? 'beside' : 'over';
  return { overlayText, overlayTextPlacement };
}

function cleanVerifiedMarkPixels(
  source: { readonly width: number; readonly rgba: Uint8Array },
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  ink: Uint8Array,
  fillRgb: readonly [number, number, number],
): Uint8Array {
  const cleanedRgba = source.rgba.slice();
  for (let ly = 0; ly < box.height; ly++) {
    for (let lx = 0; lx < box.width; lx++) {
      if (!ink[ly * box.width + lx]) continue;
      const p = ((box.y + ly) * source.width + (box.x + lx)) * 4;
      cleanedRgba[p] = fillRgb[0];
      cleanedRgba[p + 1] = fillRgb[1];
      cleanedRgba[p + 2] = fillRgb[2];
      cleanedRgba[p + 3] = 255;
    }
  }
  return cleanedRgba;
}

/** Validates, digests, and decodes a look's embedded replacement-logo PNG once for matching and rendering. */
export async function decodeReplacementMarkSpec(
  spec: GeneralImageMethodReplacementMark,
): Promise<ReplacementMarkMatchInput | null> {
  const plainPng = inspectPlainPngBase64(spec.pngBase64, {
    maxBytes: GENERAL_IMAGE_METHOD_MARK_LIMITS.maxPngBytes,
    maxDimension: GENERAL_IMAGE_METHOD_MARK_LIMITS.maxDimension,
  });
  if (!plainPng || plainPng.width !== spec.width || plainPng.height !== spec.height) return null;
  if (await sha256Bytes(plainPng.bytes) !== spec.sha256 || !canDecodePngWithoutColorConversion(plainPng.bytes)) return null;
  let decoded: Awaited<ReturnType<typeof decodePngPixels>>;
  try {
    decoded = await decodePngPixels(plainPng.bytes);
  } catch {
    return null;
  }
  if (decoded.width !== spec.width || decoded.height !== spec.height) return null;
  const { insetX, insetY } = resolveReplacementMarkInsets(spec);
  return {
    width: decoded.width,
    height: decoded.height,
    rgba: decoded.data,
    corner: spec.corner,
    size: spec.size,
    insetX,
    insetY,
  };
}

/**
 * Validates untrusted set-level mark evidence and always runs overlay-text detection against the exact `source.rgba`
 * bytes the runner is about to process. Before allowing any pixel to be masked as backdrop, the runner re-verifies
 * template correlation (`>= 0.82`) and clears only pixels explained by the template plus a 2-px antialias fringe.
 * Under `logos: replace`, when no learned mark matched, also checks whether the target corner already carries the
 * look's own replacement logo so re-running an updated photo is safe and idempotent.
 */
export function validateLocalMethodMarkEvidence(
  source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array },
  pixelDigest: string,
  raw: LocalMethodMarkEvidence | undefined,
  replacementMark?: ReplacementMarkMatchInput | null,
  measuredReplacement = false,
): ValidatedLocalMethodMarkEvidence {
  const matchExistingReplacement = (
    suppliedOverlay: 'high' | 'low' | null,
    suppliedKinds: readonly OverlayTextKind[] | null,
    suppliedBoxes: readonly LocalMethodMarkBox[] | null,
    markNotCheckedReason?: LocalMethodMarkNotCheckedReason,
    setLearnedLogos?: boolean,
  ): ValidatedLocalMethodMarkEvidence => {
    const learnedField = setLearnedLogos !== undefined ? { setLearnedLogos } : {};
    if (replacementMark) {
      const matched = matchReplacementMarkOnSource(source, replacementMark);
      if (matched?.status === 'differs') {
        const unmasked = detectOverlayText(source, null);
        const outsideDetected = unmasked && !allOverlayBoxesInsideMark(unmasked.boxes, matched.box, source.width, source.height)
          ? unmasked
          : null;
        return {
          ok: true,
          ...resolveOverlayResult(suppliedOverlay, suppliedKinds, suppliedBoxes, outsideDetected, matched.box, source),
          mark: null,
          replacementMarkDiffers: true,
          ...(markNotCheckedReason ? { markNotCheckedReason } : {}),
          ...learnedField,
        };
      }
      if (matched?.status === 'matched') {
        if (matched.onPlainBackground && !matched.hasUnexplainedInk) {
          const fillRgb = matched.backgroundRgb;
          const cleanedRgba = cleanVerifiedMarkPixels(source, matched.box, matched.ink, fillRgb);
          const unmasked = detectOverlayText(source, null);
          const masked = detectOverlayText(source, { box: matched.box, ink: matched.ink });
          // Even in standalone mode (no supplied evidence), unmasked text extending outside the matched logo box
          // is never excused by masking the corner logo.
          const outsideUnmasked = unmasked && !allOverlayBoxesInsideMark(unmasked.boxes, matched.box, source.width, source.height)
            ? unmasked
            : null;
          const detected = mergeOverlayFindings(masked, outsideUnmasked);
          return {
            ok: true,
            ...resolveOverlayResult(suppliedOverlay, suppliedKinds, suppliedBoxes, detected, matched.box, source),
            mark: {
              template: 'replacement-logo',
              corner: replacementMark.corner,
              box: matched.box,
              ink: matched.ink,
              onPlainBackground: true,
              hasUnexplainedInk: false,
              fillRgb,
              cleanedRgba,
            },
            ...(markNotCheckedReason ? { markNotCheckedReason } : {}),
            ...learnedField,
          };
        }
        const detected = detectOverlayText(source, null);
        return {
          ok: true,
          ...resolveOverlayResult(suppliedOverlay, suppliedKinds, suppliedBoxes, detected, null, source),
          mark: {
            template: 'replacement-logo',
            corner: replacementMark.corner,
            box: matched.box,
            ink: matched.ink,
            onPlainBackground: false,
            hasUnexplainedInk: matched.hasUnexplainedInk,
            fillRgb: matched.backgroundRgb,
            cleanedRgba: null,
          },
          ...(markNotCheckedReason ? { markNotCheckedReason } : {}),
          ...learnedField,
        };
      }
    }
    const detected = detectOverlayText(source, null);
    return {
      ok: true,
      ...resolveOverlayResult(suppliedOverlay, suppliedKinds, suppliedBoxes, detected, null, source),
      mark: null,
      ...(markNotCheckedReason ? { markNotCheckedReason } : {}),
      ...learnedField,
    };
  };

  if (raw === undefined) {
    return matchExistingReplacement(null, null, null);
  }
  if (!raw || typeof raw !== 'object' || raw.pixelDigest !== pixelDigest || raw.width !== source.width || raw.height !== source.height) {
    return { ok: false, reason: 'stale-mark-evidence' };
  }
  let suppliedOverlay: 'high' | 'low' | null = null;
  let suppliedKinds: readonly OverlayTextKind[] | null = null;
  let suppliedBoxes: readonly LocalMethodMarkBox[] | null = null;
  if (raw.overlayText !== undefined && raw.overlayText !== null) {
    if (typeof raw.overlayText !== 'object' || (raw.overlayText.confidence !== 'high' && raw.overlayText.confidence !== 'low')) {
      return { ok: false, reason: 'invalid-mark-evidence' };
    }
    if (raw.overlayText.kinds !== undefined) {
      if (!Array.isArray(raw.overlayText.kinds) || raw.overlayText.kinds.some(k => !OVERLAY_TEXT_KINDS.includes(k))) {
        return { ok: false, reason: 'invalid-mark-evidence' };
      }
      suppliedKinds = raw.overlayText.kinds;
    }
    if (raw.overlayText.boxes !== undefined) {
      if (!Array.isArray(raw.overlayText.boxes)) return { ok: false, reason: 'invalid-mark-evidence' };
      const parsedBoxes: LocalMethodMarkBox[] = [];
      for (const b of raw.overlayText.boxes) {
        if (!b || typeof b !== 'object'
          || !Number.isSafeInteger(b.x) || !Number.isSafeInteger(b.y)
          || !Number.isSafeInteger(b.width) || !Number.isSafeInteger(b.height)
          || b.x < 0 || b.y < 0 || b.width < 1 || b.height < 1
          || b.x + b.width > source.width || b.y + b.height > source.height) {
          return { ok: false, reason: 'invalid-mark-evidence' };
        }
        parsedBoxes.push({ x: b.x, y: b.y, width: b.width, height: b.height });
      }
      suppliedBoxes = parsedBoxes;
    }
    suppliedOverlay = raw.overlayText.confidence;
  }
  let markNotCheckedReason: LocalMethodMarkNotCheckedReason | undefined;
  if (raw.notCheckedReason !== undefined) {
    if (raw.notCheckedReason !== 'too-few-photos') return { ok: false, reason: 'invalid-mark-evidence' };
    markNotCheckedReason = raw.notCheckedReason;
  }
  let setLearnedLogos: boolean | undefined;
  if (raw.setLearnedLogos !== undefined) {
    if (typeof raw.setLearnedLogos !== 'boolean') return { ok: false, reason: 'invalid-mark-evidence' };
    setLearnedLogos = raw.setLearnedLogos;
  }
  if (markNotCheckedReason !== undefined && setLearnedLogos === true) {
    return { ok: false, reason: 'invalid-mark-evidence' };
  }
  if (raw.mark === undefined || raw.mark === null) {
    return matchExistingReplacement(suppliedOverlay, suppliedKinds, suppliedBoxes, markNotCheckedReason, setLearnedLogos);
  }
  if (markNotCheckedReason !== undefined || setLearnedLogos === false) return { ok: false, reason: 'invalid-mark-evidence' };
  const m = raw.mark;
  if (typeof m !== 'object' || typeof m.template !== 'string' || m.template.length < 1 || m.template.length > 80
    || !MARK_CORNERS.includes(m.corner) || typeof m.onPlainBackground !== 'boolean'
    || (m.touchesProduct !== undefined && typeof m.touchesProduct !== 'boolean')
    || (m.hasUnexplainedInk !== undefined && typeof m.hasUnexplainedInk !== 'boolean')
    || typeof m.confidence !== 'number' || !Number.isFinite(m.confidence) || m.confidence < 0.5 || m.confidence > 1
    || !m.box || typeof m.box !== 'object' || !m.templateBox || typeof m.templateBox !== 'object') {
    return { ok: false, reason: 'invalid-mark-evidence' };
  }
  const { x, y, width: bw, height: bh } = m.box;
  const { width, height } = source;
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

  const verified = verifyBrandMarkTemplateOnSource(source, {
    corner: m.corner,
    templateBox: m.templateBox,
    templatePatchRgba: m.templatePatchRgba,
    templatePatchInk: m.templatePatchInk,
  });
  if (!verified.matched) return { ok: false, reason: 'invalid-mark-evidence' };

  const maskWithinVerified = (target: { readonly box: LocalMethodMarkBox; readonly ink: Uint8Array }): boolean => {
    const vb = target.box;
    for (let ly = 0; ly < bh; ly++) {
      const sy = y + ly;
      for (let lx = 0; lx < bw; lx++) {
        if (!m.ink[ly * bw + lx]) continue;
        const sx = x + lx;
        const inVerified = sx >= vb.x && sx < vb.x + vb.width && sy >= vb.y && sy < vb.y + vb.height
          && target.ink[(sy - vb.y) * vb.width + (sx - vb.x)]! > 0;
        if (!inVerified) return false;
      }
    }
    return true;
  };

  const hasUnexplainedInk = m.hasUnexplainedInk === true || verified.hasUnexplainedInk;
  const allowClear = m.onPlainBackground && m.touchesProduct !== true && verified.onPlainBackground && !hasUnexplainedInk;
  if (!allowClear) {
    const detected = detectOverlayText(source, null);
    return {
      ok: true,
      ...resolveOverlayResult(suppliedOverlay, suppliedKinds, suppliedBoxes, detected, null, source),
      mark: {
        template: m.template,
        corner: m.corner,
        box: verified.box,
        ink: verified.ink,
        onPlainBackground: false,
        hasUnexplainedInk,
        fillRgb: verified.backgroundRgb,
        cleanedRgba: null,
      },
      setLearnedLogos: true,
    };
  }

  // Reject tampered masks that try to clear pixels outside the template's verified stroke and 2-px fringe.
  if (!maskWithinVerified(verified)) {
    return { ok: false, reason: 'invalid-mark-evidence' };
  }

  const vBox = verified.box;
  const ink = measuredReplacement ? admitBrandMarkInk(vBox, verified.ink) : verified.ink;
  const fillRgb = verified.backgroundRgb;
  const cleanedRgba = cleanVerifiedMarkPixels(source, vBox, ink, fillRgb);
  const detected = detectOverlayText(source, { box: vBox, ink });
  return {
    ok: true,
    ...resolveOverlayResult(suppliedOverlay, suppliedKinds, suppliedBoxes, detected, null, source),
    mark: {
      template: m.template,
      corner: m.corner,
      box: vBox,
      ink,
      onPlainBackground: true,
      hasUnexplainedInk: false,
      fillRgb,
      cleanedRgba,
    },
    setLearnedLogos: true,
  };
}

export type ClearMarkFromAlphaResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'mark-overlap' };

const MARK_EXPLAINED_INK_MARGIN_PX = 3;
/** Ignore single-LSB cutout feathering noise (alpha=1) while catching every real soft bridge or edge (alpha >= 2). */
const MARK_MATTE_CONTACT_ALPHA = 2;

/**
 * Inspects and clears a verified plain-background mark from the product matte.
 *
 * When `clearDetached` is true, measures 8-way connectivity on the matte BEFORE clearing anything (treating verified
 * ink as a bridge). A connected product can extend into the box's empty padding and stay intact. Unexplained
 * detached matte or product matte on verified ink returns `mark-overlap` without changing `alpha`.
 */
export function clearMarkFromAlpha(
  alpha: Uint8Array,
  sourceWidth: number,
  mark: ValidatedLocalMethodMark | null,
  clearDetached = true,
): ClearMarkFromAlphaResult {
  if (!mark?.onPlainBackground) return { ok: true };
  const sourceHeight = Math.floor(alpha.length / sourceWidth);
  if (sourceWidth < 1 || sourceHeight < 1 || sourceWidth * sourceHeight !== alpha.length) return { ok: true };
  const { x, y, width: bw, height: bh } = mark.box;
  if (!clearDetached) {
    for (let ly = 0; ly < bh; ly++) for (let lx = 0; lx < bw; lx++) {
      if (mark.ink[ly * bw + lx]) alpha[(y + ly) * sourceWidth + (x + lx)] = 0;
    }
    return { ok: true };
  }

  const explained = new Uint8Array(bw * bh);
  for (let ly = 0; ly < bh; ly++) {
    const iRow = ly * bw;
    for (let lx = 0; lx < bw; lx++) {
      if (!mark.ink[iRow + lx]) continue;
      const ny0 = Math.max(0, ly - MARK_EXPLAINED_INK_MARGIN_PX);
      const ny1 = Math.min(bh - 1, ly + MARK_EXPLAINED_INK_MARGIN_PX);
      const nx0 = Math.max(0, lx - MARK_EXPLAINED_INK_MARGIN_PX);
      const nx1 = Math.min(bw - 1, lx + MARK_EXPLAINED_INK_MARGIN_PX);
      for (let ny = ny0; ny <= ny1; ny++) {
        const eRow = ny * bw;
        for (let nx = nx0; nx <= nx1; nx++) explained[eRow + nx] = 1;
      }
    }
  }

  const onMatte = new Uint8Array(alpha.length);
  for (let i = 0; i < alpha.length; i++) if (alpha[i]! >= MARK_MATTE_CONTACT_ALPHA) onMatte[i] = 1;
  const rawMatte = labelComponents(onMatte, sourceWidth, sourceHeight, 8);
  const mainMatteId = rawMatte.components.length
    ? rawMatte.components.reduce((a, b) => (b.pixels > a.pixels ? b : a)).id
    : 0;

  const onWithInkBridge = onMatte.slice();
  for (let ly = 0; ly < bh; ly++) {
    const row = (y + ly) * sourceWidth + x;
    const iRow = ly * bw;
    for (let lx = 0; lx < bw; lx++) {
      if (mark.ink[iRow + lx]) onWithInkBridge[row + lx] = 1;
    }
  }
  const { labels } = labelComponents(onWithInkBridge, sourceWidth, sourceHeight, 8);
  const connectedProduct = new Set<number>();
  for (let py = 0; py < sourceHeight; py++) {
    const inY = py >= y && py < y + bh;
    const row = py * sourceWidth;
    for (let px = 0; px < sourceWidth; px++) {
      if (inY && px >= x && px < x + bw) continue;
      const idx = row + px;
      if (!onMatte[idx]) continue;
      const lbl = labels[idx]!;
      if (lbl <= 0) continue;
      const distOutside = Math.max(0, x - px, px - (x + bw - 1), y - py, py - (y + bh - 1));
      if (rawMatte.labels[idx] === mainMatteId || distOutside > MARK_EXPLAINED_INK_MARGIN_PX) {
        connectedProduct.add(lbl);
      }
    }
  }

  for (let ly = 0; ly < bh; ly++) {
    const row = (y + ly) * sourceWidth + x;
    const iRow = ly * bw;
    for (let lx = 0; lx < bw; lx++) {
      const idx = row + lx;
      const connected = connectedProduct.has(labels[idx]!);
      if (onMatte[idx] && (connected ? mark.ink[iRow + lx] : !explained[iRow + lx])) {
        return { ok: false, reason: 'mark-overlap' };
      }
    }
  }

  for (let ly = 0; ly < bh; ly++) {
    const row = (y + ly) * sourceWidth + x;
    for (let lx = 0; lx < bw; lx++) {
      const idx = row + lx;
      if (alpha[idx] === 0) continue;
      if (!connectedProduct.has(labels[idx]!)) alpha[idx] = 0;
    }
  }
  return { ok: true };
}

// ── 4. Approved Detached Margin Marks ──────────────────────────────────────────

export type DecodedApprovedMarginMarks =
  | { readonly status: 'none' }
  | { readonly status: 'invalid' }
  | { readonly status: 'approved'; readonly marks: readonly BrandMarkRaster[] };

/**
 * Validates, digests, and decodes a look's human-approved detached margin-mark templates using the exact same
 * plain-PNG, credential-safety, SHA-256, and colour-conversion-free PNG decode checks used for stored logos.
 */
export async function decodeApprovedMarginMarkSpecs(
  marginText: GeneralImageMethodMarginText | undefined,
): Promise<DecodedApprovedMarginMarks> {
  if (!marginText || marginText === 'check') return { status: 'none' };
  const { leaveOut, marks } = marginText;
  if (!Array.isArray(marks) || marks.length < 1 || marks.length > GENERAL_IMAGE_METHOD_MARK_LIMITS.maxApprovedMarginMarks) {
    return { status: 'invalid' };
  }
  const canonical = [...marks]
    .sort((a, b) => a.sha256.localeCompare(b.sha256))
    .map(m => ({ sha256: m.sha256, width: m.width, height: m.height }));
  const expectedDigest = await sha256Text(canonicalStableJson(canonical, {
    maxDepth: 6,
    maxNodes: 256,
    maxStringCodeUnits: 4096,
    maxUtf8Bytes: 16384,
  }), { domain: 'general-image-approved-margin-marks-v1' });
  if (expectedDigest !== leaveOut) return { status: 'invalid' };

  const decoded: BrandMarkRaster[] = [];
  let totalBytes = 0;
  let prevSha = '';
  for (const spec of marks) {
    if (prevSha && spec.sha256 <= prevSha) return { status: 'invalid' };
    prevSha = spec.sha256;
    const plainPng = inspectCredentialSafePlainPngBase64(spec.pngBase64);
    if (!plainPng || plainPng.width !== spec.width || plainPng.height !== spec.height) return { status: 'invalid' };
    totalBytes += plainPng.byteLength;
    if (totalBytes > GENERAL_IMAGE_METHOD_MARK_LIMITS.maxApprovedMarginMarkTotalBytes) return { status: 'invalid' };
    if (await sha256Bytes(plainPng.bytes) !== spec.sha256 || !canDecodePngWithoutColorConversion(plainPng.bytes)) {
      return { status: 'invalid' };
    }
    let pixels: Awaited<ReturnType<typeof decodePngPixels>>;
    try {
      pixels = await decodePngPixels(plainPng.bytes);
    } catch {
      return { status: 'invalid' };
    }
    if (pixels.width !== spec.width || pixels.height !== spec.height) return { status: 'invalid' };
    decoded.push({ width: pixels.width, height: pixels.height, rgba: pixels.data });
  }
  return { status: 'approved', marks: decoded };
}

export interface MarginTextLeaveOutOutcome {
  readonly overlayText: 'high' | 'low' | null;
  readonly overlayTextPlacement?: 'over' | 'beside';
  readonly cleanedRgba: Uint8Array | null;
  readonly marginTextLeftOut: boolean;
}

/**
 * Leaves out ONLY detached margin marks that match a human-approved template at their place. When no approved
 * templates are supplied, or when any proposed mark on the photo is unseen/unapproved, nothing is erased and the
 * photo stays fail-closed as `'margin-text'` ("Text beside the product"). After template erasure, `detectOverlayText`
 * re-verifies the cleaned pixels so partial removal or text touching the product/shadow stays fail-closed.
 */
export function applyApprovedMarginMarks(
  source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array },
  validatedMark: Extract<ValidatedLocalMethodMarkEvidence, { readonly ok: true }>,
  approvedMarks: readonly BrandMarkRaster[],
): MarginTextLeaveOutOutcome {
  const baseCleaned = validatedMark.mark?.cleanedRgba ?? null;
  if (approvedMarks.length === 0) {
    return {
      overlayText: validatedMark.overlayText,
      overlayTextPlacement: validatedMark.overlayTextPlacement,
      cleanedRgba: baseCleaned,
      marginTextLeftOut: false,
    };
  }
  if (validatedMark.overlayText === 'low' || (validatedMark.overlayText === 'high' && validatedMark.overlayTextPlacement !== 'beside')) {
    return {
      overlayText: validatedMark.overlayText,
      overlayTextPlacement: validatedMark.overlayTextPlacement,
      cleanedRgba: baseCleaned,
      marginTextLeftOut: false,
    };
  }
  const workingRgba = baseCleaned ?? source.rgba;
  const mt = cleanApprovedDetachedMarginMarks({ width: source.width, height: source.height, rgba: workingRgba }, approvedMarks);
  if (!mt.cleaned || !mt.cleanedRgba) {
    return {
      overlayText: validatedMark.overlayText,
      overlayTextPlacement: validatedMark.overlayTextPlacement,
      cleanedRgba: baseCleaned,
      marginTextLeftOut: false,
    };
  }
  const remaining = detectOverlayText({ width: source.width, height: source.height, rgba: mt.cleanedRgba }, null);
  if (remaining) {
    const placement = remaining.confidence === 'high'
      ? (remaining.kinds.length > 0 && remaining.kinds.every(k => k === 'margin-text') ? 'beside' : 'over')
      : undefined;
    return {
      overlayText: remaining.confidence,
      overlayTextPlacement: placement,
      cleanedRgba: baseCleaned,
      marginTextLeftOut: false,
    };
  }
  return {
    overlayText: null,
    overlayTextPlacement: undefined,
    cleanedRgba: mt.cleanedRgba,
    marginTextLeftOut: true,
  };
}

export async function analyzeLocalMethodPhotoMarks(
  artifact: Pick<GeneralImageMethodRecipeArtifact, 'logos' | 'marginText'>,
  source: Parameters<typeof validateLocalMethodMarkEvidence>[0],
  pixelDigest: string,
  raw: LocalMethodMarkEvidence | undefined,
) {
  const replacement = artifact.logos?.policy === 'replace' ? await decodeReplacementMarkSpec(artifact.logos.mark) : null;
  const approved = await decodeApprovedMarginMarkSpecs(artifact.marginText);
  if (approved.status === 'invalid') return { ok: false, reason: 'invalid-margin-marks' } as const;
  const mode = artifact.logos?.policy === 'replace' ? artifact.logos.mark.placement : undefined;
  const comparable = replacement && mode === 'canvas-anchor'
    ? { ...replacement, size: replacement.size * Math.min(source.width, source.height) / source.width }
    : mode === 'surface-quad' ? null : replacement;
  const validatedMark = validateLocalMethodMarkEvidence(source, pixelDigest, raw, comparable, mode === 'surface-quad');
  if (!validatedMark.ok) return validatedMark;
  const marginTextOutcome = applyApprovedMarginMarks(source, validatedMark, approved.status === 'approved' ? approved.marks : []);
  return { ok: true, replacement, validatedMark, marginTextOutcome } as const;
}

type MarkAnalysis = typeof analyzeLocalMethodPhotoMarks;
type WorkingSource = Parameters<typeof localMethodWorkingSource>[0];

/** Owned by a single Apply task after source witness verification. Its inputs are detached from the editor. */
export class LocalMethodPhotoAnalysis {
  private markResult?: ReturnType<MarkAnalysis>;
  private markPolicy?: string;
  private markEvidence?: LocalMethodMarkEvidence;
  private workingResult?: ReturnType<typeof localMethodWorkingSource>;
  private cleanedPixels?: Uint8Array | null;

  constructor(private readonly witness: { readonly width: number; readonly height: number; readonly pixelDigest: string }) {}

  private matches(source: WorkingSource, pixelDigest: string): boolean {
    return pixelDigest === this.witness.pixelDigest && source.width === this.witness.width && source.height === this.witness.height;
  }

  marks(...args: Parameters<MarkAnalysis>): ReturnType<MarkAnalysis> {
    const [artifact, source, pixelDigest, evidence] = args;
    if (!this.matches(source, pixelDigest)) return analyzeLocalMethodPhotoMarks(...args);
    const policy = JSON.stringify([artifact.logos, artifact.marginText]);
    if (this.markPolicy === policy && this.markEvidence === evidence && this.markResult) return this.markResult;
    this.markPolicy = policy;
    this.markEvidence = evidence;
    return this.markResult = analyzeLocalMethodPhotoMarks(...args);
  }

  working(source: WorkingSource, pixelDigest: string, cleanedPixels: Uint8Array | null) {
    if (!this.matches(source, pixelDigest)) return localMethodWorkingSource(source);
    if (this.cleanedPixels === cleanedPixels && this.workingResult) return this.workingResult;
    this.cleanedPixels = cleanedPixels;
    return this.workingResult = localMethodWorkingSource(source);
  }
}

// ── 5. Capability Exclusion-Mask Guards ────────────────────────────────────────

const CAPABILITY_EXCLUSION_RING_MAX_STD = 14;
const CAPABILITY_EXCLUSION_RING_MAX_BG_DIFF = 20;
const CAPABILITY_EXCLUSION_RING_LOCAL_DIFF = 12;
const CAPABILITY_EXCLUSION_RING_MAX_LOCAL_NEIGHBORS = 3;
const CAPABILITY_EXCLUSION_RING_MAX_LOCAL_RANGE = 20;
const CAPABILITY_EXCLUSION_FG_DIFF = 14;

export type CapabilityExclusionMaskOutcome =
  | { readonly ok: true; readonly applied: false; readonly cleanedRgba: null }
  | {
      readonly ok: true;
      readonly applied: true;
      readonly cleanedRgba: Uint8Array;
      readonly mask: Uint8Array;
      readonly grownMask: Uint8Array;
      readonly maskedPixels: number;
    }
  | { readonly ok: false; readonly reason: 'capability-mask-touched-product' | 'capability-mask-not-on-plain-background' };

function estimatePlainBackdropRgb(
  working: { readonly width: number; readonly height: number; readonly data: Uint8Array },
  workingMask: Uint8Array,
): {
  readonly plain: boolean;
  readonly sweep: ReturnType<typeof estimateStudioSweepField>;
  readonly fallbackRgb: readonly [number, number, number];
} {
  const { width: w, height: h, data } = working;
  const sweep = estimateStudioSweepField(working);
  const border = cutoutBorderStatistics(working);
  if (border) {
    return {
      plain: true,
      sweep,
      fallbackRgb: [border.mean[0]!, border.mean[1]!, border.mean[2]!],
    };
  }
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  for (let y = 0; y < h; y++) {
    const stepX = (y === 0 || y === h - 1) ? 1 : Math.max(1, w - 1);
    for (let x = 0; x < w; x += stepX) {
      const i = y * w + x;
      if (workingMask[i]! > 0) continue;
      const p = i * 4;
      if (data[p + 3]! < 250) continue;
      rs.push(data[p]!);
      gs.push(data[p + 1]!);
      bs.push(data[p + 2]!);
    }
  }
  if (rs.length < 16) {
    return { plain: sweep !== null, sweep, fallbackRgb: [255, 255, 255] };
  }
  const sr = [...rs].sort((a, b) => a - b);
  const sg = [...gs].sort((a, b) => a - b);
  const sb = [...bs].sort((a, b) => a - b);
  const mid = sr.length >> 1;
  const med: readonly [number, number, number] = [sr[mid]!, sg[mid]!, sb[mid]!];
  let inliers = 0;
  let rSum = 0, gSum = 0, bSum = 0;
  let rSq = 0, gSq = 0, bSq = 0;
  for (let k = 0; k < rs.length; k++) {
    const r = rs[k]!, g = gs[k]!, b = bs[k]!;
    if (Math.max(Math.abs(r - med[0]), Math.abs(g - med[1]), Math.abs(b - med[2])) <= 24) {
      inliers++;
      rSum += r; gSum += g; bSum += b;
      rSq += r * r; gSq += g * g; bSq += b * b;
    }
  }
  const inlierFrac = inliers / rs.length;
  if (inliers < 16 || inlierFrac < 0.78) {
    return { plain: sweep !== null, sweep, fallbackRgb: med };
  }
  const mr = rSum / inliers, mg = gSum / inliers, mb = bSum / inliers;
  const std = Math.sqrt(Math.max(
    0,
    rSq / inliers - mr * mr,
    gSq / inliers - mg * mg,
    bSq / inliers - mb * mb,
  ));
  return {
    plain: sweep !== null || std <= 12,
    sweep,
    fallbackRgb: [mr, mg, mb],
  };
}

function isSmallDetachedCornerMarkCandidate(
  comp: {
    readonly pixels: number;
    readonly touchesFrame: boolean;
    readonly box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  },
  largestPixels: number,
  w: number,
  h: number,
  wN: number,
): boolean {
  if (comp.touchesFrame) return false;
  if (comp.pixels > Math.floor(wN * 0.02)) return false;
  if (largestPixels > 0 && comp.pixels > Math.floor(largestPixels * 0.06)) return false;
  const { x, y, width: cw, height: ch } = comp.box;
  if (cw > w * 0.34 || ch > h * 0.12) return false;
  if (cw < ch * 1.3) return false;
  const nearLeft = x <= w * 0.08 && x + cw <= w * 0.36;
  const nearRight = w - (x + cw) <= w * 0.08 && x >= w * 0.64;
  const nearTop = y <= h * 0.08 && y + ch <= h * 0.18;
  const nearBottom = h - (y + ch) <= h * 0.08 && y >= h * 0.82;
  return (nearLeft || nearRight) && (nearTop || nearBottom);
}

/**
 * Validates a `pre-subject` `exclusion-mask` capability output against two independent host guards
 * before constructing a working `cleanedRgba` copy (leaving `source.rgba` strictly untouched):
 * 1. Product non-erasure: refuses `'capability-mask-touched-product'` if the mask overlaps ANY pixel
 *    of the un-eroded footprint (including rims, handles, and thin parts) of the largest foreground
 *    object or any other product-sized foreground component.
 * 2. Local plain-backdrop verification: refuses `'capability-mask-not-on-plain-background'` if the
 *    photo lacks a plain backdrop (or a genuinely transparent cutout border) or if ANY exterior ring
 *    pixel around a 2-px-grown mask component deviates locally from the backdrop colour or has local
 *    edge/texture contrast.
 */
export function applyCapabilityExclusionMask(
  source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array },
  exclusionMask: Uint8Array,
): CapabilityExclusionMaskOutcome {
  const { width, height, rgba } = source;
  const n = width * height;
  if (width < 4 || height < 4 || rgba.length !== n * 4 || exclusionMask.length !== n) {
    return { ok: false, reason: 'capability-mask-not-on-plain-background' };
  }
  const binary = new Uint8Array(n);
  let maskedPixels = 0;
  for (let i = 0; i < n; i++) {
    if (exclusionMask[i]! > 0) {
      binary[i] = 1;
      maskedPixels++;
    }
  }
  if (maskedPixels === 0) {
    return { ok: true, applied: false, cleanedRgba: null };
  }

  const working = localMethodWorkingSource(source);
  const { width: w, height: h, data: wRgba } = working;
  const wN = w * h;
  const workingMask = new Uint8Array(wN);
  for (let wy = 0; wy < h; wy++) {
    const sy0 = Math.floor(wy * height / h);
    const sy1 = Math.max(sy0 + 1, Math.ceil((wy + 1) * height / h));
    for (let wx = 0; wx < w; wx++) {
      const sx0 = Math.floor(wx * width / w);
      const sx1 = Math.max(sx0 + 1, Math.ceil((wx + 1) * width / w));
      let hit = 0;
      for (let sy = sy0; sy < sy1 && !hit; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          if (binary[sy * width + sx]! > 0) { hit = 1; break; }
        }
      }
      if (hit) {
        workingMask[wy * w + wx] = 1;
      }
    }
  }

  // Only treat alpha as a transparent backdrop when the frame border itself is predominantly
  // transparent and separates a bounded foreground cutout; stray alpha < 255 pixels never bypass
  // the plain-backdrop or product guards.
  let borderTotal = 0;
  let borderTransparent = 0;
  for (let y = 0; y < h; y++) {
    const stepX = (y === 0 || y === h - 1) ? 1 : Math.max(1, w - 1);
    for (let x = 0; x < w; x += stepX) {
      borderTotal++;
      if (wRgba[(y * w + x) * 4 + 3]! < 16) borderTransparent++;
    }
  }
  let opaqueWorkingPixels = 0;
  for (let i = 0; i < wN; i++) {
    if (wRgba[i * 4 + 3]! >= 128) opaqueWorkingPixels++;
  }
  const transparentBackdrop = borderTotal > 0
    && borderTransparent >= borderTotal * 0.75
    && opaqueWorkingPixels <= wN * 0.92;

  const backdrop = estimatePlainBackdropRgb(working, workingMask);
  const plainPhoto = transparentBackdrop || backdrop.plain;
  if (!plainPhoto) {
    return { ok: false, reason: 'capability-mask-not-on-plain-background' };
  }

  // Guard 1: Protect the full un-eroded footprint of the largest foreground object and every
  // other product-sized foreground component with zero overlap slack.
  const fg = new Uint8Array(wN);
  const sweepBuf = new Float64Array(3);
  if (transparentBackdrop) {
    for (let i = 0; i < wN; i++) if (wRgba[i * 4 + 3]! >= 16) fg[i] = 1;
  } else {
    const plainCut = chooseMarketplaceCutout(working, null);
    if (plainCut) {
      for (let i = 0; i < wN; i++) if (plainCut.alpha[i]! >= 32) fg[i] = 1;
    }
    const rawFgThresh = backdrop.sweep
      ? Math.max(CAPABILITY_EXCLUSION_FG_DIFF, Math.min(18, Math.round(backdrop.sweep.sweepThreshold + 2)))
      : CAPABILITY_EXCLUSION_FG_DIFF;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (fg[i]) continue;
        const p = i * 4;
        let br = backdrop.fallbackRgb[0], bg = backdrop.fallbackRgb[1], bb = backdrop.fallbackRgb[2];
        if (backdrop.sweep) {
          sampleStudioSweepAt(backdrop.sweep, x, y, sweepBuf);
          br = sweepBuf[0]!; bg = sweepBuf[1]!; bb = sweepBuf[2]!;
        }
        if (Math.max(Math.abs(wRgba[p]! - br), Math.abs(wRgba[p + 1]! - bg), Math.abs(wRgba[p + 2]! - bb)) > rawFgThresh) {
          fg[i] = 1;
        }
      }
    }
  }
  const fgCc = labelComponents(fg, w, h, 8);
  if (fgCc.components.some(c => c.pixels > wN * 0.92)) {
    return { ok: false, reason: 'capability-mask-not-on-plain-background' };
  }
  const largest = fgCc.components.length
    ? fgCc.components.reduce((a, b) => (b.pixels > a.pixels ? b : a))
    : null;
  const protectedIds = new Set<number>();
  if (largest && largest.pixels >= 64) {
    protectedIds.add(largest.id);
    const minProductPx = Math.max(64, Math.floor(wN * 0.005));
    const minSignificantPx = Math.max(64, Math.floor(largest.pixels * SUBJECT_MATTE_ADMISSION.significantPiece));
    for (const c of fgCc.components) {
      if (c.id === largest.id) continue;
      if ((c.pixels >= minProductPx || c.pixels >= minSignificantPx)
        && !isSmallDetachedCornerMarkCandidate(c, largest.pixels, w, h, wN)) {
        protectedIds.add(c.id);
      }
    }
  }
  if (protectedIds.size > 0) {
    for (let i = 0; i < wN; i++) {
      if (workingMask[i] && protectedIds.has(fgCc.labels[i]!)) {
        return { ok: false, reason: 'capability-mask-touched-product' };
      }
    }
  }

  // Guard 2: Every pixel in the 3-px exterior ring of every 2-px-grown exclusion component must
  // locally match the plain backdrop (never averaged away by a large plain-margin component).
  const grown = dilate(binary, width, height, 2);
  const grownCc = labelComponents(grown, width, height, 8);
  const fillByComp = new Map<number, readonly [number, number, number, number]>();
  const ringDist = new Uint8Array(n);
  const queue = new Int32Array(n);
  const visitedRing: number[] = [];
  const maxPixelBgDiff = backdrop.sweep
    ? Math.max(CAPABILITY_EXCLUSION_RING_MAX_BG_DIFF, Math.min(24, Math.round(backdrop.sweep.sweepThreshold + 8)))
    : CAPABILITY_EXCLUSION_RING_MAX_BG_DIFF;

  const sampleBackdropAtSource = (sx: number, sy: number, out: Float64Array): void => {
    if (backdrop.sweep) {
      const swx = Math.min(backdrop.sweep.width - 1, Math.floor((sx / width) * backdrop.sweep.width));
      const swy = Math.min(backdrop.sweep.height - 1, Math.floor((sy / height) * backdrop.sweep.height));
      sampleStudioSweepAt(backdrop.sweep, swx, swy, out);
    } else {
      out[0] = backdrop.fallbackRgb[0];
      out[1] = backdrop.fallbackRgb[1];
      out[2] = backdrop.fallbackRgb[2];
    }
  };
  const localBgBuf = new Float64Array(3);

  for (const comp of grownCc.components) {
    visitedRing.length = 0;
    let head = 0, tail = 0;
    const x0 = Math.max(0, comp.box.x);
    const y0 = Math.max(0, comp.box.y);
    const x1 = Math.min(width - 1, comp.box.x + comp.box.width - 1);
    const y1 = Math.min(height - 1, comp.box.y + comp.box.height - 1);
    for (let y = y0; y <= y1; y++) {
      const row = y * width;
      for (let x = x0; x <= x1; x++) {
        const idx = row + x;
        if (grownCc.labels[idx] !== comp.id) continue;
        // Seed only boundary pixels of this component.
        const isBoundary = x === 0 || x === width - 1 || y === 0 || y === height - 1
          || grownCc.labels[idx - 1] !== comp.id || grownCc.labels[idx + 1] !== comp.id
          || grownCc.labels[idx - width] !== comp.id || grownCc.labels[idx + width] !== comp.id;
        if (!isBoundary) continue;
        const dirs = [
          x > 0 ? idx - 1 : -1,
          x + 1 < width ? idx + 1 : -1,
          y > 0 ? idx - width : -1,
          y + 1 < height ? idx + width : -1,
        ];
        for (const ni of dirs) {
          if (ni < 0 || grown[ni]! > 0 || ringDist[ni]! !== 0) continue;
          ringDist[ni] = 1;
          visitedRing.push(ni);
          queue[tail++] = ni;
        }
      }
    }
    while (head < tail) {
      const cur = queue[head++]!;
      const d = ringDist[cur]!;
      if (d >= 3) continue;
      const cx = cur % width;
      const cy = (cur - cx) / width;
      const dirs = [
        cx > 0 ? cur - 1 : -1,
        cx + 1 < width ? cur + 1 : -1,
        cy > 0 ? cur - width : -1,
        cy + 1 < height ? cur + width : -1,
      ];
      for (const ni of dirs) {
        if (ni < 0 || grown[ni]! > 0 || ringDist[ni]! !== 0) continue;
        ringDist[ni] = d + 1;
        visitedRing.push(ni);
        queue[tail++] = ni;
      }
    }

    const ringCount = visitedRing.length;
    if (ringCount < 8) {
      return { ok: false, reason: 'capability-mask-not-on-plain-background' };
    }
    if (transparentBackdrop) {
      for (let k = 0; k < ringCount; k++) {
        const idx = visitedRing[k]!;
        if (rgba[idx * 4 + 3]! >= 16) {
          return { ok: false, reason: 'capability-mask-not-on-plain-background' };
        }
      }
      for (let k = 0; k < ringCount; k++) ringDist[visitedRing[k]!] = 0;
      fillByComp.set(comp.id, [0, 0, 0, 0]);
      continue;
    }

    let rSum = 0, gSum = 0, bSum = 0;
    let rSq = 0, gSq = 0, bSq = 0;
    for (let k = 0; k < ringCount; k++) {
      const idx = visitedRing[k]!;
      const p = idx * 4;
      if (rgba[p + 3]! < 250) {
        return { ok: false, reason: 'capability-mask-not-on-plain-background' };
      }
      const rx = idx % width;
      const ry = (idx - rx) / width;
      const r = rgba[p]!, g = rgba[p + 1]!, b = rgba[p + 2]!;
      sampleBackdropAtSource(rx, ry, localBgBuf);
      const bgR = localBgBuf[0]!, bgG = localBgBuf[1]!, bgB = localBgBuf[2]!;
      const pixDiff = Math.max(Math.abs(r - bgR), Math.abs(g - bgG), Math.abs(b - bgB));
      if (pixDiff > maxPixelBgDiff) {
        return { ok: false, reason: 'capability-mask-not-on-plain-background' };
      }
      // Catch contiguous pale product rims/handles (diff 13..20) while tolerating lone 1-px JPEG ringing.
      if (pixDiff > CAPABILITY_EXCLUSION_RING_LOCAL_DIFF) {
        let elevatedNeighbors = 0;
        const ny0 = Math.max(0, ry - 2), ny1 = Math.min(height - 1, ry + 2);
        const nx0 = Math.max(0, rx - 2), nx1 = Math.min(width - 1, rx + 2);
        for (let ny = ny0; ny <= ny1; ny++) {
          const nRow = ny * width;
          for (let nx = nx0; nx <= nx1; nx++) {
            const ni = nRow + nx;
            if (ringDist[ni] === 0) continue;
            const np = ni * 4;
            const nd = Math.max(
              Math.abs(rgba[np]! - bgR),
              Math.abs(rgba[np + 1]! - bgG),
              Math.abs(rgba[np + 2]! - bgB),
            );
            if (nd > CAPABILITY_EXCLUSION_RING_LOCAL_DIFF) {
              elevatedNeighbors++;
              if (elevatedNeighbors > CAPABILITY_EXCLUSION_RING_MAX_LOCAL_NEIGHBORS) {
                return { ok: false, reason: 'capability-mask-not-on-plain-background' };
              }
            }
          }
        }
      }
      // Catch local edges/texture directly in the ring around every pixel.
      const nDirs = [
        rx > 0 ? idx - 1 : -1,
        rx + 1 < width ? idx + 1 : -1,
        ry > 0 ? idx - width : -1,
        ry + 1 < height ? idx + width : -1,
      ];
      for (const ni of nDirs) {
        if (ni < 0 || ringDist[ni] === 0) continue;
        const np = ni * 4;
        const step = Math.max(
          Math.abs(r - rgba[np]!),
          Math.abs(g - rgba[np + 1]!),
          Math.abs(b - rgba[np + 2]!),
        );
        if (step > CAPABILITY_EXCLUSION_RING_MAX_LOCAL_RANGE) {
          return { ok: false, reason: 'capability-mask-not-on-plain-background' };
        }
      }
      rSum += r; gSum += g; bSum += b;
      rSq += r * r; gSq += g * g; bSq += b * b;
    }
    for (let k = 0; k < ringCount; k++) ringDist[visitedRing[k]!] = 0;

    const mr = rSum / ringCount;
    const mg = gSum / ringCount;
    const mb = bSum / ringCount;
    const ringStd = Math.sqrt(Math.max(
      0,
      rSq / ringCount - mr * mr,
      gSq / ringCount - mg * mg,
      bSq / ringCount - mb * mb,
    ));
    if (ringStd > CAPABILITY_EXCLUSION_RING_MAX_STD) {
      return { ok: false, reason: 'capability-mask-not-on-plain-background' };
    }
    fillByComp.set(comp.id, [Math.round(mr), Math.round(mg), Math.round(mb), 255]);
  }

  // Only clean a working copy; `source.rgba` is never mutated.
  const cleanedRgba = rgba.slice();
  for (let i = 0; i < n; i++) {
    if (!grown[i]) continue;
    const fill = fillByComp.get(grownCc.labels[i]!);
    if (!fill) continue;
    const p = i * 4;
    cleanedRgba[p] = fill[0];
    cleanedRgba[p + 1] = fill[1];
    cleanedRgba[p + 2] = fill[2];
    cleanedRgba[p + 3] = fill[3];
  }
  return { ok: true, applied: true, cleanedRgba, mask: binary, grownMask: grown, maskedPixels };
}

/**
 * Composes an already-verified `pre-subject` `exclusion-mask` cleaning onto the mark/margin-text
 * outcome AFTER `validateLocalMethodMarkEvidence` has verified any learned mark templates against the
 * original uncleaned `source`. Re-checks detached `margin-text` beside the product on the composed
 * working pixels; text over the product, low-confidence overlay findings, and set-level repeated
 * overlays are never excused.
 */
export function applyCapabilityExclusionToMarkOutcome(
  source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array },
  marginTextOutcome: MarginTextLeaveOutOutcome,
  suppliedOverlay: LocalMethodMarkEvidence['overlayText'],
  exclusion: Extract<CapabilityExclusionMaskOutcome, { readonly ok: true; readonly applied: true }>,
): {
  readonly overlayText: 'high' | 'low' | null;
  readonly overlayTextPlacement?: 'over' | 'beside';
  readonly cleanedRgba: Uint8Array;
} {
  let cleanedRgba: Uint8Array;
  if (!marginTextOutcome.cleanedRgba) {
    cleanedRgba = exclusion.cleanedRgba;
  } else {
    cleanedRgba = marginTextOutcome.cleanedRgba.slice();
    const n = source.width * source.height;
    for (let i = 0; i < n; i++) {
      if (!exclusion.grownMask[i]) continue;
      const p = i * 4;
      cleanedRgba[p] = exclusion.cleanedRgba[p]!;
      cleanedRgba[p + 1] = exclusion.cleanedRgba[p + 1]!;
      cleanedRgba[p + 2] = exclusion.cleanedRgba[p + 2]!;
      cleanedRgba[p + 3] = exclusion.cleanedRgba[p + 3]!;
    }
  }
  const suppliedIsMarginOnly = !suppliedOverlay
    || (Array.isArray(suppliedOverlay.kinds)
      && suppliedOverlay.kinds.length > 0
      && suppliedOverlay.kinds.every(k => k === 'margin-text'));
  if (
    marginTextOutcome.overlayText === 'high'
    && marginTextOutcome.overlayTextPlacement === 'beside'
    && suppliedIsMarginOnly
  ) {
    const remaining = detectOverlayText({ width: source.width, height: source.height, rgba: cleanedRgba }, null);
    if (!remaining) {
      return { overlayText: null, overlayTextPlacement: undefined, cleanedRgba };
    }
    const placement = remaining.confidence === 'high'
      ? (remaining.kinds.length > 0 && remaining.kinds.every(k => k === 'margin-text') ? 'beside' : 'over')
      : undefined;
    return { overlayText: remaining.confidence, overlayTextPlacement: placement, cleanedRgba };
  }
  return {
    overlayText: marginTextOutcome.overlayText,
    overlayTextPlacement: marginTextOutcome.overlayTextPlacement,
    cleanedRgba,
  };
}
