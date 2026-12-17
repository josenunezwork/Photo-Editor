import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { inspectPlainPngBytes } from '@/lib/image/plainPng';
import {
  APPROVED_MARGIN_MARK_RULES,
  BRAND_MARK_LEARN_MAX_EDGE,
  BRAND_MARK_PATCH,
  BRAND_MARK_RULES,
  DETACHED_MARGIN_TEXT_RULES,
  checkSourceCornerZonesEmpty,
  cleanApprovedDetachedMarginMarks,
  createBrandMarkLearner,
  detectEdgeTextOrMarks,
  detectOverlayText,
  downscaleForBrandMarkLearning,
  findBrandMark,
  findRenderedDetachedIslands,
  findRepeatedOverlay,
  groupProposedMarginMarks,
  learnBrandMarks,
  matchApprovedMarginMark,
  matchReplacementMarkOnSource,
  proposeDetachedMarginMarks,
  REPLACEMENT_MARK_PIXEL_RULES,
  type ApprovedMarginMarkMatch,
  type BrandMarkBox,
  type BrandMarkCorner,
  type BrandMarkFinding,
  type BrandMarkLearner,
  type BrandMarkRaster,
  type BrandMarkScaleAnchor,
  type BrandMarkSet,
  type BrandMarkTemplate,
  type CleanApprovedMarginMarksResult,
  type CornerZonesEmptyResult,
  type DetachedMarginMarkProposal,
  type EdgeTextOrMarksFinding,
  type FrameEdgeSide,
  type GroupedProposedMarginMark,
  type GroupedProposedMarginMarksResult,
  type OverlayTextFinding,
  type OverlayTextKind,
  type ProposedDetachedMarginMark,
  type RenderedDetachedIslandsFinding,
  type ReplacementMarkMatchInput,
  type ReplacementMarkMatchResult,
  type RepeatedOverlaySpace,
  type RepeatedOverlayTemplate,
} from '@/lib/marketplace/brandMarks';
import type { BrandMarkPlacementKind } from './logoPlacement';
import type { LocalMethodDerivedSummary } from './methodLocalRunner';
import type { LocalMethodMarkEvidence, LocalMethodMarkNotCheckedReason } from './methodLocalSubject';
import { digestGeneralImageMethodDefinition, parseStoredGeneralImageMethodDefinition, parseStoredGeneralImageMethodVersion } from './methodProtocol';
import { inspectCredentialSafePlainPngBase64 } from './methodRecipeProtocol';
import {
  GENERAL_IMAGE_METHOD_MARK_LIMITS,
  KEEP_SIZE_MIN_FILL,
  type GeneralImageMethodApprovedMarginMark,
  type GeneralImageMethodApprovedMarginText,
  type GeneralImageMethodLogoCorner,
  type GeneralImageMethodLogos,
  type GeneralImageMethodMarginText,
  type GeneralImageMethodReplacementMark,
  type GeneralImageMethodWhenTooSmall,
} from './methodRecipeTypes';
import type { GeneralImageMethodVersion } from './methodTypes';
import { bytesToBase64 } from './pixels';

export {
  APPROVED_MARGIN_MARK_RULES,
  BRAND_MARK_LEARN_MAX_EDGE,
  BRAND_MARK_PATCH,
  BRAND_MARK_RULES,
  DETACHED_MARGIN_TEXT_RULES,
  checkSourceCornerZonesEmpty,
  cleanApprovedDetachedMarginMarks,
  createBrandMarkLearner,
  detectEdgeTextOrMarks,
  detectOverlayText,
  downscaleForBrandMarkLearning,
  findBrandMark,
  findRenderedDetachedIslands,
  findRepeatedOverlay,
  GENERAL_IMAGE_METHOD_MARK_LIMITS,
  groupProposedMarginMarks,
  KEEP_SIZE_MIN_FILL,
  learnBrandMarks,
  matchApprovedMarginMark,
  matchReplacementMarkOnSource,
  proposeDetachedMarginMarks,
  REPLACEMENT_MARK_PIXEL_RULES,
  type ApprovedMarginMarkMatch,
  type BrandMarkBox,
  type BrandMarkCorner,
  type BrandMarkFinding,
  type BrandMarkLearner,
  type BrandMarkRaster,
  type BrandMarkScaleAnchor,
  type BrandMarkSet,
  type BrandMarkTemplate,
  type CleanApprovedMarginMarksResult,
  type CornerZonesEmptyResult,
  type DetachedMarginMarkProposal,
  type EdgeTextOrMarksFinding,
  type FrameEdgeSide,
  type GeneralImageMethodApprovedMarginMark,
  type GeneralImageMethodApprovedMarginText,
  type GeneralImageMethodLogoCorner,
  type GeneralImageMethodLogos,
  type GeneralImageMethodMarginText,
  type GeneralImageMethodReplacementMark,
  type GeneralImageMethodWhenTooSmall,
  type GroupedProposedMarginMark,
  type GroupedProposedMarginMarksResult,
  type OverlayTextFinding,
  type OverlayTextKind,
  type ProposedDetachedMarginMark,
  type RenderedDetachedIslandsFinding,
  type ReplacementMarkMatchInput,
  type ReplacementMarkMatchResult,
  type RepeatedOverlaySpace,
  type RepeatedOverlayTemplate,
};

