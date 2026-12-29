import type { SubjectCutoutMethod } from '@/lib/selection/subjectMask';
import { reviewCatalogueSegmentation } from './segmentationReview';
import { outlineRenderHolds, speckSetsFraming } from './renderHolds';
import { createAnalysisCache, resolveAnalysisCacheMaxBytes, type CachedRenderAnalysis } from './analysisCache';
import { Compositor } from '@/engine/Compositor';
import { assessSubjectMatteConfidenceV1, isBackgroundFeaturelessV1, subjectCutoutGrid, type SubjectCutoutGrid } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { openImageFile } from '@/lib/image/open';
import type { ColorProfileSummary } from '@/lib/image/documentColorSettings';
import { checkMarketplaceImage } from '@/lib/marketplace/checker';
import { applyCutoutDetailMask } from '@/lib/marketplace/cutoutDetails';
import { findFrameCuts, FRAME_CUT_LIMIT, type FrameCut } from '@/lib/marketplace/frameCut';
import { estimateStudioSweepField, type StudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { productBackground } from '@/lib/marketplace/productSeparation';
import { MARKETPLACE_PROFILES } from '@/lib/marketplace/profiles';
import { measureMaxSourceEdgeContact, measureSourceObjectEnvelope, type SourceObjectEnvelope } from '@/lib/marketplace/qualification';
import type { MarketplaceReportOutput } from '@/lib/marketplace/report';
import { canonicalPresetHash, SHADOW_PRESETS } from '@/lib/marketplace/shadowPresets';
import { maskSanity, measureSourceSubject, type SourceSubjectEvidence } from '@/lib/marketplace/subject';
import type { Rect, Size } from '@/lib/marketplace/types';
import {
  frameSubjectOnBackground,
  parseHexBackgroundColor,
  wholeProductBounds,
  type ContactShadowPolicy,
} from '@/lib/selection/subjectBackgroundFill';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import {
  computeSubjectCutout,
  resetRetainedSubjectCutoutRuntime,
  warmSubjectCutoutRuntime,
  type SubjectCutoutRefusalReason,
} from '@/ui/projects/marketplace-batch-lazy/subjectCutout';
import {
  applyAnchorTone,
  blendToneRegion,
  buildToneChannelLuts,
  countNewClipping,
  extractToneAnchors,
  isHardwareAdjustment,
  measureProductToneSample,
  toneRegionMasks,
  type ToneAnchorEvidence,
  type ImageToneAdjustment,
  type ProductToneSample,
} from './toneMatch';
import { planPresentationCropVariants, runPresentationFrame, type PresentationFrameContinuation, type PresentationMarkBinding } from './presentationFrameProgram';
import type { ApprovedCropAnchor } from '@/lib/automation/generalImage/framing';
import { overlapsMarkClearance, type BaselineEvidence } from '@/lib/automation/generalImage/methodLocalFraming';
import { placeProductBesideShadow, productBesideNativeShadow } from '@/lib/automation/generalImage/methodLocalCastShadow';
import { outlineHoldsBackdrop } from '@/lib/automation/generalImage/methodLocalLeakedBackdrop';
import { localMethodWorkingSource, resampleAlphaArea } from '@/lib/automation/generalImage/methodLocalSubject';
import { planLayout, type LayoutTransform } from '@/lib/marketplace/layout';
import type { BusySubjectSceneEvidence } from '@/lib/marketplace/busySceneCutout';
import type { LIFESTYLE_SOURCE_HOLD } from './lifestyleSource';
import { outlineAtFullSize } from '@/lib/marketplace/outlineAtFullSize';
import { mendOutline } from '@/lib/marketplace/outlineFromPhoto';
import { solidSourceAlpha } from '@/lib/selection/sourceAlphaCoverage';
import { cutoutDoubt, flattenStraightAlphaOverColor, isCutoutPhoto, preparePixels, readTransparentBitmap, type PreparePixels } from './sourceAlpha';

/**
 * Options every Prepare render passes to `frameSubjectOnBackground`, as the Method's renders do: a product's body is
 * read as clear glass showing the backdrop only inside backdrop its outline encloses (a mug's handle gap), since Prepare
 * has no glass recognition. Without it an opaque product near its backdrop's colour was repainted as backdrop in blocks.
 * It also turns on the product-body check whose `bodyAltered` `prepareRenderHolds` reads.
 */
export const PREPARE_FRAME_OPTIONS = { glassBodyOnlyWhenRecognised: true } as const;

/**
 * A Prepare size's render holds: the outline's, then `product-body-altered` when the render changed the product's body, then
 * `background-residual` when it left old backdrop in openings it could not tell from printed faces, and
 * what `mendOutline` could not mend.
 */
export function prepareRenderHolds(outlineHolds: string[], evidence: { readonly bodyAltered?: boolean; readonly backdropInOpenings?: number;
  readonly outlineHeld?: string | null }): string[] {
  return [...outlineHolds, ...(evidence.bodyAltered ? ['product-body-altered'] : []), ...(evidence.backdropInOpenings ? ['background-residual'] : []),
    ...(evidence.outlineHeld ? [evidence.outlineHeld] : [])];
}

/**
 * The sides of the photo that cut its product off, by Prepare's own outline. None when that outline took in a lit piece of
 * the backdrop: the piece runs out of the photo, not the product, and the Look that finishes such a photo refuses the outline.
 */
export function findProductCuts(source: Size & { readonly rgba: Uint8Array }, outline: Uint8Array, sweep: StudioSweepField | null): FrameCut[] | null {
  const cuts = findFrameCuts(source, outline, sweep);
  if (!cuts?.length) return cuts;
  const working = localMethodWorkingSource(source);
  return outlineHoldsBackdrop(resampleAlphaArea(outline, source.width, source.height, working.width, working.height), working, estimateStudioSweepField(working)) ? [] : cuts;
}

/** What a person should look at before using a Prepare render. A note never holds the photo and changes no pixel. */
export function prepareRenderNotes(frameCuts: readonly FrameCut[] | null): string[] {
  return frameCuts?.length
    ? [`product-touches-photo-edge(${frameCuts.map(({ side, share }) => `${side}=${share.toFixed(3)}`).join(',')},limit=${FRAME_CUT_LIMIT})`] : [];
}

/** The placement of a product with a long shadow to one side, as the Method frames it; undefined leaves the frame as it was. */
export function prepareShadowPlacement(source: Size, box: Rect, product: Rect, target: RenderSizeSpec, margin: number): LayoutTransform | undefined {
  const canvas = { width: target.width, height: target.height };
  const base = planLayout(box, source, { fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: 1 - 2 * margin }, exportCanvas: canvas });
  const placed = placeProductBesideShadow(base, box, product, margin);
  return target.markBox && overlapsMarkClearance(placed.placedBox, target.markBox, canvas) ? undefined : placed;
}

