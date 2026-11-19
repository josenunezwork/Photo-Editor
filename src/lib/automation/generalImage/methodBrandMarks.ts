import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import {
  BRAND_MARK_LEARN_MAX_EDGE,
  BRAND_MARK_PATCH,
  BRAND_MARK_RULES,
  createBrandMarkLearner,
  detectEdgeTextOrMarks,
  detectOverlayText,
  downscaleForBrandMarkLearning,
  findBrandMark,
  findRenderedDetachedIslands,
  findRepeatedOverlay,
  learnBrandMarks,
  validateBrandMarkTemplatePatch,
  type BrandMarkBox,
  type BrandMarkCorner,
  type BrandMarkFinding,
  type BrandMarkLearner,
  type BrandMarkRaster,
  type BrandMarkScaleAnchor,
  type BrandMarkSet,
  type BrandMarkTemplate,
  type EdgeTextOrMarksFinding,
  type FrameEdgeSide,
  type OverlayTextFinding,
  type OverlayTextKind,
  type RenderedDetachedIslandsFinding,
  type RepeatedOverlaySpace,
  type RepeatedOverlayTemplate,
} from '@/lib/marketplace/brandMarks';
import type { LocalMethodDerivedSummary } from './methodLocalRunner';
import type { LocalMethodMarkEvidence, LocalMethodMarkNotCheckedReason } from './methodLocalSubject';
import { digestGeneralImageMethodDefinition, parseStoredGeneralImageMethodDefinition, parseStoredGeneralImageMethodVersion } from './methodProtocol';
import {
  GENERAL_IMAGE_METHOD_MARK_LIMITS,
  type GeneralImageMethodLogoCorner,
  type GeneralImageMethodLogos,
  type GeneralImageMethodReplacementMark,
  type GeneralImageMethodWhenTooSmall,
} from './methodRecipeTypes';
import type { GeneralImageMethodVersion } from './methodTypes';
import { bytesToBase64, decodeGeneralImageBytes } from './pixels';

export {
  BRAND_MARK_LEARN_MAX_EDGE,
  BRAND_MARK_PATCH,
  BRAND_MARK_RULES,
  createBrandMarkLearner,
  detectEdgeTextOrMarks,
  detectOverlayText,
  downscaleForBrandMarkLearning,
  findBrandMark,
  findRenderedDetachedIslands,
  findRepeatedOverlay,
  GENERAL_IMAGE_METHOD_MARK_LIMITS,
  learnBrandMarks,
  type BrandMarkBox,
  type BrandMarkCorner,
  type BrandMarkFinding,
  type BrandMarkLearner,
  type BrandMarkRaster,
  type BrandMarkScaleAnchor,
  type BrandMarkSet,
  type BrandMarkTemplate,
  type EdgeTextOrMarksFinding,
  type FrameEdgeSide,
  type GeneralImageMethodLogoCorner,
  type GeneralImageMethodLogos,
  type GeneralImageMethodReplacementMark,
  type GeneralImageMethodWhenTooSmall,
  type OverlayTextFinding,
  type OverlayTextKind,
  type RenderedDetachedIslandsFinding,
  type RepeatedOverlaySpace,
  type RepeatedOverlayTemplate,
};

export interface PhotoBrandMarkAnalysis {
  readonly mark: BrandMarkFinding | null;
  readonly overlayText: OverlayTextFinding | null;
}

const CORNERS: readonly BrandMarkCorner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

/**
 * Runs set-level brand-mark matching, set-level repeated-overlay verification, and single-photo overlay-text
 * detection on one decoded photo. Single-photo promo text in arbitrary colours or angles is not detected on the
 * device; the review step is the check, and an engine-written capability is the planned route.
 */
export function analyzePhotoForBrandMarks(image: BrandMarkRaster, markSet: BrandMarkSet): PhotoBrandMarkAnalysis {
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

/** Computes digest-bound per-photo brand-mark and overlay-text evidence outside the digested runner files. */
export async function buildLocalMethodMarkEvidence(
  source: BrandMarkRaster,
  markSet: BrandMarkSet | null | undefined,
  pixelDigest?: string,
): Promise<LocalMethodMarkEvidence | undefined> {
  if (!markSet) return undefined;
  const digest = pixelDigest ?? await sha256Bytes(source.rgba);
  const { mark, overlayText } = analyzePhotoForBrandMarks(source, markSet);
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
    overlayText: overlayText ? { confidence: overlayText.confidence } : null,
    ...(notCheckedReason ? { notCheckedReason } : {}),
  };
}