export interface PhotoBrandMarkAnalysis {
  readonly mark: BrandMarkFinding | null;
  readonly overlayText: OverlayTextFinding | null;
}

export interface ReplacementLogoVisibilityAdvisory {
  readonly lowContrastFraction: number;
}

export const LOCAL_METHOD_LOGO_CONTRAST_FLOOR = 12;

/** Measures placed ink on the rendered paper using the exact composite delivered by the runner. */
export function measureReplacementLogoVisibility(
  logo: { readonly box: BrandMarkBox; readonly rgba: Uint8Array },
  paper: Uint8Array,
  composite: Uint8Array,
  canvasWidth: number,
  background: readonly [number, number, number],
): ReplacementLogoVisibilityAdvisory | undefined {
  const { x, y, width, height } = logo.box;
  let artwork = 0;
  let stablePaper = 0;
  let lowContrast = 0;
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const alpha = logo.rgba[(row * width + col) * 4 + 3]!;
      if (alpha === 0) continue;
      // Weight the ink interiors more than resampled antialiasing at the edges.
      const weight = alpha * alpha;
      artwork += weight;
      const p = ((y + row) * canvasWidth + x + col) * 4;
      if (paper[p + 3] !== 255
        || Math.abs(paper[p]! - background[0]) > 4
        || Math.abs(paper[p + 1]! - background[1]) > 4
        || Math.abs(paper[p + 2]! - background[2]) > 4) continue;
      stablePaper += weight;
      if (Math.abs(composite[p]! - paper[p]!) < LOCAL_METHOD_LOGO_CONTRAST_FLOOR
        && Math.abs(composite[p + 1]! - paper[p + 1]!) < LOCAL_METHOD_LOGO_CONTRAST_FLOOR
        && Math.abs(composite[p + 2]! - paper[p + 2]!) < LOCAL_METHOD_LOGO_CONTRAST_FLOOR) lowContrast += weight;
    }
  }
  // Small accents and gradient tails can blend into the paper without hiding a material part of the mark.
  if (artwork === 0 || stablePaper < artwork * 0.95 || lowContrast < artwork * 0.15) return undefined;
  return { lowContrastFraction: lowContrast / artwork };
}

const CORNERS: readonly BrandMarkCorner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

/** Counts for tests: full analyses run, and analyses `buildLocalMethodMarkEvidence` took from its caller. */
export const methodBrandMarkAnalysisProbe = { analyses: 0, reused: 0 };

/**
 * Runs set-level brand-mark matching, frame-relative repeated-overlay verification, and single-photo overlay-text
 * detection on one decoded photo.
 *
 * On-device scope and limits: the finder handles shared corner logos learned from the set, repeated overlays across
 * different product silhouettes, crimson horizontal overlay text, clipped captions at the frame edge, and detached
 * fragments in the result. It does not detect one-off promo text in arbitrary colours or angles, or grey captions
 * that touch the product or its shadow, and two touching items read as one product. The review step is the check
 * for those, and an engine-written capability is the planned route.
 */
