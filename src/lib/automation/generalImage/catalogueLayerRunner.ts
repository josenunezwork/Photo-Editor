import type { QuadCorners } from '@/lib/homography';
import { layerSourceVerificationMatte } from './sources/layerSourceComposite';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { PERSON_MATTE_HOLD_SHARE_V1, personMatteShareV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
import { proposeDetachedCornerMarks, type BrandMarkBox, type BrandMarkCorner, type BrandMarkFinding } from '@/lib/marketplace/brandMarks';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import type {
  Doubt,
  LayerProgram,
  LayerRenderCache,
  LayerRenderCacheEntry,
  MatteExpr,
  MatteGrid,
  PartAtlas,
  PartId,
  PartRef,
  PixelRect,
  Raster,
  RenderTarget,
  ResolvedMatte,
  Rgb,
  RgbCrop,
  Source,
  Verdict,
} from './layerProgramTypes';
import { executeLayerProgram, createLayerRenderCache, planLayerReframeFrame } from './layerProgramRunner';
import { DEFAULT_MATTE_BAND_PX, extractMatteCrop, resolveMatte as resolveL1Matte } from './matteExpr';
import { admitBrandMarkInk, brandMarkAnchorBox, brandMarkInkCorners, brandMarkInkLayer, brandMarkStampLayer, detectCornerBrandMark, fitBrandMarkToSlot,
  prepareBrandMark, retainedBrandMarkBox, type DetectedBrandMark } from './logoPlacement';
import { BRAND_MARK_ASPECT_MISMATCH_COPY } from './logoPlacementCopy';
import { runSourceWithContext } from './sources/runSource';
import { SourceUnavailableError, type AssetMarkReplaceContext, type SourceExecutionContext } from './sources/types';
import { inspectCredentialSafePlainPngBase64 } from './methodRecipeProtocol';
import { deriveChecks, normRectToPixelRect, sampleResolvedMatteBuffer } from './measuredVerification';
import { rankCrops } from './criticCoverageKernel';
import {
  createBrandMarkLearner,
  downscaleForBrandMarkLearning,
  findBrandMark,
  type BrandMarkSet,
} from './methodBrandMarks';
import { GENERAL_IMAGE_LIMITS } from './types';
import { localMethodWorkingSource, SUBJECT_MATTE_ADMISSION, subjectMaskOverlap } from './methodLocalSubject';
import type { MethodEscalationPlan } from './methodEscalation';
import { encodeGeneralImagePixels } from './pixels';
import { releaseGeneralImagePixelStringCache } from './pixelStringCache';
import { buildTier0SceneModel } from './sceneModelBuilder';
import {
  compileRoleProgramToLayerProgram,
  digestRoleProgram,
  partToSymbolicRole,
} from './roleProgram';
import {
  detectCatalogueOutliers,
  measureCataloguePhoto,
  measureSourceExposureLog2,
  planCatalogueOutlierEscalation,
  summarizeCatalogueSet,
  type CataloguePlacedMarkMeasurement,
} from './catalogueSetSummary';
import { ROLE_PROGRAM_SCHEMA } from './roleProgramTypes';
import type {
  CatalogueOutlier,
  CataloguePhotoRunResult,
  CatalogueSetSummary,
  LayerProgramCataloguePorts,
  RoleMatteExpr,
  RoleProgram,
  RoleProgramParameters,
  RoleProgramReplacementAsset,
  RoleProgramRuntimeTier,
} from './roleProgramTypes';

/** What one catalogue render produced at each stage boundary of `pre` -> `reframe` -> `post`. */
export interface CatalogueRenderStages {
  readonly raster: Raster;
  /** Source-grid raster after `pre`, before the reframe (null without a reframe). */
  readonly preReframe: Raster | null;
  /** Output-grid raster after the reframe, before `post` (null without a reframe). */
  readonly postReframe: Raster | null;
  /** The output-grid atlas the `post` layers were resolved on (null without `post` layers). */
  readonly postAtlas: PartAtlas | null;
}

/** Catalogue ports that can also report stage snapshots, so compound project methods can be checked per stage. */
export type StagedCataloguePorts = LayerProgramCataloguePorts & {
  readonly renderStages?: (...args: Parameters<LayerProgramCataloguePorts['render']>) => Promise<CatalogueRenderStages>;
};

/** A run result; `outsideMatteStageDeltas` is present only for strict compound project methods. */
export type RoleProgramPhotoRunResult = CataloguePhotoRunResult & {
  readonly outsideMatteStageDeltas?: Readonly<{ pre: number; post: number }>;
  /**
   * The subject exposure (log2) each set-median tone layer leaves, predicted from the measured source exposure plus
   * the move the layer was compiled with (capped by its `maxExposureEv`). Judged at the layer, so later recorded
   * brightness steps do not count against it. Absent when the run had no set median or the source was unmeasured.
   */
  readonly toneSyncExposureLog2?: readonly number[];
};

/** Re-export L2's `LayerRenderCache` factory with an ergonomic class wrapper for existing callers. */
export class InMemoryLayerRenderCache implements LayerRenderCache {
  private readonly inner: LayerRenderCache;

  constructor(maxEntries = 64) {
    this.inner = createLayerRenderCache(maxEntries);
  }

  get(parentDigest: string, layerHash: string): LayerRenderCacheEntry | null {
    return this.inner.get(parentDigest, layerHash);
  }

  set(parentDigest: string, layerHash: string, entry: LayerRenderCacheEntry): void {
    this.inner.set(parentDigest, layerHash, entry);
  }
}

function resolveCatalogueMatte(
  where: MatteExpr,
  protect: MatteExpr | undefined,
  atlas: PartAtlas,
  grid: MatteGrid,
): ResolvedMatte {
  // When working and native grids coincide, resolve both targets through native-roi so
  // preview and native-keep share identical crop ROIs, surround rings, and donor windows.
  const effectiveGrid: MatteGrid = grid === 'working'
    && atlas.workingSize.width === atlas.nativeSize.width
    && atlas.workingSize.height === atlas.nativeSize.height
    ? 'native-roi'
    : grid;
  const matte = resolveL1Matte(where, protect, atlas, effectiveGrid);
  const expectedRoiLen = matte.roi.width * matte.roi.height;
  if (matte.alpha.length === expectedRoiLen && matte.band.length === expectedRoiLen) {
    return matte;
  }
  const gridSize = grid === 'working' ? atlas.workingSize : atlas.nativeSize;
  if (matte.roi.width === 0 || matte.roi.height === 0) {
    return Object.freeze({
      roi: Object.freeze({ x: 0, y: 0, width: 0, height: 0 }),
      alpha: new Uint8Array(0),
      band: new Uint8Array(0),
      reliable: matte.reliable,
    });
  }
  const pad = Math.max(DEFAULT_MATTE_BAND_PX, 12);
  const x0 = Math.max(0, matte.roi.x - pad);
  const y0 = Math.max(0, matte.roi.y - pad);
  const x1 = Math.min(gridSize.width, matte.roi.x + matte.roi.width + pad);
  const y1 = Math.min(gridSize.height, matte.roi.y + matte.roi.height + pad);
  const paddedRoi = Object.freeze({ x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) });
  const cropped = extractMatteCrop(matte, gridSize, paddedRoi);
  return Object.freeze({
    roi: paddedRoi,
    alpha: cropped.alpha,
    band: cropped.band,
    reliable: matte.reliable,
    edge: matte.edge,
  });
}

function buildBrandMarkSlotMask(size: Size, asset: RoleProgramReplacementAsset): Uint8Array {
  const mask = new Uint8Array(size.width * size.height);
  const shortEdge = Math.min(size.width, size.height);
  const targetW = Math.max(1, Math.min(size.width, Math.round(shortEdge * asset.size)));
  const aspect = asset.width > 0 && asset.height > 0 ? asset.height / asset.width : 1;
  const targetH = Math.max(1, Math.min(size.height, Math.round(targetW * aspect)));
  const insetPxX = Math.round(size.width * asset.insetX);
  const insetPxY = Math.round(size.height * asset.insetY);
  const left = asset.corner === 'top-left' || asset.corner === 'bottom-left'
    ? insetPxX
    : size.width - insetPxX - targetW;
  const top = asset.corner === 'top-left' || asset.corner === 'top-right'
    ? insetPxY
    : size.height - insetPxY - targetH;
  const x0 = Math.max(0, Math.min(size.width, left));
  const y0 = Math.max(0, Math.min(size.height, top));
  const x1 = Math.max(x0, Math.min(size.width, x0 + targetW));
  const y1 = Math.max(y0, Math.min(size.height, y0 + targetH));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      mask[y * size.width + x] = 255;
    }
  }
  return mask;
}