export interface AnalyzeSourceRequest {
  readonly blobUrl: string;
  readonly fileName: string;
  readonly cacheKey: string;
  readonly hardwareTone?: true;
}

export interface AnalyzeSourceResponse {
  readonly width: number;
  readonly height: number;
  readonly originalWidth: number;
  readonly originalHeight: number;
  readonly colorProfile: ColorProfileSummary;
  readonly segmentationStatus: 'ok' | 'uncertain';
  readonly segmentationReason: string | null;
  readonly cutoutMethod: SubjectCutoutMethod | 'alpha-input' | 'none';
  readonly sourceBorderContact: number;
  readonly sourceEnvelope: SourceObjectEnvelope | null;
  readonly toneSample: ProductToneSample;
  readonly anchorEvidence?: ToneAnchorEvidence;
  readonly timingsMs: {
    readonly decodeMs: number;
    readonly cutoutMs: number;
  };
}

export interface RenderSizeSpec {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly markBox?: Rect | null;
  /** Receives the size's rgba, canvas alpha (Float32 bytes) and shadow footprint as one body (postRenderedOutput). */
  readonly outputPutUrl: string;
}

export interface RenderCandidateRequest {
  readonly blobUrl: string;
  readonly fileName: string;
  readonly cacheKey: string;
  readonly backgroundHex: string;
  readonly shadow: ContactShadowPolicy;
  readonly margin: number;
  readonly baseline?: number;
  readonly sizes: readonly RenderSizeSpec[];
  readonly toneAdjustment: ImageToneAdjustment | null;
  readonly markBinding: PresentationMarkBinding | null;
  readonly approvedCropAnchor?: ApprovedCropAnchor;
  readonly markSize?: Size | null;
}

export interface RenderCandidateSizeResult {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly marketplaceOutput: MarketplaceReportOutput;
  readonly continuation: PresentationFrameContinuation;
  readonly baseline?: BaselineEvidence;
  readonly expectedSubjectCenterY?: number;
  /** Where the outline belongs when the product alone is centred and its shadow is not. */
  readonly expectedFramingBox?: LayoutTransform['placedBox'];
  /** Reasons the render itself must not be released, whatever produced them. */
  readonly renderHolds?: readonly string[];
  /** Reasons a person should look at the render, which can still be released (`prepareRenderNotes`). */
  readonly renderNotes?: readonly string[];
}

export interface RenderCandidateResponse {
  readonly width: number;
  readonly height: number;
  readonly colorProfile: ColorProfileSummary;
  readonly segmentationStatus: 'ok' | 'uncertain';
  readonly segmentationReason: string | null;
  readonly holdReason?: typeof LIFESTYLE_SOURCE_HOLD;
  readonly cutoutMethod: SubjectCutoutMethod | 'alpha-input' | 'none';
  readonly sourceBorderContact: number;
  readonly sourceCutoutCoverage: number | null;
  readonly sourceCutoutNormBbox: Rect | null;
  readonly sourceEnvelope: SourceObjectEnvelope | null;
  readonly renderedSizes: readonly RenderCandidateSizeResult[];
  /** In-page time spent posting rendered sizes to Node; kept out of `timingsMs` so reports are unchanged. */
  readonly transferMs: number;
  readonly timingsMs: {
    readonly decodeMs: number;
    readonly cutoutMs: number;
    readonly gpuRefineMs: number;
    readonly toneMs: number;
    readonly compositeMs: number;
  };
}