/** Encodes a straight-alpha RGBA8 mark into a bounded PNG payload ready to embed in `artifact.logos`. */
export async function encodeReplacementMarkPng(input: {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly corner?: GeneralImageMethodLogoCorner;
  readonly size?: number;
  readonly inset?: number;
}): Promise<GeneralImageMethodReplacementMark> {
  const { width, height, rgba } = input;
  const corner = input.corner ?? 'bottom-right';
  const size = input.size ?? GENERAL_IMAGE_METHOD_MARK_LIMITS.defaultSizeFraction;
  const inset = input.inset;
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
    || (inset !== undefined && (!Number.isFinite(inset) || inset < 0 || inset > GENERAL_IMAGE_METHOD_MARK_LIMITS.maxInsetFraction))) {
    throw new Error('Replacement mark placement settings are out of range.');
  }
  let visible = 0;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i]! >= 32) visible++;
  if (visible < 4) throw new Error('Replacement mark has too few visible pixels.');
  const pngBytes = encodeRgba8Png({ width, height, data: rgba });
  if (pngBytes.byteLength > GENERAL_IMAGE_METHOD_MARK_LIMITS.maxPngBytes) {
    throw new Error(`Replacement mark PNG exceeds the ${GENERAL_IMAGE_METHOD_MARK_LIMITS.maxPngBytes}-byte limit.`);
  }
  const sha256 = await sha256Bytes(pngBytes);
  return {
    pngBase64: bytesToBase64(pngBytes),
    sha256,
    width,
    height,
    corner,
    size,
    ...(inset !== undefined ? { inset } : {}),
  };
}

/** Converts a learned set template into a portable replacement-mark PNG for `logos: { policy: 'replace' }`. */
export async function extractBrandMarkTemplatePng(
  template: BrandMarkTemplate,
  options?: {
    readonly corner?: GeneralImageMethodLogoCorner;
    readonly size?: number;
    readonly inset?: number;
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
  }, { maxDepth: 12, maxNodes: 8000, maxStringCodeUnits: 200000, maxUtf8Bytes: 400000 });
}