export function analyzePhotoForBrandMarks(image: BrandMarkRaster, markSet: BrandMarkSet): PhotoBrandMarkAnalysis {
  methodBrandMarkAnalysisProbe.analyses++;
  const mark = findBrandMark(image, markSet);
  const singleOverlay = detectOverlayText(image, mark ? { box: mark.box, ink: mark.ink } : null);
  const repeatedOverlay = findRepeatedOverlay(image, markSet, mark?.box ?? null);
  const overlayText: OverlayTextFinding | null = singleOverlay && repeatedOverlay
    ? {
        confidence: 'high',
        kinds: [...new Set([...singleOverlay.kinds, ...repeatedOverlay.kinds])],
        boxes: [...singleOverlay.boxes, ...repeatedOverlay.boxes],
      }
    : (repeatedOverlay ?? singleOverlay);
  return { mark, overlayText };
}

/** An `analyzePhotoForBrandMarks` answer with the raster and set it was computed from. */
export interface PrecomputedPhotoBrandMarkAnalysis {
  readonly image: BrandMarkRaster;
  readonly markSet: BrandMarkSet;
  readonly analysis: PhotoBrandMarkAnalysis;
}

/**
 * Computes digest-bound per-photo brand-mark and overlay-text evidence outside the digested runner files.
 * `precomputed` is used only when it was computed from this very pixel buffer (same `rgba` object, same dimensions)
 * and this very set object; anything else analyses again. The caller must not have written the buffer since.
 */
export async function buildLocalMethodMarkEvidence(
  source: BrandMarkRaster,
  markSet: BrandMarkSet | null | undefined,
  pixelDigest?: string,
  precomputed?: PrecomputedPhotoBrandMarkAnalysis | null,
): Promise<LocalMethodMarkEvidence | undefined> {
  if (!markSet) return undefined;
  const digest = pixelDigest ?? await sha256Bytes(source.rgba);
  const reuse = !!precomputed && precomputed.markSet === markSet && precomputed.image.rgba === source.rgba
    && precomputed.image.width === source.width && precomputed.image.height === source.height;
  if (reuse) methodBrandMarkAnalysisProbe.reused++;
  const { mark, overlayText } = reuse ? precomputed.analysis : analyzePhotoForBrandMarks(source, markSet);
  const distinctPhotos = markSet.distinctPhotos ?? markSet.photos;
  const notCheckedReason: LocalMethodMarkNotCheckedReason | undefined =
    !mark && markSet.templates.length === 0 && distinctPhotos < BRAND_MARK_RULES.minimumWitnesses
      ? 'too-few-photos'
      : undefined;
  return {
    width: source.width,
    height: source.height,
    pixelDigest: digest,
    mark: mark
      ? {
          template: mark.template,
          corner: mark.corner,
          templateBox: mark.templateBox,
          templatePatchRgba: mark.templatePatchRgba,
          templatePatchInk: mark.templatePatchInk,
          box: mark.box,
          ink: mark.ink,
          onPlainBackground: mark.onPlainBackground,
          touchesProduct: mark.touchesProduct,
          hasUnexplainedInk: mark.hasUnexplainedInk,
          confidence: mark.confidence,
        }
      : null,
    overlayText: overlayText
      ? { confidence: overlayText.confidence, kinds: overlayText.kinds, boxes: overlayText.boxes }
      : null,
    setLearnedLogos: markSet.templates.length > 0,
    ...(notCheckedReason ? { notCheckedReason } : {}),
  };
}