interface WorkingAnalysis extends CachedRenderAnalysis {
  readonly originalWidth: number;
  readonly originalHeight: number;
  readonly toneSample: ProductToneSample;
  readonly anchorEvidence?: ToneAnchorEvidence;
}

let sharedCompositor: Compositor | null = null;
let runtimeWarmed = false;
const analysisCache = createAnalysisCache(resolveAnalysisCacheMaxBytes());

function renderAnalysis(analysis: WorkingAnalysis): CachedRenderAnalysis {
  const {
    width, height, colorProfile, cutoutMethod, seed, seedGrid, details, sweep, sourceEnvelope,
    segmentationStatus, segmentationReason, holdReason, sourceBorderContact, subjectContrast,
  } = analysis;
  return {
    width, height, colorProfile, cutoutMethod, seed, seedGrid, details, sweep, sourceEnvelope,
    segmentationStatus, segmentationReason, holdReason, sourceBorderContact, subjectContrast,
  };
}

export function getCatalogueAnalysisCacheStats() {
  return analysisCache.stats();
}

function ensureCompositor(): Compositor {
  if (sharedCompositor) return sharedCompositor;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: false,
    antialias: false,
    depth: false,
    stencil: false,
  });
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) {
    throw new Error('Float WebGL2 is required for the headless editor cutout.');
  }
  sharedCompositor = new Compositor(canvas);
  sharedCompositor.warmSubjectCutoutGpuRefiner();
  return sharedCompositor;
}

function closeTexSource(bitmap: TexImageSource): void {
  if ('close' in bitmap && typeof bitmap.close === 'function') {
    bitmap.close();
  }
}

/** JPEG has no alpha channel, so the common photo skips the transparency readback. */
async function isJpegBlob(blob: Blob): Promise<boolean> {
  const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  return head[0] === 0xff && head[1] === 0xd8;
}

async function fetchSourceDocument(
  compositor: Compositor,
  blobUrl: string,
  fileName: string,
): Promise<{
  readonly document: Document;
  readonly layerId: string;
  readonly openedPixels: PreparePixels | null;
  readonly resized: boolean;
  readonly originalWidth: number;
  readonly originalHeight: number;
  readonly colorProfile: ColorProfileSummary;
}> {
  const response = await fetch(blobUrl);
  if (!response.ok) throw new Error(`Source fetch failed (${response.status})`);
  const blob = await response.blob();
  const file = new File([blob], fileName, { type: blob.type || 'application/octet-stream' });
  const maxTex = compositor.caps.maxTextureSize;
  const opened = await openImageFile(file, { maxTextureSize: maxTex });
  const layer = createRasterLayer({ id: 'catalogue-source', name: 'Source', width: opened.width, height: opened.height });
  const doc = createDocument({
    id: 'catalogue-editor-doc',
    name: opened.name,
    width: opened.width,
    height: opened.height,
    layers: [layer],
  });
  let openedPixels: PreparePixels | null = opened.pixels && !opened.resized ? opened.pixels : null;
  try {
    // A bitmap alone says nothing about transparency: read on, its hidden colours would be cut as if they were the photo.
    if (!openedPixels && !await isJpegBlob(blob)) openedPixels = readTransparentBitmap(opened.bitmap, opened.width, opened.height);
    if (openedPixels) {
      openedPixels = preparePixels(openedPixels);
      compositor.uploadPixelsToLayer(layer.id, opened.width, opened.height, openedPixels.data);
    } else {
      compositor.uploadImageToLayer(layer.id, opened.bitmap);
    }
  } finally {
    closeTexSource(opened.bitmap);
  }
  return {
    document: doc,
    layerId: layer.id,
    openedPixels,
    resized: opened.resized,
    originalWidth: opened.originalWidth,
    originalHeight: opened.originalHeight,
    colorProfile: opened.colorProfile,
  };
}

/**
 * The analyze step's studio-sweep field and source envelope on one working raster: the field is measured once and
 * handed to the envelope, which would otherwise look it up again on the same bytes.
 */
export function measureWorkingSweepAndEnvelope(working: { width: number; height: number; data: Uint8Array }): {
  sweep: ReturnType<typeof estimateStudioSweepField>;
  sourceEnvelope: SourceObjectEnvelope | null;
} {
  const sweep = estimateStudioSweepField(working);
  return { sweep, sourceEnvelope: measureSourceObjectEnvelope(working, sweep) };
}

