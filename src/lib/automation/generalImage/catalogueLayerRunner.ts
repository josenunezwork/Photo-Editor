import { layerSourceVerificationMatte } from './sources/layerSourceComposite';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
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
import { createLayerProgramRenderer, createLayerRenderCache, planLayerReframeFrame } from './layerProgramRunner';
import { DEFAULT_MATTE_BAND_PX, extractMatteCrop, resolveMatte as resolveL1Matte } from './matteExpr';
import { runSourceWithContext } from './sources/runSource';
import { inspectCredentialSafePlainPngBase64 } from './methodRecipeProtocol';
import { deriveChecks, sampleResolvedMatteBuffer } from './measuredVerification';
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
import { buildTier0SceneModel } from './sceneModelBuilder';
import {
  compileRoleProgramToLayerProgram,
  digestRoleProgram,
} from './roleProgram';
import {
  detectCatalogueOutliers,
  measureCataloguePhoto,
  measureSourceExposureLog2,
  planCatalogueOutlierEscalation,
  summarizeCatalogueSet,
} from './catalogueSetSummary';
import { ROLE_PROGRAM_SCHEMA } from './roleProgramTypes';
import type {
  CatalogueOutlier,
  CataloguePhotoRunResult,
  CatalogueSetSummary,
  LayerProgramCataloguePorts,
  RoleProgram,
  RoleProgramParameters,
  RoleProgramReplacementAsset,
  RoleProgramRuntimeTier,
} from './roleProgramTypes';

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
  const matte = resolveL1Matte(where, protect, atlas, grid);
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
  resolveAsset?: (assetId: string) => Promise<RgbaImage | null> | RgbaImage | null,
): Promise<RgbCrop> {
  if ('generative' in source) {
    throw new Error('Device-local catalogue runner refuses generative sources.');
  }
  return await runSourceWithContext(source, rgbCrop, alpha, ring, { resolveAsset, catalogueRevision: ROLE_PROGRAM_SCHEMA });
}