async function decodeReplacementAssetRgba(asset: RoleProgramReplacementAsset): Promise<RgbaImage | null> {
  if (!asset.pngBase64) return null;
  const plainPng = inspectCredentialSafePlainPngBase64(asset.pngBase64);
  if (!plainPng) return null;
  try {
    const decoded = await decodePngPixels(plainPng.bytes);
    if (!decoded || decoded.width <= 0 || decoded.height <= 0) return null;
    return {
      width: decoded.width,
      height: decoded.height,
      data: new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength),
    };
  } catch {
    return null;
  }
}

async function runCatalogueSource(
  source: Source,
  rgbCrop: RgbCrop,
  alpha: Uint8Array,
  ring: Uint8Array,
  resolveAsset?: SourceExecutionContext['resolveAsset'],
  strictAssetPlacement = false,
  markReplace?: AssetMarkReplaceContext,
  fullPhoto?: RgbaImage,
): Promise<RgbCrop> {
  if ('generative' in source) {
    throw new Error('Device-local catalogue runner refuses generative sources.');
  }
  return await runSourceWithContext(source, rgbCrop, alpha, ring, {
    resolveAsset,
    catalogueRevision: ROLE_PROGRAM_SCHEMA,
    strictAssetPlacement,
    ...(fullPhoto ? { fullPhoto } : {}),
    ...(markReplace ? { markReplace } : {}),
  });
}

function catalogueWhereNamesPart(where: MatteExpr, partId: string): boolean {
  if ('part' in where) return where.part === partId;
  if ('union' in where) return where.union.some(child => catalogueWhereNamesPart(child, partId));
  if ('intersect' in where) return where.intersect.some(child => catalogueWhereNamesPart(child, partId));
  if ('minus' in where) return catalogueWhereNamesPart(where.minus[0], partId);
  return false;
}

function isCatalogueMarkPart(partId: string, atlas: PartAtlas): boolean {
  if (partId === 'corner-marks' || partId === 'learned-brand-marks' || partId.startsWith('corner-mark-')) return true;
  const meta = atlas.getPartMeta?.({ part: partId });
  return Boolean(meta?.reliable && ['mark', 'logo', 'label', 'text'].includes(meta.kind));
}

function resolveCatalogueMarkReplaceContext(
  source: Source,
  rgbCrop: RgbCrop,
  alpha: Uint8Array,
  stage: Parameters<import('./layerProgramTypes').RunSourceFn>[4],
  detectedBrandMark?: CatalogueBrandMark,
): AssetMarkReplaceContext | undefined {
  if (!('asset' in source) || source.fit !== 'contain' || !stage?.atlas) return undefined;
  const { atlas, grid, raster, priorRemovalWheres = [] } = stage;
  const pixelCount = rgbCrop.width * rgbCrop.height;
  const oldMarkAlpha = new Uint8Array(pixelCount);
  const activeParts: string[] = [];

  for (const partId of atlas.listParts()) {
    if (!isCatalogueMarkPart(partId, atlas)) continue;
    if (priorRemovalWheres.some(where => catalogueWhereNamesPart(where, partId))) continue;
    const mask = atlas.getMarkCore?.({ part: partId }, grid, rgbCrop.roi)
      ?? atlas.getMask({ part: partId }, grid, rgbCrop.roi);
    if (!mask || mask.length !== pixelCount) continue;
    let overlaps = false;
    for (let i = 0; i < pixelCount; i++) {
      if (mask[i]! > 0 && alpha[i]! > 0) {
        oldMarkAlpha[i] = 255;
        overlaps = true;
      }
    }
    if (overlaps) activeParts.push(partId);
  }

  let placementCorners: QuadCorners | undefined;
  const detectedAlreadyRemoved = detectedBrandMark
    ? priorRemovalWheres.some(where =>
        catalogueWhereNamesPart(where, 'corner-marks')
        || catalogueWhereNamesPart(where, 'learned-brand-marks')
        || catalogueWhereNamesPart(where, `corner-mark-${detectedBrandMark.corner}`))
    : true;
  if (
    detectedBrandMark
    && !detectedAlreadyRemoved
    && detectedBrandMark.grid.width === raster.width
    && detectedBrandMark.grid.height === raster.height
  ) {
    const { box, ink, corners } = detectedBrandMark;
    let detectedOverlaps = false;
    for (let y = 0; y < box.height; y++) {
      const cy = box.y + y - rgbCrop.roi.y;
      if (cy < 0 || cy >= rgbCrop.height) continue;
      for (let x = 0; x < box.width; x++) {
        if (!ink[y * box.width + x]) continue;
        const cx = box.x + x - rgbCrop.roi.x;
        if (cx < 0 || cx >= rgbCrop.width) continue;
        const idx = cy * rgbCrop.width + cx;
        if (alpha[idx]! > 0) {
          oldMarkAlpha[idx] = 255;
          detectedOverlaps = true;
        }
      }
    }
    if (detectedOverlaps) {
      const shifted: QuadCorners = [
        { x: corners[0].x - rgbCrop.roi.x, y: corners[0].y - rgbCrop.roi.y },
        { x: corners[1].x - rgbCrop.roi.x, y: corners[1].y - rgbCrop.roi.y },
        { x: corners[2].x - rgbCrop.roi.x, y: corners[2].y - rgbCrop.roi.y },
        { x: corners[3].x - rgbCrop.roi.x, y: corners[3].y - rgbCrop.roi.y },
      ];
      if (shifted.every(p => p.x >= 0 && p.x <= rgbCrop.width && p.y >= 0 && p.y <= rgbCrop.height)) {
        placementCorners = shifted;
      }
    }
  }

  if (!oldMarkAlpha.some(Boolean)) return undefined;

  const subjectMask = atlas.getMask({ part: 'subject' }, grid, rgbCrop.roi);
  const protectedMask = subjectMask && subjectMask.length === pixelCount && subjectMask.some(Boolean)
    ? subjectMask
    : undefined;
  const personRaw = atlas.getMask({ part: 'person' }, grid, rgbCrop.roi);
  const personMask = personRaw && personRaw.length === pixelCount && personRaw.some(Boolean)
    ? personRaw
    : undefined;

  const resolveNativeOldMark = activeParts.length > 0
    ? (output: Size, roi: PixelRect): Uint8Array | null => {
        if (atlas.nativeSize.width !== output.width || atlas.nativeSize.height !== output.height) return null;
        const out = new Uint8Array(roi.width * roi.height);
        for (const partId of activeParts) {
          const mask = atlas.getMarkCore?.({ part: partId }, 'native-roi', roi)
            ?? atlas.getMask({ part: partId }, 'native-roi', roi);
          if (!mask || mask.length !== out.length) continue;
          for (let i = 0; i < out.length; i++) if (mask[i]! > 0) out[i] = 255;
        }
        return out;
      }
    : undefined;

  return {
    oldMarkAlpha,
    ...(protectedMask ? { protectedMask } : {}),
    ...(personMask ? { personMask } : {}),
    ...(placementCorners ? { placementCorners } : {}),
    localMethod: 'donor',
    allowCleanPlateEscalation: false,
    ...(resolveNativeOldMark ? { resolveNativeOldMark } : {}),
  };
}

function sliceMask(mask: Uint8Array, width: number, roi: PixelRect): Uint8Array {
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) {
    const srcOffset = (roi.y + y) * width + roi.x;
    out.set(mask.subarray(srcOffset, srcOffset + roi.width), y * roi.width);
  }
  return out;
}

type CatalogueBrandMark = DetectedBrandMark & { readonly corner: BrandMarkCorner };
type CatalogueAtlas = PartAtlas & {
  readonly __brandMarkSlot?: BrandMarkBox;
  readonly __detectedBrandMark?: CatalogueBrandMark;
  readonly __sourceRaster?: Raster;
  readonly __replacementAsset?: RoleProgramReplacementAsset;
  readonly __preparedBrandMark?: RgbaImage;
};

function bindCatalogueBrandMark(
  source: Raster, asset: RoleProgramReplacementAsset, learned: BrandMarkFinding | null | undefined,
): CatalogueBrandMark | undefined {
  if (learned) {
    if (!learned.onPlainBackground || learned.touchesProduct || learned.hasUnexplainedInk) return undefined;
    const ink = admitBrandMarkInk(learned.box, learned.ink);
    const corners = brandMarkInkCorners(learned.box, ink);
    return corners ? { grid: source, box: learned.box, ink, corners, corner: learned.corner } : undefined;
  }
  const proposals = proposeDetachedCornerMarks({ ...source, rgba: source.data });
  const found = proposals.find(mark => mark.corner === asset.corner) ?? (proposals.length === 1 ? proposals[0] : undefined);
  if (!found) return undefined;
  const mark = detectCornerBrandMark(source, found.box, found.box, found.backgroundRgb);
  return mark ? { ...mark, corner: found.corner } : undefined;
}