/** Encodes a straight-alpha RGBA8 mark into a bounded PNG payload ready to embed in `artifact.logos`. */
export async function encodeReplacementMarkPng(input: {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly corner?: GeneralImageMethodLogoCorner;
  readonly placement?: BrandMarkPlacementKind;
  readonly size?: number;
  readonly inset?: number;
  readonly insetX?: number;
  readonly insetY?: number;
}): Promise<GeneralImageMethodReplacementMark> {
  const { width, height, rgba } = input;
  const corner = input.corner ?? 'bottom-right';
  const size = input.size ?? GENERAL_IMAGE_METHOD_MARK_LIMITS.defaultSizeFraction;
  const { inset, insetX, insetY } = input;
  const validInset = (v: number | undefined) =>
    v === undefined || (Number.isFinite(v) && v >= 0 && v <= GENERAL_IMAGE_METHOD_MARK_LIMITS.maxInsetFraction);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)
    || width < 1 || height < 1
    || width > GENERAL_IMAGE_METHOD_MARK_LIMITS.maxDimension
    || height > GENERAL_IMAGE_METHOD_MARK_LIMITS.maxDimension
    || rgba.length !== width * height * 4) {
    throw new Error('Replacement mark dimensions or pixel buffer are invalid.');
  }
  if (!CORNERS.includes(corner)
    || !Number.isFinite(size)
    || size < GENERAL_IMAGE_METHOD_MARK_LIMITS.minSizeFraction
    || size > GENERAL_IMAGE_METHOD_MARK_LIMITS.maxSizeFraction
    || !validInset(inset) || !validInset(insetX) || !validInset(insetY)) {
    throw new Error('Replacement mark placement settings are out of range.');
  }
  let visible = 0;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i]! >= 32) visible++;
  if (visible < 4) throw new Error('Replacement mark has too few visible pixels.');
  const pngBytes = encodeRgba8Png({ width, height, data: rgba });
  if (pngBytes.byteLength > GENERAL_IMAGE_METHOD_MARK_LIMITS.maxPngBytes) {
    throw new Error(`Replacement mark PNG exceeds the ${GENERAL_IMAGE_METHOD_MARK_LIMITS.maxPngBytes}-byte limit.`);
  }
  const verified = inspectPlainPngBytes(pngBytes, {
    maxBytes: GENERAL_IMAGE_METHOD_MARK_LIMITS.maxPngBytes,
    maxDimension: GENERAL_IMAGE_METHOD_MARK_LIMITS.maxDimension,
  });
  if (!verified || verified.width !== width || verified.height !== height) {
    throw new Error('Replacement mark PNG failed plain-PNG verification.');
  }
  const sha256 = await sha256Bytes(pngBytes);
  return {
    pngBase64: bytesToBase64(pngBytes),
    sha256,
    width,
    height,
    corner,
    size,
    ...(input.placement !== undefined ? { placement: input.placement } : {}),
    ...(inset !== undefined ? { inset } : {}),
    ...(insetX !== undefined ? { insetX } : {}),
    ...(insetY !== undefined ? { insetY } : {}),
  };
}

/** Encodes a straight-alpha detached margin-mark crop into a bounded, plain-PNG, credential-scanned payload. */
export async function encodeApprovedMarginMarkPng(
  crop: BrandMarkRaster,
): Promise<GeneralImageMethodApprovedMarginMark> {
  const { width, height, rgba } = crop;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)
    || width < 4 || height < 4
    || width > GENERAL_IMAGE_METHOD_MARK_LIMITS.maxDimension
    || height > GENERAL_IMAGE_METHOD_MARK_LIMITS.maxDimension
    || rgba.length !== width * height * 4) {
    throw new Error('Approved margin mark dimensions or pixel buffer are invalid.');
  }
  let visible = 0;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i]! >= 32) visible++;
  if (visible < 4) throw new Error('Approved margin mark has too few visible pixels.');
  const pngBytes = encodeRgba8Png({ width, height, data: rgba });
  if (pngBytes.byteLength > GENERAL_IMAGE_METHOD_MARK_LIMITS.maxPngBytes) {
    throw new Error(`Approved margin mark PNG exceeds the ${GENERAL_IMAGE_METHOD_MARK_LIMITS.maxPngBytes}-byte limit.`);
  }
  const pngBase64 = bytesToBase64(pngBytes);
  const verified = inspectCredentialSafePlainPngBase64(pngBase64);
  if (!verified || verified.width !== width || verified.height !== height) {
    throw new Error('Approved margin mark PNG failed plain-PNG or credential-safety verification.');
  }
  const sha256 = await sha256Bytes(pngBytes);
  return { pngBase64, sha256, width, height };
}

/** Canonical digest of a human-approved detached margin-mark set. */
export async function approvedMarginMarkSetDigest(
  marks: readonly Pick<GeneralImageMethodApprovedMarginMark, 'sha256' | 'width' | 'height'>[],
): Promise<string> {
  const canonical = [...marks]
    .sort((a, b) => a.sha256.localeCompare(b.sha256))
    .map(m => ({ sha256: m.sha256, width: m.width, height: m.height }));
  return sha256Text(canonicalStableJson(canonical, {
    maxDepth: 6,
    maxNodes: 256,
    maxStringCodeUnits: 4096,
    maxUtf8Bytes: 16384,
  }), { domain: 'general-image-approved-margin-marks-v1' });
}