export function parseBrandMarkSet(jsonText: string): BrandMarkSet {
  const parsed: unknown = JSON.parse(jsonText);
  const root = readExactDataRecord(parsed, {
    required: ['schema', 'photos', 'templates'],
    optional: ['distinctPhotos', 'unreadablePhotos', 'overlayTemplates'],
  });
  const rawTemplates = root && readDenseDataArray(root.templates, 16);
  const distinctPhotos = root && 'distinctPhotos' in root ? root.distinctPhotos : undefined;
  const unreadablePhotos = root && 'unreadablePhotos' in root ? root.unreadablePhotos : undefined;
  const rawOverlays = root && 'overlayTemplates' in root ? readDenseDataArray(root.overlayTemplates, 8) : undefined;
  if (!root || root.schema !== 'brand-mark-set-v1'
    || typeof root.photos !== 'number' || !Number.isSafeInteger(root.photos) || root.photos < 0 || root.photos > 100_000
    || (distinctPhotos !== undefined && (typeof distinctPhotos !== 'number' || !Number.isSafeInteger(distinctPhotos) || distinctPhotos < 0 || distinctPhotos > root.photos))
    || (unreadablePhotos !== undefined && (typeof unreadablePhotos !== 'number' || !Number.isSafeInteger(unreadablePhotos) || unreadablePhotos < 0 || unreadablePhotos > 100_000))
    || ('overlayTemplates' in root && !rawOverlays)
    || !rawTemplates) {
    throw new Error('Invalid brand-mark set file.');
  }
  const patchPixels = BRAND_MARK_PATCH.width * BRAND_MARK_PATCH.height;
  const templates: BrandMarkTemplate[] = [];
  for (const item of rawTemplates) {
    const t = readExactDataRecord(item, {
      required: ['id', 'corner', 'witnesses', 'members', 'patchRgbaBase64', 'patchInkBase64', 'sample', 'scaleAnchors'],
    });
    const sampleRec = t && readExactDataRecord(t.sample, { required: ['width', 'height', 'rgbaBase64'] });
    const anchors = t && readDenseDataArray(t.scaleAnchors, 32);
    if (!t || !sampleRec || typeof t.id !== 'string' || t.id.length < 1 || t.id.length > 80
      || !CORNERS.includes(t.corner as BrandMarkCorner)
      || typeof t.witnesses !== 'number' || !Number.isSafeInteger(t.witnesses) || t.witnesses < 0 || t.witnesses > 100_000
      || typeof t.members !== 'number' || !Number.isSafeInteger(t.members) || t.members < t.witnesses || t.members > 100_000
      || typeof t.patchRgbaBase64 !== 'string' || typeof t.patchInkBase64 !== 'string'
      || typeof sampleRec.width !== 'number' || !Number.isSafeInteger(sampleRec.width) || sampleRec.width < 16 || sampleRec.width > 1024
      || typeof sampleRec.height !== 'number' || !Number.isSafeInteger(sampleRec.height) || sampleRec.height < 8 || sampleRec.height > 512
      || sampleRec.width * sampleRec.height > 262_144
      || typeof sampleRec.rgbaBase64 !== 'string'
      || !anchors?.length) {
      throw new Error('Invalid brand-mark template entry.');
    }
    const patchRgba = decodeGeneralImageBytes(t.patchRgbaBase64, patchPixels * 4);
    const patchInk = decodeGeneralImageBytes(t.patchInkBase64, patchPixels);
    const sampleRgba = decodeGeneralImageBytes(sampleRec.rgbaBase64, sampleRec.width * sampleRec.height * 4);
    if (!patchRgba || !patchInk || !sampleRgba) throw new Error('Invalid brand-mark template raster.');
    if (!validateBrandMarkTemplatePatch(patchRgba, patchInk).ok) {
      throw new Error('Invalid brand-mark template patch.');
    }
    const scaleAnchors: BrandMarkScaleAnchor[] = [];
    for (const rawAnchor of anchors) {
      const a = readExactDataRecord(rawAnchor, {
        required: ['widthFraction', 'heightFraction', 'insetXFraction', 'insetYFraction', 'count'],
      });
      if (!a || typeof a.widthFraction !== 'number' || typeof a.heightFraction !== 'number'
        || typeof a.insetXFraction !== 'number' || typeof a.insetYFraction !== 'number'
        || typeof a.count !== 'number' || !Number.isSafeInteger(a.count) || a.count < 1 || a.count > 100_000
        || !Number.isFinite(a.widthFraction) || !Number.isFinite(a.heightFraction)
        || !Number.isFinite(a.insetXFraction) || !Number.isFinite(a.insetYFraction)
        || a.widthFraction < BRAND_MARK_RULES.minimumWidth * 0.5 || a.widthFraction > 0.40
        || a.heightFraction < BRAND_MARK_RULES.minimumHeight * 0.5 || a.heightFraction > 0.20
        || a.widthFraction * a.heightFraction > 0.10
        || a.insetXFraction < 0 || a.insetXFraction > 0.12
        || a.insetYFraction < 0 || a.insetYFraction > 0.12
        || a.insetXFraction + a.widthFraction > 1.01 || a.insetYFraction + a.heightFraction > 1.01) {
        throw new Error('Invalid brand-mark scale anchor.');
      }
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
      // Never trust witness counts from an external file: supplied templates are verified per photo at run time.
      witnesses: 0,
      members: 0,
      patchRgba,
      patchInk,
      scaleAnchors,
      sample: { width: sampleRec.width, height: sampleRec.height, rgba: sampleRgba },
    });
  }
  const overlayTemplates: RepeatedOverlayTemplate[] = [];
  if (rawOverlays) {
    for (const rawOverlay of rawOverlays) {
      const o = readExactDataRecord(rawOverlay, {
        required: ['id', 'space', 'witnesses', 'members', 'boxFraction', 'patchWidth', 'patchHeight', 'patchRgbaBase64', 'patchMaskBase64'],
      });
      const bf = o && readExactDataRecord(o.boxFraction, { required: ['x', 'y', 'width', 'height'] });
      if (!o || !bf || typeof o.id !== 'string' || o.id.length < 1 || o.id.length > 80
        || (o.space !== 'frame' && o.space !== 'product-bbox')
        || typeof o.witnesses !== 'number' || !Number.isSafeInteger(o.witnesses) || o.witnesses < 0 || o.witnesses > 100_000
        || typeof o.members !== 'number' || !Number.isSafeInteger(o.members) || o.members < o.witnesses || o.members > 100_000
        || typeof o.patchWidth !== 'number' || !Number.isSafeInteger(o.patchWidth) || o.patchWidth < 4 || o.patchWidth > 96
        || typeof o.patchHeight !== 'number' || !Number.isSafeInteger(o.patchHeight) || o.patchHeight < 3 || o.patchHeight > 96
        || typeof bf.x !== 'number' || typeof bf.y !== 'number' || typeof bf.width !== 'number' || typeof bf.height !== 'number'
        || !Number.isFinite(bf.x) || !Number.isFinite(bf.y) || !Number.isFinite(bf.width) || !Number.isFinite(bf.height)
        || bf.x < 0 || bf.y < 0 || bf.width <= 0 || bf.height <= 0 || bf.x + bf.width > 1.01 || bf.y + bf.height > 1.01
        || typeof o.patchRgbaBase64 !== 'string' || typeof o.patchMaskBase64 !== 'string') {
        throw new Error('Invalid repeated-overlay template entry.');
      }
      const patchRgba = decodeGeneralImageBytes(o.patchRgbaBase64, o.patchWidth * o.patchHeight * 4);
      const patchMask = decodeGeneralImageBytes(o.patchMaskBase64, o.patchWidth * o.patchHeight);
      if (!patchRgba || !patchMask) throw new Error('Invalid repeated-overlay template raster.');
      overlayTemplates.push({
        id: o.id,
        space: o.space as RepeatedOverlaySpace,
        witnesses: 0,
        members: 0,
        boxFraction: { x: bf.x, y: bf.y, width: bf.width, height: bf.height },
        patchWidth: o.patchWidth,
        patchHeight: o.patchHeight,
        patchRgba,
        patchMask,
      });
    }
  }
  return {
    photos: root.photos,
    ...(distinctPhotos !== undefined ? { distinctPhotos } : {}),
    ...(unreadablePhotos !== undefined && unreadablePhotos > 0 ? { unreadablePhotos } : {}),
    ...(overlayTemplates.length ? { overlayTemplates } : {}),
    templates,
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
  readonly markAction: 'kept' | 'removed' | 'replaced' | 'not-checked' | null;
  readonly markNotCheckedReason: LocalMethodMarkNotCheckedReason | null;
}