async function computeWorkingAnalysisForDocument(
  compositor: Compositor,
  doc: Document,
  openedPixels: PreparePixels | null,
  originalWidth: number,
  originalHeight: number,
  colorProfile: ColorProfileSummary,
  cacheKey: string,
  signal: AbortSignal,
  hardwareTone = false,
): Promise<{ analysis: WorkingAnalysis; cutoutMs: number }> {
  const tCutout0 = performance.now();

  if (openedPixels && isCutoutPhoto(openedPixels.data)) {
    const sample = compositor.captureCompositeSample(doc, 1500);
    const w = sample.width, h = sample.height;
    const workingAlpha = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      const sy = Math.min(doc.height - 1, Math.floor((y + 0.5) * doc.height / h));
      for (let x = 0; x < w; x += 1) {
        const sx = Math.min(doc.width - 1, Math.floor((x + 0.5) * doc.width / w));
        workingAlpha[y * w + x] = openedPixels.data[(sy * doc.width + sx) * 4 + 3]!;
      }
    }
    const flatWorking = flattenStraightAlphaOverColor(sample.data, [255, 255, 255]), doubt = cutoutDoubt(openedPixels);
    const toneSample = measureProductToneSample({
      id: cacheKey,
      width: w,
      height: h,
      rgba: flatWorking,
      subjectAlpha: workingAlpha,
      sweep: null,
      includeInSetMedian: doubt === null,
    });
    const floatWorking = new Float32Array(workingAlpha.length);
    for (let i = 0; i < workingAlpha.length; i += 1) floatWorking[i] = workingAlpha[i]! / 255;
    const subjectEv = measureSourceSubject(
      floatWorking,
      { width: w, height: h },
      1,
      { status: 'ok', reason: null },
      flatWorking,
    );
    const analysis: WorkingAnalysis = {
      width: doc.width,
      height: doc.height,
      originalWidth,
      originalHeight,
      colorProfile,
      cutoutMethod: 'alpha-input',
      seed: workingAlpha,
      seedGrid: { width: w, height: h },
      details: null,
      sweep: null,
      sourceEnvelope: null,
      segmentationStatus: doubt === null ? 'ok' : 'uncertain',
      segmentationReason: doubt,
      sourceBorderContact: 0,
      subjectContrast: subjectEv.contrast ?? null,
      toneSample,
      ...(hardwareTone && doubt === null ? { anchorEvidence: extractToneAnchors({ width: w, height: h, rgba: flatWorking, subjectAlpha: workingAlpha }) } : {}),
    };
    return { analysis, cutoutMs: performance.now() - tCutout0 };
  }

  const sample = compositor.captureCompositeSample(doc, 1500);
  const workingW = sample.width, workingH = sample.height;
  const workingRgba = sample.data;
  for (let i = 3; i < workingRgba.length; i += 4) workingRgba[i] = 255;

  const { sweep, sourceEnvelope } = measureWorkingSweepAndEnvelope({ width: workingW, height: workingH, data: workingRgba });
  let refusalReason: SubjectCutoutRefusalReason | null = null;
  let busyScene = null as BusySubjectSceneEvidence | null;
  let hasPerson = false;
  const outcome = await computeSubjectCutout(
    { width: workingW, height: workingH, rgba: workingRgba, documentId: cacheKey },
    signal,
    undefined,
    {
      retainRuntime: true,
      onRefusalReason: reason => { refusalReason = reason; },
      onBusyScene: scene => { busyScene = scene; },
      onFaceGrid: face => { hasPerson = face?.portraitEvidence === true; },
    },
  );

  if (!outcome) {
    const fallbackAlpha = new Uint8Array(workingW * workingH);
    const toneSample = measureProductToneSample({
      id: cacheKey,
      width: workingW,
      height: workingH,
      rgba: workingRgba,
      subjectAlpha: fallbackAlpha,
      sweep,
      includeInSetMedian: false,
    });
    const review = reviewCatalogueSegmentation({
      method: 'none',
      sanity: { sane: false, reason: null, borderContact: 1, coverage: 0 },
      sourceBorderContact: 1,
      featureless: false,
      hasSweep: sweep !== null,
      contrast: undefined,
      refusalReason,
      busyScene,
      hasPerson,
    });
    const analysis: WorkingAnalysis = {
      width: doc.width,
      height: doc.height,
      originalWidth,
      originalHeight,
      colorProfile,
      cutoutMethod: 'none',
      seed: null,
      seedGrid: null,
      details: null,
      sweep,
      sourceEnvelope,
      ...review,
      sourceBorderContact: 1,
      subjectContrast: null,
      toneSample,
    };
    return { analysis, cutoutMs: performance.now() - tCutout0 };
  }

  const workingAlpha = outcome.alpha;
  const cutoutMethod = outcome.method;
  const hasFace = Boolean(outcome.faceGrid);
  const details = outcome.details ?? null;
  const rawSeed = outcome.seedAlpha;

  let seedGrid: SubjectCutoutGrid;
  let seed: Uint8Array;
  if (cutoutMethod === 'plain-background' || rawSeed?.length === workingW * workingH) {
    seedGrid = { width: workingW, height: workingH };
    seed = rawSeed && rawSeed.length === workingW * workingH ? rawSeed.slice() : workingAlpha.slice();
  } else {
    seedGrid = subjectCutoutGrid(workingW, workingH);
    seed = new Uint8Array(seedGrid.width * seedGrid.height);
    for (let y = 0; y < seedGrid.height; y += 1) {
      for (let x = 0; x < seedGrid.width; x += 1) {
        const px = Math.min(workingW - 1, Math.floor((x + 0.5) * workingW / seedGrid.width));
        const py = Math.min(workingH - 1, Math.floor((y + 0.5) * workingH / seedGrid.height));
        seed[y * seedGrid.width + x] = rawSeed?.length === seed.length
          ? rawSeed[y * seedGrid.width + x]!
          : workingAlpha[py * workingW + px]!;
      }
    }
  }

  const sanity = maskSanity(workingAlpha, { width: workingW, height: workingH });
  const maxEdgeContact = measureMaxSourceEdgeContact(workingAlpha, { width: workingW, height: workingH });
  const sourceBorderContact = Math.max(sanity.borderContact, maxEdgeContact);
  const featureless = isBackgroundFeaturelessV1(workingW, workingH, workingRgba, workingAlpha);
  const floatWorkingAlpha = new Float32Array(workingAlpha.length);
  for (let i = 0; i < workingAlpha.length; i += 1) floatWorkingAlpha[i] = workingAlpha[i]! / 255;
  const subjectEv = measureSourceSubject(
    floatWorkingAlpha,
    { width: workingW, height: workingH },
    1,
    { status: 'ok', reason: null },
    workingRgba,
  );

  const review = reviewCatalogueSegmentation({
    method: cutoutMethod,
    matteConfidence: openedPixels?.unsureOutline ? 'low' : assessSubjectMatteConfidenceV1({ width: workingW, height: workingH, rgba: workingRgba, subjectAlpha: workingAlpha, method: cutoutMethod, hasFace }),
    sanity,
    sourceBorderContact,
    featureless,
    hasSweep: sweep !== null,
    contrast: subjectEv.contrast,
    busyScene,
    // The selected portrait can carry a face grid even when the wider portrait evidence is weak.
    hasPerson: hasPerson || (cutoutMethod === 'portrait' && hasFace),
  });

  const toneSample = measureProductToneSample({
    id: cacheKey,
    width: workingW,
    height: workingH,
    rgba: workingRgba,
    subjectAlpha: workingAlpha,
    sweep,
    includeInSetMedian: review.segmentationStatus === 'ok',
  });

  const analysis: WorkingAnalysis = {
    width: doc.width,
    height: doc.height,
    originalWidth,
    originalHeight,
    colorProfile,
    cutoutMethod,
    seed,
    seedGrid,
    details,
    sweep,
    sourceEnvelope,
    ...review,
    sourceBorderContact,
    subjectContrast: subjectEv.contrast ?? null,
    toneSample,
    ...(hardwareTone && review.segmentationStatus === 'ok' ? { anchorEvidence: extractToneAnchors({
      width: workingW, height: workingH, rgba: workingRgba, subjectAlpha: workingAlpha,
      backdrop: { uniformFraction: productBackground({ width: workingW, height: workingH, rgba: workingRgba }).uniformFraction,
        cleanSweep: sweep?.cleanSweep },
    }) } : {}),
  };
  return { analysis, cutoutMs: performance.now() - tCutout0 };
}