/** Deduplicates, sorts, bounds-checks, and digests a non-empty list of approved detached margin marks. */
export async function buildApprovedMarginTextSetting(
  marks: readonly GeneralImageMethodApprovedMarginMark[],
): Promise<GeneralImageMethodApprovedMarginText> {
  const bySha = new Map<string, GeneralImageMethodApprovedMarginMark>();
  let totalBytes = 0;
  for (const mark of marks) {
    if (bySha.has(mark.sha256)) continue;
    const verified = inspectCredentialSafePlainPngBase64(mark.pngBase64);
    if (!verified || verified.width !== mark.width || verified.height !== mark.height) {
      throw new Error('Approved margin mark failed plain-PNG or credential-safety verification.');
    }
    if (await sha256Bytes(verified.bytes) !== mark.sha256) {
      throw new Error('Approved margin mark digest mismatch.');
    }
    totalBytes += verified.byteLength;
    if (totalBytes > GENERAL_IMAGE_METHOD_MARK_LIMITS.maxApprovedMarginMarkTotalBytes) {
      throw new Error('Approved margin marks exceed the look storage limit.');
    }
    bySha.set(mark.sha256, {
      pngBase64: mark.pngBase64,
      sha256: mark.sha256,
      width: mark.width,
      height: mark.height,
    });
  }
  const ordered = [...bySha.values()].sort((a, b) => a.sha256.localeCompare(b.sha256));
  if (ordered.length === 0) throw new Error('At least one approved margin mark is required.');
  if (ordered.length > GENERAL_IMAGE_METHOD_MARK_LIMITS.maxApprovedMarginMarks) {
    throw new Error(`Too many approved margin marks (limit ${GENERAL_IMAGE_METHOD_MARK_LIMITS.maxApprovedMarginMarks}).`);
  }
  const leaveOut = await approvedMarginMarkSetDigest(ordered);
  return { leaveOut, marks: ordered };
}

/** Converts a learned set template into a portable replacement-mark PNG for `logos: { policy: 'replace' }`. */
export async function extractBrandMarkTemplatePng(
  template: BrandMarkTemplate,
  options?: {
    readonly corner?: GeneralImageMethodLogoCorner;
    readonly size?: number;
    readonly inset?: number;
    readonly insetX?: number;
    readonly insetY?: number;
  },
): Promise<GeneralImageMethodReplacementMark> {
  const { width, height } = BRAND_MARK_PATCH;
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < template.patchInk.length; i++) {
    if (!template.patchInk[i]) continue;
    const p = i * 4;
    rgba[p] = template.patchRgba[p]!;
    rgba[p + 1] = template.patchRgba[p + 1]!;
    rgba[p + 2] = template.patchRgba[p + 2]!;
    rgba[p + 3] = 255;
  }
  const anchorWidth = template.scaleAnchors[0]?.widthFraction ?? GENERAL_IMAGE_METHOD_MARK_LIMITS.defaultSizeFraction;
  const clampedSize = Math.max(
    GENERAL_IMAGE_METHOD_MARK_LIMITS.minSizeFraction,
    Math.min(GENERAL_IMAGE_METHOD_MARK_LIMITS.maxSizeFraction, Math.round(anchorWidth * 1000) / 1000),
  );
  return encodeReplacementMarkPng({
    width,
    height,
    rgba,
    corner: options?.corner ?? template.corner,
    size: options?.size ?? clampedSize,
    ...(options?.inset !== undefined ? { inset: options.inset } : {}),
    ...(options?.insetX !== undefined ? { insetX: options.insetX } : {}),
    ...(options?.insetY !== undefined ? { insetY: options.insetY } : {}),
  });
}