function rasterizeBrandMarkSlot(size: Size, slot: BrandMarkBox): Uint8Array {
  const mask = new Uint8Array(size.width * size.height);
  for (let y = slot.y; y < slot.y + slot.height; y++) {
    mask.fill(255, y * size.width + slot.x, y * size.width + slot.x + slot.width);
  }
  return mask;
}

const CATALOGUE_WORKING_ATLAS_EDGE = 1024;
const DEFAULT_TONE_PREPASS_MAX_ATLAS_BYTES = 64 * 1024 * 1024;

function catalogueWorkingEdge(source: Pick<Raster, 'width' | 'height'>): { readonly workingEdge: number } | Record<string, never> {
  return source.width * source.height > GENERAL_IMAGE_LIMITS.maxPixels
    ? { workingEdge: CATALOGUE_WORKING_ATLAS_EDGE }
    : {};
}

interface TonePrepassEntry {
  readonly source: Raster;
  readonly sourceSha256: string;
  readonly atlas: PartAtlas | null;
  readonly atlasBytes: number;
  readonly photoExposureLog2: number | null;
  readonly strictSubject: boolean;
  readonly replacementAsset: RoleProgramReplacementAsset | undefined;
  readonly subjectMask: Uint8Array | null | undefined;
  readonly capabilityMasks: Readonly<Record<string, Uint8Array>> | undefined;
  readonly personMask: Uint8Array | null | undefined;
}

interface TonePrepassStore {
  readonly byPhotoId: Map<string, TonePrepassEntry>;
  usedAtlasBytes: number;
  readonly maxAtlasBytes: number;
}

/**
 * Module-private per-ports pre-pass cache populated only by `summarizeRoleProgramToneSet` when a batch runner opts in.
 * Keeping it private prevents callers from forging `sourceSha256` on `PhotoInput`; each entry matches by exact `Raster`
 * reference and atlas options, is deleted on first consumption, and is cleared in `finally`.
 */
const tonePrepassStores = new WeakMap<LayerProgramCataloguePorts, TonePrepassStore>();

export interface SummarizeRoleProgramToneSetOptions {
  readonly cacheOnPorts?: boolean;
  readonly strictProjectMethod?: boolean;
  readonly maxAtlasBytes?: number;
  readonly shouldCacheAtlas?: (photoId: string) => boolean;
}

/** Drops one photo's cached tone pre-pass entry from `ports` (e.g. if held before `runRoleProgramPhoto`). */
export function dropCatalogueTonePrepassEntry(ports: LayerProgramCataloguePorts, photoId: string): void {
  const store = tonePrepassStores.get(ports);
  const entry = store?.byPhotoId.get(photoId);
  if (!store || !entry) return;
  store.byPhotoId.delete(photoId);
  store.usedAtlasBytes = Math.max(0, store.usedAtlasBytes - entry.atlasBytes);
}

/** Clears every cached tone pre-pass entry associated with `ports`. */
export function clearCatalogueTonePrepassCache(ports: LayerProgramCataloguePorts): void {
  const store = tonePrepassStores.get(ports);
  if (!store) return;
  store.byPhotoId.clear();
  store.usedAtlasBytes = 0;
  tonePrepassStores.delete(ports);
}

function estimateAtlasBytes(atlas: PartAtlas): number {
  return atlas.listParts().length * atlas.workingSize.width * atlas.workingSize.height;
}

function consumeTonePrepass(ports: LayerProgramCataloguePorts, input: RunRoleProgramPhotoInput): TonePrepassEntry | null {
  const store = tonePrepassStores.get(ports);
  const entry = store?.byPhotoId.get(input.photoId);
  if (!store || !entry) return null;
  store.byPhotoId.delete(input.photoId);
  store.usedAtlasBytes = Math.max(0, store.usedAtlasBytes - entry.atlasBytes);
  if (
    entry.source !== input.source
    || (input.sourceSha256 !== undefined && input.sourceSha256 !== entry.sourceSha256)
    || entry.strictSubject !== Boolean(input.strictProjectMethod)
    || entry.replacementAsset !== input.template.replacementAsset
    || entry.subjectMask !== input.subjectMask
    || entry.capabilityMasks !== input.capabilityMasks
    || entry.personMask !== input.personMask
    || input.learnedMarkMask
    || input.learnedBrandMark
  ) {
    return null;
  }
  return entry;
}

/**
 * Builds a `PartAtlas` directly from `buildTier0SceneModel` (Tier-0 classical parts, $0, pure JS)
 * plus any set-learned brand marks, capability masks, or explicit person masks.
 */
