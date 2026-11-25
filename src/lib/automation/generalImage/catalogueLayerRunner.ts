import { sha256Bytes } from '@/lib/automation/core/digest';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
import type { Size } from '@/lib/marketplace/types';
import type {
  Doubt,
  LayerProgram,
  LayerRenderCache,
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
import { createLayerProgramRenderer, createLayerRenderCache } from './layerProgramRunner';
import { DEFAULT_MATTE_BAND_PX, extractMatteCrop, resolveMatte as resolveL1Matte } from './matteExpr';
import { runSource as runL1Source } from './sources/runSource';
import { deriveChecks, sampleResolvedMatteBuffer } from './measuredVerification';
import { rankCrops } from './criticCoverageKernel';
import {
  createBrandMarkLearner,
  downscaleForBrandMarkLearning,
  findBrandMark,
  type BrandMarkSet,
} from './methodBrandMarks';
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
import type {
  CatalogueOutlier,
  CataloguePhotoRunResult,
  CatalogueSetSummary,
  LayerProgramCataloguePorts,
  RoleProgram,
  RoleProgramParameters,
  RoleProgramRuntimeTier,
} from './roleProgramTypes';

/** Re-export L2's `LayerRenderCache` factory with an ergonomic class wrapper for existing callers. */
export class InMemoryLayerRenderCache implements LayerRenderCache {
  private readonly inner: LayerRenderCache;

  constructor(maxEntries = 64) {
    this.inner = createLayerRenderCache(maxEntries);
  }

  get(parentDigest: string, layerHash: string): Raster | null {
    return this.inner.get(parentDigest, layerHash);
  }

  set(parentDigest: string, layerHash: string, raster: Raster): void {
    this.inner.set(parentDigest, layerHash, raster);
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
  });
}