export function serializeBrandMarkSet(markSet: BrandMarkSet): string {
  return canonicalStableJson({
    schema: 'brand-mark-set-v1',
    photos: markSet.photos,
    ...(markSet.distinctPhotos !== undefined && markSet.distinctPhotos !== markSet.photos ? { distinctPhotos: markSet.distinctPhotos } : {}),
    ...(markSet.unreadablePhotos && markSet.unreadablePhotos > 0 ? { unreadablePhotos: markSet.unreadablePhotos } : {}),
    ...(markSet.overlayTemplates?.length
      ? {
          overlayTemplates: markSet.overlayTemplates.map(o => ({
            id: o.id,
            space: o.space,
            witnesses: o.witnesses,
            members: o.members,
            boxFraction: o.boxFraction,
            patchWidth: o.patchWidth,
            patchHeight: o.patchHeight,
            patchRgbaBase64: bytesToBase64(o.patchRgba),
            patchMaskBase64: bytesToBase64(o.patchMask),
          })),
        }
      : {}),
    templates: markSet.templates.map(t => ({
      id: t.id,
      corner: t.corner,
      witnesses: t.witnesses,
      members: t.members,
      patchRgbaBase64: bytesToBase64(t.patchRgba),
      patchInkBase64: bytesToBase64(t.patchInk),
      sample: {
        width: t.sample.width,
        height: t.sample.height,
        rgbaBase64: bytesToBase64(t.sample.rgba),
      },
      scaleAnchors: t.scaleAnchors.map(a => ({
        widthFraction: a.widthFraction,
        heightFraction: a.heightFraction,
        insetXFraction: a.insetXFraction,
        insetYFraction: a.insetYFraction,
        count: a.count,
      })),
    })),
  // High-resolution fitted-composite learning can yield multiple templates with 768 px-scale sample crops;
  // this JSON is persisted detached in the candidates store rather than inside job metadata.
  }, { maxDepth: 12, maxNodes: 8000, maxStringCodeUnits: 2_000_000, maxUtf8Bytes: 2_500_000 });
}