export function buildCataloguePartAtlas(
  source: Raster,
  sourceSha256: string,
  options?: {
    readonly learnedMarkMask?: Uint8Array | null;
    readonly learnedBrandMark?: BrandMarkFinding | null;
    readonly subjectMask?: Uint8Array | null;
    readonly strictSubject?: boolean;
    readonly capabilityMasks?: Readonly<Record<string, Uint8Array>>;
    readonly personMask?: Uint8Array | null;
    readonly replacementAsset?: RoleProgramReplacementAsset;
    readonly workingEdge?: number;
    readonly preparedBrandMark?: RgbaImage | null;
    readonly originalBrandMark?: CatalogueBrandMark | null;
  },
): CatalogueAtlas {
  const analysis = options?.workingEdge === undefined ? source
    : localMethodWorkingSource({ width: source.width, height: source.height, rgba: source.data }, options.workingEdge);
  const pixels = encodeGeneralImagePixels(analysis.width, analysis.height, analysis.data);
  const scene = pixels
    ? buildTier0SceneModel({
        pixels,
        nativeSize: { width: source.width, height: source.height },
        documentRevision: `catalogue:${sourceSha256.slice(0, 12)}`,
        sourceSha256,
      })
    : null;

  const size: Size = { width: source.width, height: source.height };
  const n = size.width * size.height;
  if (options?.subjectMask && options.subjectMask.length !== n) {
    throw new Error('Subject matte dimensions do not match the source.');
  }
  const masks = new Map<PartId, { readonly mask: Uint8Array; readonly reliable: boolean }>();
  const asset = options?.replacementAsset;
  const preparedBrandMark = options?.preparedBrandMark;
  const originalBrandMark = options?.originalBrandMark;
  const detectedBrandMark = asset?.placement === 'surface-quad' && preparedBrandMark
    ? originalBrandMark === undefined ? bindCatalogueBrandMark(source, asset, options?.learnedBrandMark) : originalBrandMark ?? undefined
    : undefined;

  if (scene) {
    const productPart = scene.getPart('product') ?? scene.getPartsByKind('product')[0] ?? null;
    const productMask = productPart ? scene.resolvePartMask(productPart.name, size) : null;
    if (productMask) {
      // Scene grounding can recover a product part even when subject admission withheld its matte.
      const reliable = !productPart?.unreliable && (productPart?.confidence ?? 0) >= 0.45
        && (!options?.strictSubject || scene.getFrameFacts() !== null);
      masks.set('subject', { mask: productMask, reliable });
    }
    const backdropPart = scene.getPart('backdrop') ?? scene.getPartsByKind('backdrop')[0] ?? null;
    const backdropMask = backdropPart ? scene.resolvePartMask(backdropPart.name, size) : null;
    if (backdropMask) {
      masks.set('backdrop', { mask: backdropMask, reliable: !backdropPart?.unreliable });
    } else if (productMask) {
      const inv = new Uint8Array(n);
      for (let i = 0; i < n; i++) inv[i] = 255 - productMask[i]!;
      masks.set('backdrop', { mask: inv, reliable: masks.get('subject')?.reliable ?? false });
    }

    const shadowPart = scene.getPartsByKind('cast-shadow')[0] ?? scene.getPartsByKind('contact-shadow')[0] ?? null;
    const shadowMask = shadowPart ? scene.resolvePartMask(shadowPart.name, size) : null;
    if (shadowMask) {
      masks.set('cast-shadow', { mask: shadowMask, reliable: !shadowPart?.unreliable });
    }

    // Collect corner marks detected by Tier-0 SceneModel.
    const cornerUnion = new Uint8Array(n);
    let cornerFound = false;
    for (const [corner, repair] of scene.getCornerRepairs()) {
      const { box, grid } = repair;
      const x0 = Math.max(0, Math.floor((box.x * size.width) / grid.width));
      const y0 = Math.max(0, Math.floor((box.y * size.height) / grid.height));
      const x1 = Math.min(size.width, Math.ceil(((box.x + box.width) * size.width) / grid.width));
      const y1 = Math.min(size.height, Math.ceil(((box.y + box.height) * size.height) / grid.height));
      const single = new Uint8Array(n);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          if (detectedBrandMark?.corner === corner && originalBrandMark === undefined) {
            const { box: markBox, ink } = detectedBrandMark;
            const dx = x - markBox.x, dy = y - markBox.y;
            if (dx < 0 || dy < 0 || dx >= markBox.width || dy >= markBox.height || !ink[dy * markBox.width + dx]) continue;
          }
          const idx = y * size.width + x;
          single[idx] = 255;
          cornerUnion[idx] = 255;
          cornerFound = true;
        }
      }
      masks.set(`corner-mark-${corner}`, { mask: single, reliable: true });
    }
    if (cornerFound) {
      masks.set('corner-marks', { mask: cornerUnion, reliable: true });
    }

    const personParts = scene.getPartsByKind('person');
    if (personParts.length > 0) {
      const pUnion = new Uint8Array(n);
      for (const part of personParts) {
        const m = scene.resolvePartMask(part.name, size);
        if (!m) continue;
        for (let i = 0; i < n; i++) if (m[i]! > pUnion[i]!) pUnion[i] = m[i]!;
      }
      masks.set('person', { mask: pUnion, reliable: true });
    }
  }

  if (options?.subjectMask && options.subjectMask.length === n) {
    const subject = options.subjectMask.slice();
    const detected = masks.get('subject');
    // A supplied matte can have the right dimensions and still cut across the product.
    const reliable = !options.strictSubject || (detected?.reliable === true
      && subjectMaskOverlap(subject, detected.mask).iou >= SUBJECT_MATTE_ADMISSION.minimumClassicalOverlap);
    const backdrop = new Uint8Array(n);
    for (let i = 0; i < n; i++) backdrop[i] = 255 - subject[i]!;
    masks.set('subject', { mask: subject, reliable });
    masks.set('backdrop', { mask: backdrop, reliable });
  }
  const learnedMarkMask = asset?.placement === 'surface-quad'
    ? options?.learnedBrandMark && detectedBrandMark ? learnedMarkMaskForPhoto(source, detectedBrandMark, detectedBrandMark.ink) : null
    : options?.learnedMarkMask;
  if (learnedMarkMask?.length === n) {
    masks.set('learned-brand-marks', { mask: learnedMarkMask, reliable: true });
  }
  if (options?.personMask && options.personMask.length === n) {
    masks.set('person', { mask: options.personMask, reliable: true });
  }
  if (options?.capabilityMasks) {
    for (const [capabilityId, mask] of Object.entries(options.capabilityMasks)) {
      if (mask.length === n) masks.set(`capability:${capabilityId}`, { mask, reliable: true });
    }
  }
  let brandMarkSlot: BrandMarkBox | null = null;
  if (asset?.placement && preparedBrandMark) {
    if (asset.placement === 'canvas-anchor') {
      brandMarkSlot = brandMarkAnchorBox(size, preparedBrandMark, { ...asset, kind: 'canvas-anchor' });
    } else if (detectedBrandMark) {
      brandMarkSlot = retainedBrandMarkBox(detectedBrandMark.box, detectedBrandMark.corner, detectedBrandMark.grid, size);
    }
    if (brandMarkSlot) masks.set('brand-mark-slot', { mask: rasterizeBrandMarkSlot(size, brandMarkSlot), reliable: true });
  } else if (asset && !asset.placement) {
    masks.set('brand-mark-slot', { mask: buildBrandMarkSlotMask(size, asset), reliable: true });
  }

  const parts = [...masks.keys()];
  const picks = parts.map((_, index) => index + 1);

  return {
    ...(brandMarkSlot ? { __brandMarkSlot: brandMarkSlot } : {}),
    ...(detectedBrandMark ? { __detectedBrandMark: detectedBrandMark } : {}),
    workingSize: size,
    nativeSize: size,
    getMask(ref: PartRef, _grid: MatteGrid, roi?: PixelRect): Uint8Array | null {
      const key = 'part' in ref ? ref.part : parts[ref.pick - 1];
      if (!key) return null;
      if (key === 'full-frame') {
        return new Uint8Array(roi ? roi.width * roi.height : n).fill(255);
      }
      const entry = masks.get(key);
      if (!entry) return null;
      return roi ? sliceMask(entry.mask, size.width, roi) : entry.mask;
    },
    isReliable(ref: PartRef): boolean {
      const key = 'part' in ref ? ref.part : parts[ref.pick - 1];
      if (!key) return false;
      if (key === 'full-frame') return true;
      return masks.get(key)?.reliable ?? false;
    },
    listPicks: () => picks,
    listParts: () => parts,
  };
}

/**
 * Runtime ports wiring the LayerProgram matte resolver (`resolveMatte`), device Source registry
 * (`runSource`), renderer (`createLayerProgramRenderer`), and verification (`deriveChecks`, `rankCrops`).
 */
export function createFallbackCataloguePorts(
  tier: RoleProgramRuntimeTier = 'browser-only',
  options?: Readonly<{
    readonly resolveAsset?: (assetId: string) => Promise<RgbaImage | null> | RgbaImage | null;
  }>,
): StagedCataloguePorts {
  const resolveMatte = resolveCatalogueMatte;
  const decodedCache = new Map<string, Promise<RgbaImage | null>>();
  const resolveAssetForAtlas = (replacementAsset?: RoleProgramReplacementAsset) => async (assetId: string): Promise<RgbaImage | null> => {
    if (options?.resolveAsset) {
      const provided = await options.resolveAsset(assetId);
      if (provided) return provided;
    }
    if (replacementAsset && (assetId === replacementAsset.assetId || assetId === 'replacement-logo')) {
      const key = `${replacementAsset.assetId}:${replacementAsset.sha256}`;
      let pending = decodedCache.get(key);
      if (!pending) {
        pending = decodeReplacementAssetRgba(replacementAsset);
        decodedCache.set(key, pending);
      }
      return pending;
    }
    return null;
  };
  const runSource = (source: Source, rgbCrop: RgbCrop, alpha: Uint8Array, ring: Uint8Array) =>
    runCatalogueSource(source, rgbCrop, alpha, ring, options?.resolveAsset);

  const renderStages: NonNullable<StagedCataloguePorts['renderStages']> = async (program, atlas, cache, target, onMarkPlacement) => {
    const bound = atlas as CatalogueAtlas;
    const sourceRaster = bound.__sourceRaster;
    if (!sourceRaster) {
      throw new Error('Catalogue render requires source raster bound to atlas.');
    }
    const replacementAsset = bound.__replacementAsset;
    const boundResolveAsset = resolveAssetForAtlas(replacementAsset);
    const preparedBrandMark = bound.__preparedBrandMark;
    const detectedBrandMark = bound.__detectedBrandMark;
    let postAtlas = null as PartAtlas | null;
    const result = await executeLayerProgram({
      program, atlas, cache, target,
      ...(onMarkPlacement && replacementAsset ? { observeAssetPlacement: {
        layerId: 'place-replacement-mark',
        record: (beforeMarkPlacement, box) => {
          const { width, height } = beforeMarkPlacement;
          onMarkPlacement({ beforeMarkPlacement, placedMarkBoxes: [normRectToPixelRect(box, width, height)] });
        },
      } } : {}),
      workingSource: sourceRaster,
      nativeSource: sourceRaster,
      catalogueRevision: ROLE_PROGRAM_SCHEMA,
      resolveMatte,
      runSource: (source, rgbCrop, alpha, ring, stage) => {
        const fullPhoto = stage?.raster ?? sourceRaster;
        if (!replacementAsset?.placement || !('asset' in source) || source.asset !== replacementAsset.assetId) {
          const markReplace = resolveCatalogueMarkReplaceContext(source, rgbCrop, alpha, stage, detectedBrandMark);
          return runCatalogueSource(source, rgbCrop, alpha, ring, boundResolveAsset, false, markReplace, fullPhoto);
        }
        const slot = (stage?.atlas as CatalogueAtlas | undefined)?.__brandMarkSlot;
        if (!stage || !slot || !preparedBrandMark) throw new SourceUnavailableError('asset', 'The replacement mark has no grounded slot.');
        const p = (slot.y * stage.raster.width + slot.x) * 4;
        const background: Rgb = [stage.raster.data[p]!, stage.raster.data[p + 1]!, stage.raster.data[p + 2]!];
        const mark = replacementAsset.placement === 'surface-quad'
          ? detectedBrandMark && brandMarkInkLayer(sourceRaster, preparedBrandMark, detectedBrandMark, slot)
          : brandMarkStampLayer(preparedBrandMark, slot, background);
        if (!mark) throw new SourceUnavailableError('asset', 'The original mark could not be replaced.');
        return runCatalogueSource(source, rgbCrop, alpha, ring, id => id === source.asset ? mark : null, true, undefined, fullPhoto);
      },
      postAtlas: reframed => postAtlas = buildCataloguePartAtlas(reframed, program.sourceSha256, {
        replacementAsset, preparedBrandMark, originalBrandMark: detectedBrandMark ?? null,
        ...catalogueWorkingEdge(reframed),
      }),
    });
    if (result.aborted) throw new Error('LayerProgram render was superseded or aborted.');
    return { raster: result.raster, preReframe: result.preReframeRaster ?? null,
      postReframe: result.postReframeRaster ?? null, postAtlas };
  };
  const render: LayerProgramCataloguePorts['render'] = async (...args) => (await renderStages(...args)).raster;

  return {
    tier,
    async buildAtlas(source, sourceSha256, atlasOptions) {
      const asset = atlasOptions?.replacementAsset;
      const raw = asset?.placement ? await resolveAssetForAtlas(asset)(asset.assetId) : null;
      const preparedBrandMark = raw && prepareBrandMark(raw);
      const atlas = buildCataloguePartAtlas(source, sourceSha256, { ...atlasOptions, preparedBrandMark });
      return Object.assign(atlas, {
        __sourceRaster: source,
        ...(asset ? { __replacementAsset: asset } : {}),
        ...(preparedBrandMark ? { __preparedBrandMark: preparedBrandMark } : {}),
      });
    },
    resolveMatte,
    runSource,
    render,
    renderStages,
    deriveChecks,
    rankCrops,
  };
}