export async function warmCatalogueEditor(analysisCacheMb?: string): Promise<void> {
  analysisCache.setMaxBytes(resolveAnalysisCacheMaxBytes(analysisCacheMb));
  const compositor = ensureCompositor();
  compositor.warmSubjectCutoutGpuRefiner();
  if (!runtimeWarmed) {
    const controller = new AbortController();
    await warmSubjectCutoutRuntime(controller.signal);
    runtimeWarmed = true;
  }
}

export async function analyzeSourceInBrowser(request: AnalyzeSourceRequest): Promise<AnalyzeSourceResponse> {
  const compositor = ensureCompositor();
  const controller = new AbortController();
  const t0 = performance.now();
  const loaded = await fetchSourceDocument(compositor, request.blobUrl, request.fileName);
  const decodeMs = performance.now() - t0;
  try {
    const { analysis, cutoutMs } = await computeWorkingAnalysisForDocument(
      compositor,
      loaded.document,
      loaded.openedPixels,
      loaded.originalWidth,
      loaded.originalHeight,
      loaded.colorProfile,
      request.cacheKey,
      controller.signal,
      request.hardwareTone,
    );
    await analysisCache.put(request.cacheKey, renderAnalysis(analysis));
    return {
      width: analysis.width,
      height: analysis.height,
      originalWidth: analysis.originalWidth,
      originalHeight: analysis.originalHeight,
      colorProfile: analysis.colorProfile,
      segmentationStatus: analysis.segmentationStatus,
      segmentationReason: analysis.segmentationReason,
      cutoutMethod: analysis.cutoutMethod,
      sourceBorderContact: analysis.sourceBorderContact,
      sourceEnvelope: analysis.sourceEnvelope,
      toneSample: analysis.toneSample,
      ...(analysis.anchorEvidence ? { anchorEvidence: analysis.anchorEvidence } : {}),
      timingsMs: { decodeMs, cutoutMs },
    };
  } finally {
    compositor.resources.disposeAll();
  }
}

/** Header naming each part's byte length; editorSession.ts splits the body by it (same literal there). */
const OUTPUT_PART_LENGTHS_HEADER = 'x-catalogue-part-lengths';

/**
 * Posts one rendered size's parts as a single Blob body. Chromium uploads an ArrayBuffer body to the loopback
 * origin about 7x slower than a Blob of the same bytes (9 MB per 1000x1000 size: ~210 ms against ~30 ms), and
 * one request beats three. The Blob takes its own copy, so the caller may reuse the views afterwards.
 */