function decodeBase64Bytes(value: unknown, expectedLength: number): Uint8Array | null {
  if (typeof value !== 'string') return null;
  try {
    const bin = atob(value);
    if (bin.length !== expectedLength) return null;
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** Inverse of `serializeBrandMarkSet`; returns null on any schema, type, or byte-length mismatch. */
export function deserializeBrandMarkSet(json: string): BrandMarkSet | null {
  if (typeof json !== 'string' || json.length === 0 || json.length > 2_500_000) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const r = parsed as Record<string, unknown>;
  if (r.schema !== 'brand-mark-set-v1'
    || typeof r.photos !== 'number' || !Number.isSafeInteger(r.photos) || r.photos < 0
    || !Array.isArray(r.templates)) return null;
  if (r.distinctPhotos !== undefined && (typeof r.distinctPhotos !== 'number' || !Number.isSafeInteger(r.distinctPhotos) || r.distinctPhotos < 0)) return null;
  if (r.unreadablePhotos !== undefined && (typeof r.unreadablePhotos !== 'number' || !Number.isSafeInteger(r.unreadablePhotos) || r.unreadablePhotos < 0)) return null;
  const patchBytes = BRAND_MARK_PATCH.width * BRAND_MARK_PATCH.height;
  const templates: BrandMarkTemplate[] = [];
  for (const item of r.templates) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const t = item as Record<string, unknown>;
    if (typeof t.id !== 'string' || !CORNERS.includes(t.corner as BrandMarkCorner)
      || typeof t.witnesses !== 'number' || !Number.isSafeInteger(t.witnesses) || t.witnesses < 1
      || typeof t.members !== 'number' || !Number.isSafeInteger(t.members) || t.members < 1
      || !t.sample || typeof t.sample !== 'object' || Array.isArray(t.sample)
      || !Array.isArray(t.scaleAnchors)) return null;
    const sampleRec = t.sample as Record<string, unknown>;
    if (typeof sampleRec.width !== 'number' || !Number.isSafeInteger(sampleRec.width) || sampleRec.width < 1
      || typeof sampleRec.height !== 'number' || !Number.isSafeInteger(sampleRec.height) || sampleRec.height < 1) return null;
    const patchRgba = decodeBase64Bytes(t.patchRgbaBase64, patchBytes * 4);
    const patchInk = decodeBase64Bytes(t.patchInkBase64, patchBytes);
    const sampleRgba = decodeBase64Bytes(sampleRec.rgbaBase64, sampleRec.width * sampleRec.height * 4);
    if (!patchRgba || !patchInk || !sampleRgba) return null;
    const scaleAnchors: BrandMarkScaleAnchor[] = [];
    for (const anchorItem of t.scaleAnchors) {
      if (!anchorItem || typeof anchorItem !== 'object' || Array.isArray(anchorItem)) return null;
      const a = anchorItem as Record<string, unknown>;
      if (typeof a.widthFraction !== 'number' || !Number.isFinite(a.widthFraction)
        || typeof a.heightFraction !== 'number' || !Number.isFinite(a.heightFraction)
        || typeof a.insetXFraction !== 'number' || !Number.isFinite(a.insetXFraction)
        || typeof a.insetYFraction !== 'number' || !Number.isFinite(a.insetYFraction)
        || typeof a.count !== 'number' || !Number.isSafeInteger(a.count) || a.count < 1) return null;
      scaleAnchors.push({
        widthFraction: a.widthFraction,
        heightFraction: a.heightFraction,
        insetXFraction: a.insetXFraction,
        insetYFraction: a.insetYFraction,
        count: a.count,
      });
    }
    templates.push({
      id: t.id,
      corner: t.corner as BrandMarkCorner,
      witnesses: t.witnesses,
      members: t.members,
      patchRgba,
      patchInk,
      sample: { width: sampleRec.width, height: sampleRec.height, rgba: sampleRgba },
      scaleAnchors,
    });
  }
  let overlayTemplates: RepeatedOverlayTemplate[] | undefined;
  if (r.overlayTemplates !== undefined) {
    if (!Array.isArray(r.overlayTemplates)) return null;
    overlayTemplates = [];
    for (const item of r.overlayTemplates) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
      const o = item as Record<string, unknown>;
      if (typeof o.id !== 'string' || o.space !== 'frame'
        || typeof o.witnesses !== 'number' || !Number.isSafeInteger(o.witnesses) || o.witnesses < 1
        || typeof o.members !== 'number' || !Number.isSafeInteger(o.members) || o.members < 1
        || typeof o.patchWidth !== 'number' || !Number.isSafeInteger(o.patchWidth) || o.patchWidth < 1
        || typeof o.patchHeight !== 'number' || !Number.isSafeInteger(o.patchHeight) || o.patchHeight < 1
        || !o.boxFraction || typeof o.boxFraction !== 'object' || Array.isArray(o.boxFraction)) return null;
      const bf = o.boxFraction as Record<string, unknown>;
      if (typeof bf.x !== 'number' || !Number.isFinite(bf.x)
        || typeof bf.y !== 'number' || !Number.isFinite(bf.y)
        || typeof bf.width !== 'number' || !Number.isFinite(bf.width)
        || typeof bf.height !== 'number' || !Number.isFinite(bf.height)) return null;
      const cells = o.patchWidth * o.patchHeight;
      const patchRgba = decodeBase64Bytes(o.patchRgbaBase64, cells * 4);
      const patchMask = decodeBase64Bytes(o.patchMaskBase64, cells);
      if (!patchRgba || !patchMask) return null;
      overlayTemplates.push({
        id: o.id,
        space: 'frame',
        witnesses: o.witnesses,
        members: o.members,
        boxFraction: { x: bf.x, y: bf.y, width: bf.width, height: bf.height },
        patchWidth: o.patchWidth,
        patchHeight: o.patchHeight,
        patchRgba,
        patchMask,
      });
    }
  }
  return {
    photos: r.photos,
    ...(typeof r.distinctPhotos === 'number' ? { distinctPhotos: r.distinctPhotos } : {}),
    ...(typeof r.unreadablePhotos === 'number' && r.unreadablePhotos > 0 ? { unreadablePhotos: r.unreadablePhotos } : {}),
    templates,
    ...(overlayTemplates?.length ? { overlayTemplates } : {}),
  };
}

/** Formats an enlargement factor above 1.0x for card badges (for example, `1.2x` or `1.03x`). */
export function formatEnlargementFactor(enlargement: number): string {
  if (!Number.isFinite(enlargement) || enlargement <= 1.000001) return '1.0x';
  return enlargement < 1.05 ? `${enlargement.toFixed(2)}x` : `${enlargement.toFixed(1)}x`;
}