function sliceMask(mask: Uint8Array, width: number, roi: PixelRect): Uint8Array {
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) {
    const srcOffset = (roi.y + y) * width + roi.x;
    out.set(mask.subarray(srcOffset, srcOffset + roi.width), y * roi.width);
  }
  return out;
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
    readonly subjectMask?: Uint8Array | null;
    readonly strictSubject?: boolean;
    readonly capabilityMasks?: Readonly<Record<string, Uint8Array>>;
    readonly personMask?: Uint8Array | null;
    readonly replacementAsset?: RoleProgramReplacementAsset;
    readonly workingEdge?: number;
  },
): PartAtlas {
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
  if (options?.learnedMarkMask && options.learnedMarkMask.length === n) {
    masks.set('learned-brand-marks', { mask: options.learnedMarkMask, reliable: true });
  }
  if (options?.personMask && options.personMask.length === n) {
    masks.set('person', { mask: options.personMask, reliable: true });
  }
  if (options?.capabilityMasks) {
    for (const [capabilityId, mask] of Object.entries(options.capabilityMasks)) {
      if (mask.length === n) masks.set(`capability:${capabilityId}`, { mask, reliable: true });
    }
  }
  if (options?.replacementAsset) {
    masks.set('brand-mark-slot', {
      mask: buildBrandMarkSlotMask(size, options.replacementAsset),
      reliable: true,
    });
  }

  const parts = [...masks.keys()];
  const picks = parts.map((_, index) => index + 1);

  return {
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
): LayerProgramCataloguePorts {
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

  const render = async (
    program: LayerProgram,
    atlas: PartAtlas,
    cache: LayerRenderCache,
    target: RenderTarget,
  ): Promise<Raster> => {
    const bound = atlas as PartAtlas & {
      readonly __sourceRaster?: Raster;
      readonly __replacementAsset?: RoleProgramReplacementAsset;
    };
    const sourceRaster = bound.__sourceRaster;
    if (!sourceRaster) {
      throw new Error('Catalogue render requires source raster bound to atlas.');
    }
    const replacementAsset = bound.__replacementAsset;
    const boundResolveAsset = resolveAssetForAtlas(replacementAsset);
    const runner = createLayerProgramRenderer({
      workingSource: sourceRaster,
      nativeSource: sourceRaster,
      catalogueRevision: ROLE_PROGRAM_SCHEMA,
      resolveMatte,
      runSource: (source, rgbCrop, alpha, ring) =>
        runCatalogueSource(source, rgbCrop, alpha, ring, boundResolveAsset),
      postAtlas: (reframed) => buildCataloguePartAtlas(reframed, program.sourceSha256, { replacementAsset }),
    });
    return runner(program, atlas, cache, target);
  };

  return {
    tier,
    buildAtlas(source, sourceSha256, atlasOptions) {
      const atlas = buildCataloguePartAtlas(source, sourceSha256, atlasOptions);
      return Object.assign(atlas, {
        __sourceRaster: source,
        ...(atlasOptions?.replacementAsset ? { __replacementAsset: atlasOptions.replacementAsset } : {}),
      });
    },
    resolveMatte,
    runSource,
    render,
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
  const { width, height } = before;
  const n = width * height;
  const editable = new Uint8Array(n);
  for (const layer of program.pre) {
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

function learnedMarkMaskForPhoto(source: Raster, markSet: BrandMarkSet | null): Uint8Array | null {
  if (!markSet || markSet.templates.length === 0) return null;
  const finding = findBrandMark({ width: source.width, height: source.height, rgba: source.data }, markSet);
  if (!finding) return null;
  const { box } = finding;
  const mask = new Uint8Array(source.width * source.height);
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(source.width, Math.ceil(box.x + box.width));
  const y1 = Math.min(source.height, Math.ceil(box.y + box.height));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      mask[y * source.width + x] = 255;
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
  readonly subjectMask?: Uint8Array | null;
  readonly capabilityMasks?: Readonly<Record<string, Uint8Array>>;
  readonly personMask?: Uint8Array | null;
  readonly strictProjectMethod?: boolean;
}

/**
 * Runs a single photo through a role-bound `RoleProgram` at 0 LLM tokens,
 * using the frozen `LayerProgramCataloguePorts` contracts.
 */
export async function runRoleProgramPhoto(input: RunRoleProgramPhotoInput): Promise<CataloguePhotoRunResult> {
  const ports = input.ports ?? createFallbackCataloguePorts('browser-only');
  const cache = input.cache ?? new InMemoryLayerRenderCache();
  const target = input.target ?? 'native-keep';
  const sourceSha256 = input.sourceSha256 ?? await sha256Bytes(input.source.data);
  const rawAtlas = await ports.buildAtlas(input.source, sourceSha256, {
    learnedMarkMask: input.learnedMarkMask,
    subjectMask: input.subjectMask,
    capabilityMasks: input.capabilityMasks,
    personMask: input.personMask,
    replacementAsset: input.template.replacementAsset,
    ...(input.strictProjectMethod ? { strictSubject: true } : {}),
    ...(input.strictProjectMethod && input.source.width * input.source.height > GENERAL_IMAGE_LIMITS.maxPixels ? { workingEdge: 1024 } : {}),
  });
  const atlas = attachSourceToAtlas(rawAtlas, input.source);
  const personMask = atlas.getMask({ part: 'person' }, 'working');
  const personDetected = personMask !== null && personMask.some(v => v >= (input.strictProjectMethod ? 1 : 128));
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
  const subjectMask = atlas.getMask({ part: 'subject' }, 'working');
  const photoExposureLog2 = measureSourceExposureLog2(input.source, subjectMask);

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
      doubts.push({ layerId: 'compile', primitive: 'composition', about: 'where', box: null, from: 'measured',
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
      layerId: 'compile',
      primitive: 'composition',
      about: 'where',
      box: null,
      from: 'measured',
      gating: true,
      note: `Required role "${missing}" could not be grounded on this photo.`,
    });
  }
  if (input.strictProjectMethod) {
    const unavailable = [...(compiled.ambiguousRoles ?? []), ...(compiled.incompatibleParameters ?? []),
      ...compiled.skippedOptionalLayerIds];
    for (const layer of personDetected ? [] : [...compiled.program.pre, ...compiled.program.post]) {
      const matte = ports.resolveMatte(layer.where, layer.protect, atlas, 'native-roi');
      if (!matte.reliable || !matte.alpha.some(value => value > 0)) unavailable.push(layer.id);
      if (compiled.boundRoles['brand-mark-slot'] === 'full-frame') unavailable.push('brand-mark-slot');
    }
    for (const item of new Set(unavailable)) {
      doubts.push({ layerId: 'compile', primitive: 'composition', about: 'where', box: null,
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

  // Fail-closed person protection: hold before mutating pixels when a person is detected.
  let rendered: Raster;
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
  } else if (input.strictProjectMethod && (doubts.some(doubt => doubt.gating) || compiled.degradations.length > 0)) {
    rendered = input.source;
  } else {
    rendered = await ports.render(compiled.program, atlas, cache, target);
  }

  const outsideMatteMaxDelta = measureOutsideMatteDelta(input.source, rendered, compiled.program, atlas, ports.resolveMatte);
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
  };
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
  let preSetSummary: CatalogueSetSummary | undefined;
  if (input.template.policies.toneSync === 'set-median' && photoCount >= 3) {
    const preExposures: number[] = [];
    for await (const photo of photos()) {
      const sha = photo.sourceSha256 ?? await sha256Bytes(photo.source.data);
      const atlas = await ports.buildAtlas(photo.source, sha, {
        subjectMask: photo.subjectMask,
        capabilityMasks: photo.capabilityMasks,
        personMask: photo.personMask,
      });
      const exp = measureSourceExposureLog2(photo.source, atlas.getMask({ part: 'subject' }, 'working'));
      if (exp !== null) preExposures.push(exp);
    }
    if (preExposures.length >= 3) {
      preSetSummary = summarizeCatalogueSet({
        templateDigest,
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
  }

  return { templateDigest, markSet, preSetSummary };
}

export function renderRoleProgramCataloguePhoto(
  input: Pick<RunRoleProgramCatalogueInput, 'template' | 'target' | 'parameters'>,
  context: RoleProgramCatalogueContext,
  photo: CataloguePhotoInput,
  ports: LayerProgramCataloguePorts,
  cache: LayerRenderCache,
): Promise<CataloguePhotoRunResult> {
  return runRoleProgramPhoto({
    photoId: photo.photoId, source: photo.source, sourceSha256: photo.sourceSha256,
    template: input.template, ports, cache, target: input.target, setSummary: context.preSetSummary,
    parameters: input.parameters, learnedMarkMask: learnedMarkMaskForPhoto(photo.source, context.markSet),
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
  const context = await prepareRoleProgramCatalogue(input, ports, input.photos.length, () => input.photos);
  const rendered: CataloguePhotoRunResult[] = [];
  for (const photo of input.photos) rendered.push(await renderRoleProgramCataloguePhoto(input, context, photo, ports, cache));
  return summarizeRoleProgramCatalogue(input, context, rendered);
}