/** Extracts display-ready enlargement, native-size margin, and logo-treatment facts from a method receipt. */
export function describeMethodResultNotes(derived: LocalMethodDerivedSummary | undefined): MethodResultCardNotes {
  const enlargement = typeof derived?.enlargement === 'number' && derived.enlargement > 1.000001 ? derived.enlargement : null;
  const markAction = derived?.markAction && derived.markAction !== 'none' ? derived.markAction : null;
  const markNotCheckedReason = markAction === 'not-checked' ? (derived?.markNotCheckedReason ?? 'too-few-photos') : null;
  return {
    enlargement,
    enlargementLabel: enlargement ? formatEnlargementFactor(enlargement) : null,
    marginAdjusted: derived?.marginAdjusted === true,
    effectiveMargin: typeof derived?.effectiveMargin === 'number' ? derived.effectiveMargin : null,
    markAction,
    markNotCheckedReason,
  };
}

/** Updates a look version's optional logo, enlargement, and small-photo fields and recomputes its content digest. */
export async function withLookPresentation(
  version: GeneralImageMethodVersion,
  options: {
    readonly logos?: GeneralImageMethodLogos | null;
    readonly maxEnlargement?: number | null;
    readonly whenTooSmall?: GeneralImageMethodWhenTooSmall | null;
  },
): Promise<GeneralImageMethodVersion> {
  if (version.definition.schema !== 'general-image-method-v6') {
    throw new Error('Only general-image-method-v6 looks support on-device presentation options.');
  }
  const { logos: prevLogos, maxEnlargement: prevMax, whenTooSmall: prevSmall, ...artifactBase } = version.definition.artifact;
  const nextLogos = options.logos === undefined ? prevLogos : options.logos ?? undefined;
  const nextMax = options.maxEnlargement === undefined ? prevMax : options.maxEnlargement ?? undefined;
  const nextSmall = options.whenTooSmall === undefined ? prevSmall : options.whenTooSmall ?? undefined;
  const definition = parseStoredGeneralImageMethodDefinition({
    ...version.definition,
    artifact: {
      ...artifactBase,
      ...(nextLogos !== undefined ? { logos: nextLogos } : {}),
      ...(nextMax !== undefined ? { maxEnlargement: nextMax } : {}),
      ...(nextSmall !== undefined ? { whenTooSmall: nextSmall } : {}),
    },
  });
  if (!definition) throw new Error('The updated look settings are invalid.');
  const contentDigest = await digestGeneralImageMethodDefinition(definition);
  const updated = parseStoredGeneralImageMethodVersion({ ...version, contentDigest, definition });
  if (!updated) throw new Error('The updated look version could not be validated.');
  return updated;
}