async function postRenderedOutput(url: string, parts: readonly ArrayBufferView[]): Promise<void> {
  // Rendered views are never SharedArrayBuffer-backed, which is all BlobPart's ArrayBuffer typing excludes.
  const body = new Blob(parts as ArrayBufferView<ArrayBuffer>[]);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', [OUTPUT_PART_LENGTHS_HEADER]: parts.map(part => part.byteLength).join(',') },
    body,
  });
  if (!res.ok) throw new Error(`Failed posting binary output (${res.status})`);
}

/** A mask as large as it stands in the output, for checks that count output pixels. */
function atScale(mask: Uint8Array, from: Size, scale: number): { alpha: Float32Array; size: Size } {
  const size = { width: Math.max(1, Math.round(from.width * scale)), height: Math.max(1, Math.round(from.height * scale)) };
  return { alpha: Float32Array.from(resampleAlphaArea(mask, from.width, from.height, size.width, size.height), v => v / 255), size };
}

export async function renderCandidateInBrowser(request: RenderCandidateRequest): Promise<RenderCandidateResponse> {
  const compositor = ensureCompositor();
  const controller = new AbortController();
  const backgroundRgb = parseHexBackgroundColor(request.backgroundHex);
  const targetFill = 1 - 2 * request.margin;

  const tDecode0 = performance.now();
  const loaded = await fetchSourceDocument(compositor, request.blobUrl, request.fileName);
  const decodeMs = performance.now() - tDecode0;

  let cutoutMs = 0;
  let gpuRefineMs = 0;
  let toneMs = 0;
  let compositeMs = 0;
  let transferMs = 0;

  try {
    const tCutout0 = performance.now();
    let cached = await analysisCache.take(request.cacheKey, loaded.document);
    if (cached) {
      cutoutMs = performance.now() - tCutout0;
    } else {
      const computed = await computeWorkingAnalysisForDocument(
        compositor,
        loaded.document,
        loaded.openedPixels,
        loaded.originalWidth,
        loaded.originalHeight,
        loaded.colorProfile,
        request.cacheKey,
        controller.signal,
      );
      cached = renderAnalysis(computed.analysis);
      cutoutMs = computed.cutoutMs;
      await analysisCache.put(request.cacheKey, cached, false);
    }

    const { width, height } = loaded.document;
    const tRefine0 = performance.now();
    let fullAlpha: Uint8Array;
    if (cached.cutoutMethod === 'alpha-input' && loaded.openedPixels) {
      fullAlpha = new Uint8Array(width * height);
      for (let i = 0; i < fullAlpha.length; i += 1) {
        fullAlpha[i] = solidSourceAlpha(loaded.openedPixels.data[i * 4 + 3]!);
      }
    } else if (cached.seed && cached.seedGrid) {
      let refined = await compositor.refineSubjectCutoutGpu(loaded.document, cached.seed, cached.seedGrid);
      if (!refined || refined.length !== width * height) {
        refined = new Uint8Array(width * height);
        for (let y = 0; y < height; y += 1) {
          const sy = Math.min(cached.seedGrid.height - 1, Math.floor((y + 0.5) * cached.seedGrid.height / height));
          for (let x = 0; x < width; x += 1) {
            const sx = Math.min(cached.seedGrid.width - 1, Math.floor((x + 0.5) * cached.seedGrid.width / width));
            refined[y * width + x] = cached.seed[sy * cached.seedGrid.width + sx]!;
          }
        }
      }
      if (cached.details) applyCutoutDetailMask(refined, width, height, cached.details);
      fullAlpha = refined;
    } else {
      fullAlpha = new Uint8Array(width * height);
      fullAlpha.fill(255);
    }
    gpuRefineMs = performance.now() - tRefine0;

    let fullRgba: Uint8Array;
    if (loaded.openedPixels) {
      fullRgba = cached.cutoutMethod === 'alpha-input'
        ? flattenStraightAlphaOverColor(loaded.openedPixels.data, backgroundRgb)
        : loaded.openedPixels.data;
    } else {
      fullRgba = compositor.readCompositePixelsSrgb(loaded.document).data;
    }
    compositor.resources.disposeAll();
    // An outline that took in old backdrop, or left product out, is redrawn where the photo's own edge runs.
    const outline = cached.cutoutMethod === 'none' || cached.cutoutMethod === 'alpha-input' ? null
      : mendOutline({ width, height, rgba: fullRgba }, fullAlpha, backgroundRgb);
    if (outline) fullAlpha = outlineAtFullSize({ width, height, rgba: fullRgba }, outline.mask) ?? outline.mask;
    // On the photo as it came, before any tone change. A photo with its own transparency is trimmed to its product on purpose.
    const renderNotes = cached.cutoutMethod === 'none' || cached.cutoutMethod === 'alpha-input' ? []
      : prepareRenderNotes(findProductCuts({ width, height, rgba: fullRgba }, fullAlpha, cached.sweep));

    const tTone0 = performance.now();
    const backdrop = request.toneAdjustment?.backdrop;
    if (cached.cutoutMethod === 'none' && backdrop && !backdrop.identity && cached.sweep) {
      const mask = toneRegionMasks(width, height, cached.sweep, request.toneAdjustment!).backdrop;
      if (mask) {
        fullRgba = fullRgba.slice();
        blendToneRegion(fullRgba, mask, buildToneChannelLuts(backdrop));
      }
    }
    const hardwareTone = isHardwareAdjustment(request.toneAdjustment) ? request.toneAdjustment : null;
    if (hardwareTone && !hardwareTone.identity) {
      if (cached.cutoutMethod === 'none' || cached.segmentationStatus !== 'ok') throw new Error('Hardware tone requires a verified product matte');
      const corrected = applyAnchorTone(fullRgba, width, fullAlpha, hardwareTone);
      if (countNewClipping(fullRgba, corrected)) throw new Error('Hardware tone introduced clipping');
      fullRgba = corrected;
    }
    const toneLuts = request.toneAdjustment && !request.toneAdjustment.identity && !hardwareTone
      ? buildToneChannelLuts(request.toneAdjustment)
      : null;
    toneMs = performance.now() - tTone0;

    let sourceCutoutCoverage: number | null = null;
    let sourceCutoutNormBbox: Rect | null = null;
    let productBounds: Rect | null = null;
    let sourceBorderContact = cached.sourceBorderContact;
    let perimeterBorderContact = cached.sourceBorderContact;
    if (cached.cutoutMethod !== 'none') {
      const fullSanity = maskSanity(fullAlpha, { width, height });
      sourceCutoutCoverage = fullSanity.coverage;
      productBounds = wholeProductBounds(fullAlpha, { width, height });
      if (productBounds) {
        sourceCutoutNormBbox = {
          x: productBounds.x / width,
          y: productBounds.y / height,
          width: productBounds.width / width,
          height: productBounds.height / height,
        };
      }
      if (cached.cutoutMethod !== 'alpha-input') {
        perimeterBorderContact = fullSanity.borderContact;
        const fullMaxEdge = measureMaxSourceEdgeContact(fullAlpha, { width, height });
        sourceBorderContact = Math.max(fullSanity.borderContact, fullMaxEdge);
      } else {
        perimeterBorderContact = 0;
        sourceBorderContact = 0;
      }
    }

    const tComp0 = performance.now();
    const shadowPresetId = request.shadow === 'none' ? 'none' : 'contact-soft';
    const presetHash = await canonicalPresetHash(SHADOW_PRESETS[shadowPresetId]);
    const renderedSizes: RenderCandidateSizeResult[] = [];
    const cropVariants = request.approvedCropAnchor && planPresentationCropVariants({
      source: { width, height }, sourceResized: loaded.resized, sizes: request.sizes,
      subject: cached.segmentationStatus === 'ok' && perimeterBorderContact <= 0.025 ? productBounds : null,
      margin: request.margin, anchor: request.approvedCropAnchor,
      mark: request.markBinding, markSize: request.markSize ?? null,
    });

    let productBox: Rect | null = null;
    if (productBounds && cached.segmentationStatus === 'ok' && cached.cutoutMethod !== 'alpha-input' && request.baseline === undefined) {
      const working = localMethodWorkingSource({ width, height, rgba: fullRgba });
      productBox = productBesideNativeShadow({ width, height }, productBounds, working,
        resampleAlphaArea(fullAlpha, width, height, working.width, working.height), estimateStudioSweepField(working));
    }

    // The speck check reads only the source outline: computed once, on the first size that needs it.
    let sourceSpeck: boolean | undefined;
    for (const target of request.sizes) {
      const targetSize: Size = { width: target.width, height: target.height };
      const shadow = cached.segmentationStatus === 'ok' ? request.shadow : 'none';
      const cropAnchor = cropVariants ? cropVariants.get(target.name) : undefined;
      const linked = cropAnchor?.mode === 'linked';
      const shadowPlacement = !linked && productBounds && productBox
        ? prepareShadowPlacement({ width, height }, productBounds, productBox, target, request.margin) : undefined;
      const renderedProgram = await runPresentationFrame({
        source: { width, height, data: fullRgba },
        sourceSha256: request.cacheKey,
        subject: fullAlpha,
        width: target.width,
        height: target.height,
        margin: request.margin,
        background: backgroundRgb,
        shadow: shadow === 'none' ? 'remove' : shadow === 'rebuild' ? 'add' : 'keep',
        toneSync: request.toneAdjustment ? 'set-median' : 'preserve',
        mark: request.markBinding,
        ...(request.baseline !== undefined ? { baseline: { fraction: request.baseline, admitted: cached.cutoutMethod !== 'none' && cached.segmentationStatus === 'ok',
          clipped: sourceBorderContact > 0.025, markBox: target.markBox } } : {}),
        cropAnchor,
        ...(shadowPlacement ? { placement: shadowPlacement } : {}),
        render(source, frame, policies, transform) {
          const padding = frame.padding;
          if (typeof padding === 'string') throw new Error('Presentation background must be a colour.');
          const evidence = frameSubjectOnBackground({
            width: source.width,
            height: source.height,
            rgba: source.data,
            subjectAlpha: fullAlpha,
            background: padding,
            shadow: policies.shadow === 'remove' ? 'none' : policies.shadow === 'add' ? 'rebuild' : 'keep',
            sweep: cached.sweep,
            toneLuts,
            targetSize: { width: frame.width, height: frame.height },
            targetFill: 1 - 2 * (frame.margin ?? request.margin),
            ...(transform ? { transform } : {}),
            leaveOutTornShadow: true,
            ...PREPARE_FRAME_OPTIONS,
          });
          return { raster: { width: evidence.width, height: evidence.height, data: evidence.rgba }, evidence };
        },
      });
      const framed = { ...renderedProgram.evidence, rgba: renderedProgram.raster.data };
      const expectedBox = linked ? cropAnchor.transform.placedBox : shadowPlacement?.placedBox;
      const expectedFill = expectedBox
        ? Math.max((expectedBox.right - expectedBox.left) / target.width, (expectedBox.bottom - expectedBox.top) / target.height)
        : targetFill;

      const profile = {
        ...MARKETPLACE_PROFILES.shopify,
        id: 'catalogue',
        label: 'Shop presentation',
        sourceStatus: 'owner-supplied' as const,
        exportCanvas: targetSize,
        adaptiveCanvas: false,
        square: target.width === target.height ? ('fail' as const) : ('none' as const),
        size: { minLongest: null, recommendedLongest: null, exact: targetSize },
        fill: {
          min: null,
          targetMin: Math.max(0, expectedFill - 0.025),
          targetMax: Math.min(1, expectedFill + 0.025),
          layoutTarget: expectedFill,
        },
      };
      const subjectEv: SourceSubjectEvidence = {
        borderContact: cached.cutoutMethod === 'alpha-input' ? null : (cached.cutoutMethod === 'none' ? 1 : perimeterBorderContact),
        coverage: sourceCutoutCoverage ?? 1,
        subjectLongestPx: Math.max(framed.sourceBbox.width, framed.sourceBbox.height),
        enlargement: framed.transform.scale,
        segmentation: { status: cached.segmentationStatus, reason: cached.segmentationReason },
        contrast: cached.subjectContrast ?? null,
      };
      const checked = checkMarketplaceImage({
        output: { width: framed.width, height: framed.height, data: framed.rgba },
        alpha: framed.alpha,
        resampledSource: framed.resampledSource,
        shadowFootprint: framed.shadowFootprint,
        shadowPresetId,
        profiles: [profile],
        layoutMode: framed.transform.mode,
        expectedCentre: expectedBox && {
          x: (expectedBox.left + expectedBox.right) / (2 * target.width) - 0.5,
          y: (expectedBox.top + expectedBox.bottom) / (2 * target.height) - 0.5,
        },
        subject: subjectEv,
      });

      const tTransfer0 = performance.now();
      await postRenderedOutput(target.outputPutUrl, [framed.rgba, framed.alpha, framed.shadowFootprint]);
      transferMs += performance.now() - tTransfer0;

      const renderHolds = prepareRenderHolds(outlineRenderHolds({ cutoutMethod: cached.cutoutMethod, framedBySourceBounds: !linked,
        speck: () => (sourceSpeck ??= speckSetsFraming(fullAlpha, { width, height })),
        output: { width: framed.width, height: framed.height }, outputAlpha: framed.alpha, undrawn: outline && outline.mask !== fullAlpha ? atScale(outline.mask, { width, height }, framed.transform.scale) : null }), { ...framed, outlineHeld: outline?.held });
      renderedSizes.push({
        name: target.name,
        ...(renderHolds.length ? { renderHolds } : {}),
        ...(shadowPlacement ? { expectedFramingBox: shadowPlacement.placedBox } : {}),
        ...(renderNotes.length ? { renderNotes } : {}),
        width: target.width,
        height: target.height,
        continuation: renderedProgram.continuation,
        ...(renderedProgram.baseline ? { baseline: renderedProgram.baseline } : {}),
        ...(framed.transform.mode === 'groundline' ? {
          expectedSubjectCenterY: (framed.transform.placedBox.top + framed.transform.placedBox.bottom) / (2 * target.height),
        } : {}),
        marketplaceOutput: {
          profileId: profile.id,
          path: `candidates/${target.name}`,
          format: 'png',
          presetHash,
          // The catalogue size is exact, so the canvas is fixed and the full-canvas scale is the scale used.
          canvasChoice: { ...targetSize, reason: 'fixed', fullScale: framed.transform.scale, scale: framed.transform.scale },
          metrics: checked.metrics,
          verdict: checked.verdicts[0]!,
        },
      });
    }
    compositeMs = performance.now() - tComp0;

    return {
      width,
      height,
      colorProfile: cached.colorProfile,
      segmentationStatus: cached.segmentationStatus,
      segmentationReason: cached.segmentationReason,
      ...(cached.holdReason ? { holdReason: cached.holdReason } : {}),
      cutoutMethod: cached.cutoutMethod,
      sourceBorderContact,
      sourceCutoutCoverage,
      sourceCutoutNormBbox,
      sourceEnvelope: cached.sourceEnvelope,
      renderedSizes,
      transferMs,
      timingsMs: { decodeMs, cutoutMs, gpuRefineMs, toneMs, compositeMs },
    };
  } finally {
    compositor.resources.disposeAll();
  }
}

export function disposeCatalogueEditor(): void {
  analysisCache.clear();
  resetRetainedSubjectCutoutRuntime();
  sharedCompositor?.dispose();
  sharedCompositor = null;
  runtimeWarmed = false;
}