function attachSourceToAtlas(atlas: PartAtlas, source: Raster): PartAtlas {
  if ('__sourceRaster' in atlas) return atlas;
  return Object.assign(Object.create(Object.getPrototypeOf(atlas)), atlas, { __sourceRaster: source });
}

export function measureOutsideMatteDelta(
  before: Raster,
  after: Raster,
  program: LayerProgram,
  atlas: PartAtlas,
  resolveMatte: LayerProgramCataloguePorts['resolveMatte'],
): number {
  if (before.width !== after.width || before.height !== after.height || program.reframe !== null) {
    return 0;
  }
  return measureStageOutsideMatteDelta(before, after, program.pre, atlas, resolveMatte);
}

/** Largest channel change between two same-grid rasters outside the union of the given layers' mattes. */
function measureStageOutsideMatteDelta(
  before: Raster,
  after: Raster,
  layers: LayerProgram['pre'],
  atlas: PartAtlas,
  resolveMatte: LayerProgramCataloguePorts['resolveMatte'],
): number {
  const { width, height } = before;
  const n = width * height;
  const editable = new Uint8Array(n);
  for (const layer of layers) {
    const raw = resolveMatte(layer.where, layer.protect, atlas, 'working');
    const m = layer.kind === 'patch' ? layerSourceVerificationMatte(layer.source, raw) : raw;
    for (let y = m.roi.y; y < m.roi.y + m.roi.height; y++) {
      for (let x = m.roi.x; x < m.roi.x + m.roi.width; x++) {
        if (sampleResolvedMatteBuffer(m.alpha, m.roi, x, y, width, height) > 0
          || (m.admitsEdgeWrites && sampleResolvedMatteBuffer(m.band, m.roi, x, y, width, height) > 0)) {
          editable[y * width + x] = 1;
        }
      }
    }
  }
  let maxDelta = 0;
  for (let i = 0; i < n; i++) {
    if (editable[i]) continue;
    const p = i * 4;
    for (let c = 0; c < 4; c++) {
      const d = Math.abs(before.data[p + c]! - after.data[p + c]!);
      if (d > maxDelta) maxDelta = d;
    }
  }
  return maxDelta;
}

function computeEnlargementScale(template: RoleProgram, atlas: PartAtlas): number | null {
  if (!template.reframe || template.reframe.kind !== 'frame') return null;
  const subjectMask = atlas.getMask({ part: 'subject' }, 'working');
  const box = subjectMask ? alphaBoundingBox(subjectMask, atlas.workingSize, 128) : null;
  if (!box || box.width <= 0 || box.height <= 0) return null;
  const margin = template.reframe.margin ?? 0.08;
  const fill = Math.max(0.1, Math.min(1, 1 - 2 * margin));
  return fill * Math.min(template.reframe.width / box.width, template.reframe.height / box.height);
}

function learnedMarkMaskForPhoto(source: Raster, finding: Pick<BrandMarkFinding, 'box'> | null, ink?: Uint8Array): Uint8Array | null {
  if (!finding) return null;
  const { box } = finding;
  const mask = new Uint8Array(source.width * source.height);
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(source.width, Math.ceil(box.x + box.width));
  const y1 = Math.min(source.height, Math.ceil(box.y + box.height));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (!ink || ink[(y - box.y) * box.width + x - box.x]) mask[y * source.width + x] = 255;
    }
  }
  return mask;
}

export interface RunRoleProgramPhotoInput {
  readonly photoId: string;
  readonly source: Raster;
  readonly sourceSha256?: string;
  readonly template: RoleProgram;
  readonly ports?: LayerProgramCataloguePorts;
  readonly cache?: LayerRenderCache;
  readonly target?: RenderTarget;
  readonly setSummary?: CatalogueSetSummary;
  readonly parameters?: RoleProgramParameters;
  readonly learnedMarkMask?: Uint8Array | null;
  readonly learnedBrandMark?: BrandMarkFinding | null;
  readonly subjectMask?: Uint8Array | null;
  readonly capabilityMasks?: Readonly<Record<string, Uint8Array>>;
  readonly personMask?: Uint8Array | null;
  readonly strictProjectMethod?: boolean;
  /** The caller's face check (`projectPhotoPeopleV1`); `clear` lets a small atlas body-outline matte through. */
  readonly peopleChecked?: 'clear' | 'detected';
}

/**
 * Runs a single photo through a role-bound `RoleProgram` at 0 LLM tokens,
 * using the frozen `LayerProgramCataloguePorts` contracts.
 */