async function runCatalogueSource(
  source: Source,
  rgbCrop: RgbCrop,
  alpha: Uint8Array,
  ring: Uint8Array,
): Promise<RgbCrop> {
  if ('generative' in source) {
    throw new Error('Device-local catalogue runner refuses generative sources.');
  }
  return await runL1Source(source, rgbCrop, alpha, ring);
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
    readonly capabilityMasks?: Readonly<Record<string, Uint8Array>>;
    readonly personMask?: Uint8Array | null;
  },
): PartAtlas {
  const pixels = encodeGeneralImagePixels(source.width, source.height, source.data);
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
  const masks = new Map<PartId, { readonly mask: Uint8Array; readonly reliable: boolean }>();

  if (scene) {
    const productPart = scene.getPart('product') ?? scene.getPartsByKind('product')[0] ?? null;
    const productMask = productPart ? scene.resolvePartMask(productPart.name, size) : null;
    if (productMask) {
      const reliable = !productPart?.unreliable && (productPart?.confidence ?? 0) >= 0.45;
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
export function createFallbackCataloguePorts(tier: RoleProgramRuntimeTier = 'browser-only'): LayerProgramCataloguePorts {
  const resolveMatte = resolveCatalogueMatte;
  const runSource = runCatalogueSource;

  const render = async (
    program: LayerProgram,
    atlas: PartAtlas,
    cache: LayerRenderCache,
    target: RenderTarget,
  ): Promise<Raster> => {
    const sourceRaster = (atlas as PartAtlas & { readonly __sourceRaster?: Raster }).__sourceRaster;
    if (!sourceRaster) {
      throw new Error('Catalogue render requires source raster bound to atlas.');
    }
    const runner = createLayerProgramRenderer({
      workingSource: sourceRaster,
      nativeSource: sourceRaster,
      resolveMatte,
      runSource,
      postAtlas: (reframed) => buildCataloguePartAtlas(reframed, program.sourceSha256),
    });
    return runner(program, atlas, cache, target);
  };

  return {
    tier,
    buildAtlas(source, sourceSha256, options) {
      const atlas = buildCataloguePartAtlas(source, sourceSha256, options);
      return Object.assign(atlas, { __sourceRaster: source });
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

function measureOutsideMatteDelta(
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
    const m = resolveMatte(layer.where, layer.protect, atlas, 'working');
    for (let y = m.roi.y; y < m.roi.y + m.roi.height; y++) {
      for (let x = m.roi.x; x < m.roi.x + m.roi.width; x++) {
        if (sampleResolvedMatteBuffer(m.alpha, m.roi, x, y, width, height) > 0) {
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
  readonly capabilityMasks?: Readonly<Record<string, Uint8Array>>;
  readonly personMask?: Uint8Array | null;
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
    capabilityMasks: input.capabilityMasks,
    personMask: input.personMask,
  });
  const atlas = attachSourceToAtlas(rawAtlas, input.source);
  const subjectMask = atlas.getMask({ part: 'subject' }, 'working');
  const photoExposureLog2 = measureSourceExposureLog2(input.source, subjectMask);

  const compiled = compileRoleProgramToLayerProgram(input.template, {
    sourceSha256,
    atlas,
    tier: ports.tier,
    setSummary: input.setSummary,
    photoExposureLog2,
    parameters: input.parameters,
  });

  const personMask = atlas.getMask({ part: 'person' }, 'working');
  const personDetected = personMask !== null && personMask.some(v => v >= 128);
  const cornerMarksDetected = atlas.listParts().filter(id =>
    id === 'corner-marks' || id.startsWith('corner-mark') || id === 'learned-brand-marks').length;

  const doubts: Doubt[] = [];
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
    enlargementScale: computeEnlargementScale(input.template, atlas),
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

export interface RunRoleProgramCatalogueResult {
  readonly templateDigest: string;
  readonly summary: CatalogueSetSummary;
  readonly photos: readonly CataloguePhotoRunResult[];
  readonly outliers: readonly CatalogueOutlier[];
  readonly escalationPlan: MethodEscalationPlan | null;
  readonly tokensUsed: 0;
  readonly providerCalls: 0;
  readonly spendMicros: 0;
}

/**
 * Runs a whole catalogue of photos through one role-bound `RoleProgram` at 0 LLM tokens per photo:
 * 1. Set-level preparation (shared corner mark learning + pre-pass tone summary)
 * 2. Per-photo compilation + rendering + host-derived checks
 * 3. Set summary + measurement-driven outlier detection + cap-bounded escalation plan ($0 spent)
 */
export async function runRoleProgramCatalogue(
  input: RunRoleProgramCatalogueInput,
): Promise<RunRoleProgramCatalogueResult> {
  const ports = input.ports ?? createFallbackCataloguePorts('browser-only');
  const cache = input.cache ?? new InMemoryLayerRenderCache();
  const templateDigest = await digestRoleProgram(input.template);

  // Pass 1: optional set-level corner mark learning across >= 3 photos (purely on-device, 0 tokens).
  let markSet: BrandMarkSet | null = null;
  const shouldLearnMarks = input.learnBrandMarks !== false
    && (input.template.policies.logos === 'remove' || input.template.policies.logos === 'replace')
    && input.photos.length >= 3;
  if (shouldLearnMarks) {
    const learner = createBrandMarkLearner({ maxEdge: null });
    for (const photo of input.photos) {
      learner.add(downscaleForBrandMarkLearning({
        width: photo.source.width,
        height: photo.source.height,
        rgba: photo.source.data,
      }));
    }
    markSet = learner.finish();
  }

  // Optional pre-pass set median exposure when toneSync === 'set-median'.
  let preSetSummary: CatalogueSetSummary | undefined;
  if (input.template.policies.toneSync === 'set-median' && input.photos.length >= 3) {
    const preExposures: number[] = [];
    for (const photo of input.photos) {
      const sha = photo.sourceSha256 ?? await sha256Bytes(photo.source.data);
      const atlas = await ports.buildAtlas(photo.source, sha, {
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

  // Pass 2: compile and render each photo at 0 tokens per photo.
  const initialResults: CataloguePhotoRunResult[] = [];
  for (const photo of input.photos) {
    const learnedMarkMask = learnedMarkMaskForPhoto(photo.source, markSet);
    initialResults.push(await runRoleProgramPhoto({
      photoId: photo.photoId,
      source: photo.source,
      sourceSha256: photo.sourceSha256,
      template: input.template,
      ports,
      cache,
      target: input.target,
      setSummary: preSetSummary,
      parameters: input.parameters,
      learnedMarkMask,
      capabilityMasks: photo.capabilityMasks,
      personMask: photo.personMask,
    }));
  }

  // Pass 3: compute set summary and escalate outliers strictly on the run's own measurements.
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

  const finalizedPhotos: CataloguePhotoRunResult[] = initialResults.map(item => {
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