export interface MethodResultCardNotes {
  readonly enlargement: number | null;
  readonly enlargementLabel: string | null;
  readonly marginAdjusted: boolean;
  readonly effectiveMargin: number | null;
  readonly marginTextLeftOut: boolean;
  readonly markAction: 'kept' | 'removed' | 'replaced' | 'not-checked' | null;
  readonly markNotCheckedReason: LocalMethodMarkNotCheckedReason | null;
}

/** Extracts display-ready enlargement, native-size margin, margin-text, and logo-treatment facts from a method receipt. */
export function describeMethodResultNotes(derived: LocalMethodDerivedSummary | undefined): MethodResultCardNotes {
  const enlargement = typeof derived?.enlargement === 'number' && derived.enlargement > 1.000001 ? derived.enlargement : null;
  const markAction = derived?.markAction && derived.markAction !== 'none' ? derived.markAction : null;
  const markNotCheckedReason = derived?.markNotCheckedReason
    ?? (markAction === 'not-checked' ? 'too-few-photos' : null);
  return {
    enlargement,
    enlargementLabel: enlargement ? formatEnlargementFactor(enlargement) : null,
    marginAdjusted: derived?.marginAdjusted === true,
    effectiveMargin: typeof derived?.effectiveMargin === 'number' ? derived.effectiveMargin : null,
    marginTextLeftOut: derived?.marginTextLeftOut === true,
    markAction,
    markNotCheckedReason,
  };
}

/** Updates a look version's optional logo, enlargement, small-photo, and margin-text fields and recomputes its content digest. */
export async function withLookPresentation(
  version: GeneralImageMethodVersion,
  options: {
    readonly logos?: GeneralImageMethodLogos | null;
    readonly maxEnlargement?: number | null;
    readonly whenTooSmall?: GeneralImageMethodWhenTooSmall | null;
    readonly keepSizeMinFill?: number | null;
    readonly marginText?: GeneralImageMethodMarginText | null;
  },
): Promise<GeneralImageMethodVersion> {
  if (version.definition.schema !== 'general-image-method-v6') {
    throw new Error('Only general-image-method-v6 looks support on-device presentation options.');
  }
  const {
    logos: prevLogos,
    maxEnlargement: prevMax,
    whenTooSmall: prevSmall,
    keepSizeMinFill: prevKeepSizeMinFill,
    marginText: prevMarginText,
    ...artifactBase
  } = version.definition.artifact;
  const nextLogos = options.logos === undefined ? prevLogos : options.logos ?? undefined;
  const nextMax = options.maxEnlargement === undefined ? prevMax : options.maxEnlargement ?? undefined;
  const nextSmall = options.whenTooSmall === undefined ? prevSmall : options.whenTooSmall ?? undefined;
  const nextKeepSizeMinFill = options.keepSizeMinFill !== undefined
    ? options.keepSizeMinFill ?? undefined
    : nextSmall === 'keep-size'
      ? (prevKeepSizeMinFill ?? KEEP_SIZE_MIN_FILL)
      : undefined;
  const nextMarginText = options.marginText === undefined ? prevMarginText : options.marginText ?? undefined;
  const definition = parseStoredGeneralImageMethodDefinition({
    ...version.definition,
    artifact: {
      ...artifactBase,
      ...(nextLogos !== undefined ? { logos: nextLogos } : {}),
      ...(nextMax !== undefined ? { maxEnlargement: nextMax } : {}),
      ...(nextSmall !== undefined ? { whenTooSmall: nextSmall } : {}),
      ...(nextKeepSizeMinFill !== undefined ? { keepSizeMinFill: nextKeepSizeMinFill } : {}),
      ...(nextMarginText !== undefined ? { marginText: nextMarginText } : {}),
    },
  });
  if (!definition) throw new Error('The updated look settings are invalid.');
  const contentDigest = await digestGeneralImageMethodDefinition(definition);
  const updated = parseStoredGeneralImageMethodVersion({ ...version, contentDigest, definition });
  if (!updated) throw new Error('The updated look version could not be validated.');
  return updated;
}