export async function runRoleProgramPhoto(input: RunRoleProgramPhotoInput): Promise<RoleProgramPhotoRunResult> {
  const ports: StagedCataloguePorts = input.ports ?? createFallbackCataloguePorts('browser-only');
  const cache = input.cache ?? new InMemoryLayerRenderCache();
  const target = input.target ?? 'native-keep';
  const prepass = consumeTonePrepass(ports, input);
  const sourceSha256 = prepass?.sourceSha256 ?? input.sourceSha256 ?? await sha256Bytes(input.source.data);
  const rawAtlas = prepass?.atlas ?? await ports.buildAtlas(input.source, sourceSha256, {
    learnedMarkMask: input.learnedMarkMask,
    learnedBrandMark: input.learnedBrandMark,
    subjectMask: input.subjectMask,
    capabilityMasks: input.capabilityMasks,
    personMask: input.personMask,
    replacementAsset: input.template.replacementAsset,
    ...(input.strictProjectMethod ? { strictSubject: true } : {}),
    ...catalogueWorkingEdge(input.source),
  });
  const atlas = attachSourceToAtlas(rawAtlas, input.source);
  const personMask = atlas.getMask({ part: 'person' }, 'working');
  // After the caller's face check came back clear, the atlas's own body-outline matte needs a large share to mean a
  // person (projectPhotoPeopleV1); a caller-supplied person mask and unchecked photos keep any pixel decisive.
  const personDetected = personMask !== null && (input.strictProjectMethod && input.peopleChecked === 'clear' && !input.personMask
    ? personMatteShareV1(personMask) >= PERSON_MATTE_HOLD_SHARE_V1
    : personMask.some(v => v >= (input.strictProjectMethod ? 1 : 128)));
  // Resolve the implicit protection term even when the device atlas contains no person evidence.
  if (input.strictProjectMethod && personMask === null) {
    const getMask = atlas.getMask.bind(atlas);
    const isReliable = atlas.isReliable.bind(atlas);
    const implicitPerson = (ref: PartRef) => 'part' in ref && ref.part === 'person';
    Object.assign(atlas, {
      getMask: (ref: PartRef, grid: MatteGrid, roi?: PixelRect) => {
        const size = roi ?? (grid === 'working' ? atlas.workingSize : atlas.nativeSize);
        return implicitPerson(ref) ? new Uint8Array(size.width * size.height) : getMask(ref, grid, roi);
      },
      isReliable: (ref: PartRef) => implicitPerson(ref) || isReliable(ref),
    });
  }
  const { __detectedBrandMark: mark, __preparedBrandMark: artwork } = atlas as CatalogueAtlas;
  const logoAspectMismatch = mark && artwork && fitBrandMarkToSlot(artwork, mark.corners).kind === 'aspect-mismatch';
  const subjectMask = atlas.getMask({ part: 'subject' }, 'working');
  const photoExposureLog2 = prepass?.atlas ? prepass.photoExposureLog2 : measureSourceExposureLog2(input.source, subjectMask);

  const compiled = compileRoleProgramToLayerProgram(input.template, {
    sourceSha256,
    atlas,
    tier: ports.tier,
    setSummary: input.setSummary,
    photoExposureLog2,
    parameters: input.parameters,
    ...(input.strictProjectMethod ? { strictRoleBinding: true as const } : {}),
    ...(input.strictProjectMethod && input.template.reframe?.width === 0 ? { bindRememberedGeometry: true as const } : {}),
  });

  const cornerMarksDetected = atlas.listParts().filter(id =>
    id === 'corner-marks' || id.startsWith('corner-mark') || id === 'learned-brand-marks').length;

  const moreThanOneProduct = (compiled.ambiguousRoles ?? []).includes('subject');
  const doubts: Doubt[] = [];
  let strictFrameScale: number | null = null;
  if (input.strictProjectMethod && !personDetected && compiled.program.reframe) {
    const reframe = compiled.program.reframe;
    const subject = reframe.kind === 'frame' && reframe.subject
      ? ports.resolveMatte(reframe.subject, undefined, atlas, 'native-roi') : null;
    const frame = planLayerReframeFrame(input.source, reframe, subject, 'native-keep', atlas.nativeSize);
    strictFrameScale = frame?.transform.scale ?? null;
    const maximum = input.template.reframe?.kind === 'frame' ? input.template.reframe.maxEnlargement : undefined;
    if (!frame || (reframe.kind === 'frame' && (!subject?.reliable || !subject.alpha.some(value => value >= 128)))) {
      const layerId = moreThanOneProduct && frame && reframe.kind === 'frame' && subject && !subject.reliable
        && subject.alpha.some(value => value >= 128) ? 'more-than-one-product' : 'compile';
      doubts.push({ layerId, primitive: 'composition', about: 'where', box: null, from: 'measured',
        gating: true, note: 'The saved frame could not be safely located on this photo.' });
    } else if (frame.transform.scale > (maximum ?? input.template.policies.maxEnlargement ?? 4)
      || (reframe.kind === 'upscale' && Math.max(frame.transform.output.width / atlas.nativeSize.width,
        frame.transform.output.height / atlas.nativeSize.height) > (input.template.policies.maxEnlargement ?? 4))) {
      doubts.push({ layerId: 'enlargement-limit', primitive: 'composition', about: 'what', box: null, from: 'measured',
        gating: true, note: 'The saved edit needs more enlargement than allowed.' });
    }
  }
  for (const missing of compiled.missingRequiredRoles) {
    doubts.push({
      layerId: missing === 'subject' && moreThanOneProduct ? 'more-than-one-product' : 'compile',
      primitive: 'composition',
      about: 'where',
      box: null,
      from: 'measured',
      gating: true,
      note: `Required role "${missing}" could not be grounded on this photo.`,
    });
  }
  for (const note of compiled.boxHolds ?? []) {
    doubts.push({ layerId: boxHoldLayerId(note), primitive: 'composition', about: 'where', box: null, from: 'measured', gating: true, note });
  }
  if (input.strictProjectMethod) {
    // An optional layer whose roles are simply absent is a clean no-op, unless a mark was detected on this photo
    // and still did not bind to the layer that names it.
    // A mark counts as detected for any mark part the role binder or the mark renderer recognises, or when a learned
    // brand mark was found but not rasterised into the atlas (`logos: 'remove'` methods pass no mask).
    const markDetected = Boolean(input.learnedBrandMark) || atlas.listParts().some(id => {
      const role = partToSymbolicRole(id, atlas.getPartMeta?.({ part: id })?.kind);
      return role === 'corner-marks' || role === 'learned-brand-marks' || isCatalogueMarkPart(id, atlas);
    });
    const absent = new Set(compiled.absentOptionalLayerIds ?? []);
    const cleanlySkipped = (layerId: string) => absent.has(layerId) && !(markDetected
      && [...input.template.pre, ...input.template.post].some(layer => layer.id === layerId && roleWhereNamesMark(layer.where)));
    const unavailable = [...(compiled.ambiguousRoles ?? []), ...(compiled.incompatibleParameters ?? []),
      ...compiled.skippedOptionalLayerIds.filter(layerId => !cleanlySkipped(layerId))];
    const subjectOnlyUnreliable = new Set<string>();
    for (const layer of personDetected ? [] : [...compiled.program.pre, ...compiled.program.post]) {
      const matte = ports.resolveMatte(layer.where, layer.protect, atlas, 'native-roi');
      if (!matte.reliable || !matte.alpha.some(value => value > 0)) {
        unavailable.push(layer.id);
        if (moreThanOneProduct && !matte.reliable && matte.alpha.some(value => value > 0)
          && unreliableOnlyFromSubject(layer.where, layer.protect, atlas)) {
          subjectOnlyUnreliable.add(layer.id);
        }
      }
      if (compiled.boundRoles['brand-mark-slot'] === 'full-frame') unavailable.push('brand-mark-slot');
    }
    for (const item of new Set(unavailable)) {
      const layerId = moreThanOneProduct && (item === 'subject' || subjectOnlyUnreliable.has(item))
        ? 'more-than-one-product' : 'compile';
      doubts.push({ layerId, primitive: 'composition', about: 'where', box: null,
        from: 'measured', gating: true, note: `The saved edit cannot be safely bound to "${item}" on this photo.` });
    }
  }
  for (const deg of compiled.degradations) {
    doubts.push({
      layerId: deg.layerId,
      primitive: 'surface',
      about: 'what',
      box: null,
      from: 'measured',
      gating: false,
      note: deg.note,
    });
  }

  // Derive deterministic checks from every layer in the compiled program.
  for (const layer of [...compiled.program.pre, ...compiled.program.post]) {
    ports.deriveChecks(layer);
  }

  // A strict compound method is checked per stage: `pre` on the source grid, `post` on the output grid.
  // Decided from the saved template, not the compiled program, so cleanly skipped optional layers do not turn a
  // compound method into a single-stage one on clean photos.
  const compound = input.strictProjectMethod === true && compiled.program.reframe !== null
    && input.template.pre.length + input.template.post.length > 0;
  let stageDeltas = compound ? { pre: 0, post: 0 } : null;

  // Fail-closed person protection: hold before mutating pixels when a person is detected.
  let rendered: Raster;
  let placement = null as CataloguePlacedMarkMeasurement | null;
  if (personDetected) {
    rendered = { width: input.source.width, height: input.source.height, data: input.source.data.slice() };
    doubts.push({
      layerId: 'person-protection',
      primitive: 'protected-detail',
      about: 'where',
      box: null,
      from: 'measured',
      gating: true,
      note: 'Person detected; fail-closed protection prevented automatic catalogue editing.',
    });
  } else if (compiled.missingRequiredRoles.includes('brand-mark-slot')) {
    rendered = { ...input.source, data: input.source.data.slice() };
  } else if (logoAspectMismatch) {
    rendered = { ...input.source, data: input.source.data.slice() };
    doubts.push({
      layerId: 'brand-mark-slot', primitive: 'composition', about: 'where', box: null,
      from: 'measured', gating: true, note: BRAND_MARK_ASPECT_MISMATCH_COPY,
    });
  } else if (input.strictProjectMethod && (doubts.some(doubt => doubt.gating) || compiled.degradations.length > 0)) {
    rendered = input.source;
  } else if (compound) {
    const onPlacement = (evidence: CataloguePlacedMarkMeasurement) => { placement = evidence; };
    const staged = ports.renderStages ? await ports.renderStages(compiled.program, atlas, cache, target, onPlacement) : null;
    rendered = staged?.raster ?? await ports.render(compiled.program, atlas, cache, target, onPlacement);
    stageDeltas = measureCompoundStageDeltas(input.source, compiled.program, atlas, ports.resolveMatte, staged);
  } else {
    rendered = await ports.render(compiled.program, atlas, cache, target, evidence => { placement = evidence; });
  }

  const outsideMatteMaxDelta = stageDeltas ? Math.max(stageDeltas.pre, stageDeltas.post)
    : measureOutsideMatteDelta(input.source, rendered, compiled.program, atlas, ports.resolveMatte);
  const expectedBg: Rgb = input.template.reframe?.kind === 'frame' && typeof input.template.reframe.padding !== 'string'
    ? input.template.reframe.padding
    : [255, 255, 255];

  const measurement = measureCataloguePhoto({
    photoId: input.photoId,
    sourceSha256,
    source: input.source,
    rendered,
    atlas,
    expectedBg,
    outsideMatteMaxDelta,
    cornerMarksDetected,
    personDetected,
    enlargementScale: input.strictProjectMethod ? strictFrameScale : computeEnlargementScale(input.template, atlas),
    ...placement,
  });

  const hasGating = doubts.some(doubt => doubt.gating);
  const hasAdvisory = doubts.some(doubt => !doubt.gating);
  const verdict: Verdict = {
    state: hasGating ? 'partial' : hasAdvisory ? 'look' : 'clean',
    doubts,
  };

  return {
    photoId: input.photoId,
    sourceSha256,
    outputSha256: await sha256Bytes(rendered.data),
    program: compiled.program,
    raster: rendered,
    verdict,
    measurement,
    degradations: compiled.degradations,
    outlier: null,
    tokensUsed: 0,
    providerCalls: 0,
    ...(stageDeltas ? { outsideMatteStageDeltas: Object.freeze(stageDeltas) } : {}),
    ...toneSyncExposure(input.template, compiled.program, photoExposureLog2, input.setSummary),
  };
}

function toneSyncExposure(template: RoleProgram, program: LayerProgram, photoExposureLog2: number | null | undefined,
  setSummary: CatalogueSetSummary | undefined): { toneSyncExposureLog2?: readonly number[] } {
  const median = setSummary?.exposureLog2?.median;
  if (median === undefined || !Number.isFinite(median) || typeof photoExposureLog2 !== 'number'
    || !Number.isFinite(photoExposureLog2)) return {};
  const compiled = [...program.pre, ...program.post];
  const values = [...template.pre, ...template.post].flatMap(layer => {
    if (layer.kind !== 'adjust' || layer.toneSync?.mode !== 'set-median') return [];
    const out = compiled.find(entry => entry.id === layer.id);
    if (!out) return [photoExposureLog2];
    if (out.kind !== 'adjust') return [];
    const params = out.node.params as Readonly<Record<string, unknown>>;
    const move = out.node.type === 'brightness-contrast' ? Number(params.brightness) * 1.5 : Number(params.exposure);
    return Number.isFinite(move) ? [photoExposureLog2 + move] : [];
  });
  return values.length ? { toneSyncExposureLog2: Object.freeze(values) } : {};
}

function boxHoldLayerId(note: string): string {
  if (note === 'A fixed place falls off the canvas on this photo.') return 'place-outside';
  if (note === 'A fixed place is too small to cover a pixel on this photo.') return 'place-too-small';
  return 'compile';
}

function matteParts(expr: MatteExpr): PartRef[] {
  if ('part' in expr || 'pick' in expr) return [expr];
  if ('rect' in expr) return [];
  if ('union' in expr) return expr.union.flatMap(matteParts);
  if ('intersect' in expr) return expr.intersect.flatMap(matteParts);
  if ('minus' in expr) return [...matteParts(expr.minus[0]), ...matteParts(expr.minus[1])];
  if ('ring' in expr) return matteParts(expr.ring);
  if ('holesOf' in expr) return matteParts(expr.holesOf);
  return matteParts(expr.not);
}

/** True when a layer's unreliability stems solely from the subject/backdrop matte refused for multiple products. */
function unreliableOnlyFromSubject(where: MatteExpr, protect: MatteExpr | undefined, atlas: PartAtlas): boolean {
  const parts = [...matteParts(where), ...(protect ? matteParts(protect) : [])];
  const unreliable = parts.filter(ref => !atlas.isReliable(ref));
  return unreliable.length > 0 && unreliable.every(ref =>
    'part' in ref && (partToSymbolicRole(ref.part, atlas.getPartMeta?.(ref)?.kind) === 'subject' || ref.part === 'backdrop'));
}

function roleWhereNamesMark(where: RoleMatteExpr): boolean {
  if ('role' in where) return where.role === 'corner-marks' || where.role === 'learned-brand-marks';
  if ('part' in where) return false;
  if ('union' in where) return where.union.some(roleWhereNamesMark);
  if ('intersect' in where) return where.intersect.some(roleWhereNamesMark);
  if ('minus' in where) return roleWhereNamesMark(where.minus[0]);
  if ('ring' in where) return roleWhereNamesMark(where.ring);
  if ('holesOf' in where) return roleWhereNamesMark(where.holesOf);
  if ('box' in where) return false;
  return roleWhereNamesMark(where.not);
}

/** Channel delta reported when a stage cannot be measured; any value above 0 holds the photo. */
const UNMEASURED_STAGE_DELTA = 255;

/**
 * Measures `pre` writes outside their mattes on the source grid (source -> before the reframe) and `post` writes
 * outside theirs on the output grid (after the reframe -> output). A missing snapshot counts as a full delta.
 */
function measureCompoundStageDeltas(
  source: Raster,
  program: LayerProgram,
  atlas: PartAtlas,
  resolveMatte: LayerProgramCataloguePorts['resolveMatte'],
  staged: CatalogueRenderStages | null,
): { pre: number; post: number } {
  const sameGrid = (a: Raster | null | undefined, b: Raster | null | undefined): a is Raster =>
    Boolean(a && b && a.width === b.width && a.height === b.height);
  const preReframe = staged?.preReframe;
  const pre = sameGrid(preReframe, source)
    ? measureStageOutsideMatteDelta(source, preReframe, program.pre, atlas, resolveMatte) : UNMEASURED_STAGE_DELTA;
  const postReframe = staged?.postReframe;
  const postAtlas = program.post.length ? staged?.postAtlas : atlas;
  const post = staged && postAtlas && sameGrid(postReframe, staged.raster)
    && (!program.post.length || (postAtlas.workingSize.width === staged.raster.width && postAtlas.workingSize.height === staged.raster.height))
    ? measureStageOutsideMatteDelta(postReframe, staged.raster, program.post, postAtlas, resolveMatte) : UNMEASURED_STAGE_DELTA;
  return { pre, post };
}

export interface CataloguePhotoInput {
  readonly photoId: string;
  readonly source: Raster;
  readonly sourceSha256?: string;
  readonly subjectMask?: Uint8Array | null;
  readonly capabilityMasks?: Readonly<Record<string, Uint8Array>>;
  readonly personMask?: Uint8Array | null;
}

export interface RunRoleProgramCatalogueInput {
  readonly template: RoleProgram;
  readonly photos: readonly CataloguePhotoInput[];
  readonly ports?: LayerProgramCataloguePorts;
  readonly cache?: LayerRenderCache;
  readonly target?: RenderTarget;
  readonly parameters?: RoleProgramParameters;
  readonly learnBrandMarks?: boolean;
  readonly perPhotoCapMicros?: number | null;
}

export interface RunRoleProgramCatalogueResult<Photo = CataloguePhotoRunResult> {
  readonly templateDigest: string;
  readonly summary: CatalogueSetSummary;
  readonly photos: readonly Photo[];
  readonly outliers: readonly CatalogueOutlier[];
  readonly escalationPlan: MethodEscalationPlan | null;
  readonly tokensUsed: 0;
  readonly providerCalls: 0;
  readonly spendMicros: 0;
}

export interface RoleProgramCatalogueContext {
  readonly templateDigest: string;
  readonly markSet: BrandMarkSet | null;
  readonly preSetSummary?: CatalogueSetSummary;
}

/**
 * The set-median tone pre-pass shared by Try on and project methods: the subject exposure of each photo, summarized
 * once for the set. Undefined unless the program syncs tone to the set median over at least 3 measurable photos.
 */
export async function summarizeRoleProgramToneSet(
  template: RoleProgram,
  ports: LayerProgramCataloguePorts,
  photoCount: number,
  photos: () => AsyncIterable<CataloguePhotoInput> | Iterable<CataloguePhotoInput>,
  templateDigest?: string,
  options?: SummarizeRoleProgramToneSetOptions,
): Promise<CatalogueSetSummary | undefined> {
  if (template.policies.toneSync !== 'set-median' || photoCount < 3) return undefined;
  const store: TonePrepassStore | null = options?.cacheOnPorts
    ? { byPhotoId: new Map(), usedAtlasBytes: 0, maxAtlasBytes: options.maxAtlasBytes ?? DEFAULT_TONE_PREPASS_MAX_ATLAS_BYTES }
    : null;
  if (store) tonePrepassStores.set(ports, store);
  const strictSubject = options?.strictProjectMethod === true;
  const replacementAsset = strictSubject ? template.replacementAsset : undefined;
  const preExposures: number[] = [];
  for await (const photo of photos()) {
    const sha = photo.sourceSha256 ?? await sha256Bytes(photo.source.data);
    const atlas = await ports.buildAtlas(photo.source, sha, {
      subjectMask: photo.subjectMask,
      capabilityMasks: photo.capabilityMasks,
      personMask: photo.personMask,
      ...(replacementAsset ? { replacementAsset } : {}),
      ...(strictSubject ? { strictSubject: true } : {}),
      ...catalogueWorkingEdge(photo.source),
    });
    const exp = measureSourceExposureLog2(photo.source, atlas.getMask({ part: 'subject' }, 'working'));
    if (exp !== null) preExposures.push(exp);
    if (store) {
      const retain = options?.shouldCacheAtlas ? options.shouldCacheAtlas(photo.photoId) : true;
      if (retain) {
        const atlasBytes = estimateAtlasBytes(atlas);
        const keepAtlas = store.usedAtlasBytes + atlasBytes <= store.maxAtlasBytes;
        if (keepAtlas) store.usedAtlasBytes += atlasBytes;
        store.byPhotoId.set(photo.photoId, {
          source: photo.source,
          sourceSha256: sha,
          atlas: keepAtlas ? atlas : null,
          atlasBytes: keepAtlas ? atlasBytes : 0,
          photoExposureLog2: exp,
          strictSubject,
          replacementAsset,
          subjectMask: photo.subjectMask,
          capabilityMasks: photo.capabilityMasks,
          personMask: photo.personMask,
        });
      }
    }
  }
  if (preExposures.length >= 3) {
    return summarizeCatalogueSet({
      templateDigest: templateDigest ?? await digestRoleProgram(template),
      photos: preExposures.map((exposureLog2, index) => ({
        measurement: {
          photoId: `pre-${index}`,
          sourceSha256: '0'.repeat(64),
          width: 1,
          height: 1,
          outputWidth: 1,
          outputHeight: 1,
          subjectFound: true,
          subjectReliable: true,
          touchesBorder: false,
          personDetected: false,
          fill: null,
          center: null,
          margins: null,
          backgroundRgb: [255, 255, 255],
          backgroundResidualRms: 0,
          exposureLog2,
          whiteBalanceLog2: null,
          enlargementScale: null,
          outsideMatteMaxDelta: 0,
          cornerMarkResidual: 0,
          cornerMarksDetected: 0,
        },
        verdict: { state: 'clean', doubts: [] },
      })),
    });
  }
  return undefined;
}

export async function prepareRoleProgramCatalogue(
  input: Pick<RunRoleProgramCatalogueInput, 'template' | 'learnBrandMarks'>,
  ports: LayerProgramCataloguePorts,
  photoCount: number,
  photos: () => AsyncIterable<CataloguePhotoInput> | Iterable<CataloguePhotoInput>,
): Promise<RoleProgramCatalogueContext> {
  const templateDigest = await digestRoleProgram(input.template);
  // Pass 1: optional set-level corner mark learning across >= 3 photos (purely on-device, 0 tokens).
  let markSet: BrandMarkSet | null = null;
  const shouldLearnMarks = input.learnBrandMarks !== false
    && (input.template.policies.logos === 'remove' || input.template.policies.logos === 'replace')
    && photoCount >= 3;
  if (shouldLearnMarks) {
    const learner = createBrandMarkLearner({ maxEdge: null });
    let learnedPhotos = 0;
    for await (const photo of photos()) {
      learnedPhotos++;
      learner.add(downscaleForBrandMarkLearning({
        width: photo.source.width,
        height: photo.source.height,
        rgba: photo.source.data,
      }));
    }
    if (learnedPhotos >= 3) markSet = learner.finish();
  }

  // Optional pre-pass set median exposure when toneSync === 'set-median'.
  const preSetSummary = await summarizeRoleProgramToneSet(input.template, ports, photoCount, photos, templateDigest);

  return { templateDigest, markSet, preSetSummary };
}

export function renderRoleProgramCataloguePhoto(
  input: Pick<RunRoleProgramCatalogueInput, 'template' | 'target' | 'parameters'>,
  context: RoleProgramCatalogueContext,
  photo: CataloguePhotoInput,
  ports: LayerProgramCataloguePorts,
  cache: LayerRenderCache,
): Promise<CataloguePhotoRunResult> {
  const learned = context.markSet?.templates.length
    ? findBrandMark({ ...photo.source, rgba: photo.source.data }, context.markSet) : null;
  const surface = input.template.replacementAsset?.placement === 'surface-quad';
  return runRoleProgramPhoto({
    photoId: photo.photoId, source: photo.source, sourceSha256: photo.sourceSha256,
    template: input.template, ports, cache, target: input.target, setSummary: context.preSetSummary,
    parameters: input.parameters, learnedMarkMask: surface ? null : learnedMarkMaskForPhoto(photo.source, learned),
    ...(surface ? { learnedBrandMark: learned } : {}),
    subjectMask: photo.subjectMask, capabilityMasks: photo.capabilityMasks, personMask: photo.personMask,
  });
}

type CataloguePhotoEvidence = Pick<CataloguePhotoRunResult, 'photoId' | 'sourceSha256' | 'measurement' | 'verdict' | 'outlier'>;

export function summarizeRoleProgramCatalogue<Photo extends CataloguePhotoEvidence>(
  input: Pick<RunRoleProgramCatalogueInput, 'template' | 'perPhotoCapMicros'>,
  context: RoleProgramCatalogueContext,
  initialResults: readonly Photo[],
): RunRoleProgramCatalogueResult<Photo> {
  const { templateDigest, markSet } = context;
  const targetReframe = input.template.reframe?.kind === 'frame'
    ? {
        width: input.template.reframe.width,
        height: input.template.reframe.height,
        margin: input.template.reframe.margin,
      }
    : null;

  const provisionalSummary = summarizeCatalogueSet({
    templateDigest,
    photos: initialResults,
    learnedBrandMarkTemplates: markSet?.templates.length ?? 0,
    targetReframe,
  });

  const outliers = detectCatalogueOutliers({
    template: input.template,
    summary: provisionalSummary,
    photos: initialResults,
  });
  const outlierByPhotoId = new Map(outliers.map(outlier => [outlier.photoId, outlier]));

  const finalizedPhotos: Photo[] = initialResults.map(item => {
    const outlier = outlierByPhotoId.get(item.photoId) ?? null;
    if (!outlier) return item;
    const nextState: Verdict['state'] = outlier.severity === 'escalate'
      ? 'partial'
      : item.verdict.state === 'clean'
        ? 'look'
        : item.verdict.state;
    return {
      ...item,
      outlier,
      verdict: {
        state: nextState,
        doubts: outlier.doubts,
      },
    };
  });

  const finalSummary = summarizeCatalogueSet({
    templateDigest,
    photos: finalizedPhotos,
    learnedBrandMarkTemplates: markSet?.templates.length ?? 0,
    targetReframe,
  });

  const escalationPlan = planCatalogueOutlierEscalation(outliers, input.perPhotoCapMicros);

  return {
    templateDigest,
    summary: finalSummary,
    photos: finalizedPhotos,
    outliers,
    escalationPlan,
    tokensUsed: 0,
    providerCalls: 0,
    spendMicros: 0,
  };
}

/** Apply set preparation, per-photo rendering, and final outlier checks in the same order as the CLI. */
export async function runRoleProgramCatalogue(
  input: RunRoleProgramCatalogueInput,
): Promise<RunRoleProgramCatalogueResult> {
  const ports = input.ports ?? createFallbackCataloguePorts('browser-only');
  const cache = input.cache ?? new InMemoryLayerRenderCache();
  try {
    const context = await prepareRoleProgramCatalogue(input, ports, input.photos.length, () => input.photos);
    const rendered: CataloguePhotoRunResult[] = [];
    for (const photo of input.photos) rendered.push(await renderRoleProgramCataloguePhoto(input, context, photo, ports, cache));
    return summarizeRoleProgramCatalogue(input, context, rendered);
  } finally {
    clearCatalogueTonePrepassCache(ports);
    releaseGeneralImagePixelStringCache();
  }
}
