import type { Compositor } from '@/engine/Compositor';
import { withNewOpVersionedParams } from '@/engine/ops/registry';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { scaleCreativeAssignmentNodeV1 } from '@/lib/automation/agent/creativePartner/documentUnits';
import type { CutoutDetailMask } from '@/lib/marketplace/cutoutDetails';
import type { CutoutOpeningPlan } from '@/lib/automation/agent/creativePartner/regions/replacementSubjectMatte';
import type { SubjectCutoutGrid } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutGrid';
import { SET_FRAMING_COPY } from '@/lib/automation/agent/creativePartner/setFramingCopy';
import type { AskSetBackgroundFillIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { ImageToneAdjustment } from '@/lib/marketplace/toneMatch';
import {
  extractGroundedContactShadowAlpha8,
  tightenSubjectEdgeSpill,
  upsampleAlpha8Bilinear,
} from '@/lib/selection/subjectMattePreparation';
import type { HairMap } from '@/lib/selection/hairMap';
import { planDocumentGeometryResources } from '@/engine/documentGeometryResources';
import { hasSetGeometry, withoutSetGeometry } from '@/lib/automation/agent/creativePartner/setPhotoGeometry';
import { publishPointMove, type PointMovePlan } from '@/lib/document/canvasPointMoves';
import { planDocumentGeometry, planPhotoPlacement, type DocumentGeometryPlan } from '@/lib/document/documentGeometry';
import { canApplyCropTip } from '@/tools/cropGeometry';
import { aiMadeIn } from '@/lib/layer/aiMade';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore, type DocumentMutationOptions } from '@/state/editorStore';
import {
  applySetPreviewOperationsRgba,
  prepareAskFramedToneRegions,
  prepareAskToneRegions,
  renderAskRegionalTone,
  renderAskToneRegions,
  renderSetTilePreviewInWorker,
} from './askSetWorkerOps';
import { FRAME_FREE_EFFECTS } from './frameFreeEffects';
import { askPreparationWorkerClient } from './askPreparationWorkerClient';
import { askSetFrame, cutAskSetFrame, frameRedraws } from './askSetFrame';
import { renderLocalBackground } from '@/lib/automation/generalImage/methodLocalPixels';
import { uploadMergedPixels } from '@/ui/canvas/keptPixelBounds';
import { ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetReviewCopy';

export interface AskSetWorkingCutoutSeed {
  readonly workingWidth: number;
  readonly workingHeight: number;
  readonly workingAlpha: Uint8Array;
  readonly sourceAlphaCutout?: boolean;
  readonly seed: Uint8Array | null;
  readonly seedGrid: SubjectCutoutGrid | null;
  readonly details: CutoutDetailMask | null;
  readonly hasFace: boolean;
  /** Where the look that saw the face saw hair. */
  readonly hair?: HairMap | null;
  /** The face check could not run: `hasFace` false does not mean there is nobody. */
  readonly faceUnchecked?: boolean;
  /** `litBackdropCutout` ran and kept enclosed areas, so the release never opens them. */
  readonly litBackdropChecked?: boolean;
  /** Enclosed openings decided once on the fixed 512-px grid for both draft and full-size Keep. */
  readonly openings?: CutoutOpeningPlan;
  readonly matteConfidence: 'high' | 'low' | 'none';
  readonly sourceBorderContact: number;
}

export interface AskSetFullSizeApplyRequest {
  readonly label: string;
  readonly expectedDocument?: Document;
  readonly mutation?: DocumentMutationOptions;
  readonly operations: readonly CreativeAssignmentOperationValueV1[];
  readonly backgroundFill?: AskSetBackgroundFillIntent | null;
  readonly toneAdjustment?: ImageToneAdjustment | null;
  readonly cutout?: AskSetWorkingCutoutSeed | null;
  /** The size the crop and straighten in `operations` were written in; the document's own when left out. */
  readonly geometrySize?: { readonly width: number; readonly height: number };
}

/** A photo a set match redraws: another light on its paper, a small turn, or a frame past its edge. Null for any other frame. */
async function carriedPhoto(renderer: Compositor, document: Document, request: Pick<AskSetFullSizeApplyRequest, 'operations' | 'geometrySize'>) {
  const frame = askSetFrame(document, request.operations, request.geometrySize);
  if (!frame || !frameRedraws(frame, document)) return null;
  if (Math.max(frame.width, frame.height) > (renderer.caps?.maxTextureSize ?? Infinity)) throw new Error(ASK_SET_REVIEW_COPY.noteCropRefused);
  // A large photo takes a second to read and draw, so neither may hold the window.
  // The reader is loaded first: loaded only during a read, it would read what the window has drawn in the meantime.
  const pixels = async () => (await renderer.loadAsyncReadback?.() && await renderer.readCompositePixelsSrgbAsync(document) || renderer.readCompositePixelsSrgb(document)).data;
  const size = { width: document.width, height: document.height };
  const { width, height, data } = await askPreparationWorkerClient.cutSetFrame(await pixels(), size, frame) ?? cutAskSetFrame(await pixels(), size, frame);
  const move = planDocumentGeometry(document, { ...frame, pastEdges: true });
  return { width, height, rgba: data, alpha: null, move: move.kind === 'planned' ? move : null };
}

/**
 * The step a set draft's crop and straighten make, or null when they leave the photo whole. A crop here only moves the
 * photo's layers under a smaller frame; no pixel is rewritten. A mask would have to be redrawn, with its own History
 * bytes, so such a photo is refused rather than kept with its mask out of place. The draft is cut from the photo as it
 * looks now, so a photo is refused too when the smaller frame would lay a vignette, grain or speckle already on it out
 * again, or when it is not the shape the draft was read in (a file whose orientation only opening it applies).
 */
function frameAskSetDocument(renderer: Compositor, document: Document, request: Pick<AskSetFullSizeApplyRequest, 'operations' | 'geometrySize'>): DocumentGeometryPlan | null {
  const reviewed = request.geometrySize ?? document;
  // A smaller version rounds each side by itself, up to half a pixel.
  if (hasSetGeometry(request.operations)
    && Math.abs(document.width * reviewed.height - document.height * reviewed.width) > (reviewed.width + reviewed.height) / 2) throw new Error(ASK_SET_REVIEW_COPY.noteCropRefused);
  const frame = askSetFrame(document, request.operations, request.geometrySize);
  if (!frame) return null;
  if (frame.tip && !canApplyCropTip(document, frame.angle ?? 0, frame.tip)) throw new Error(ASK_SET_REVIEW_COPY.noteCropRefused);
  const plan = planDocumentGeometry(document, frame);
  if (plan.kind === 'no-op') return null;
  const laidOutAgain = document.layers.some(layer => layer.visible && (layer.blendMode === 'dissolve' || layer.blendMode === 'legacy-dissolve'
    || layer.type !== 'raster' && layer.effects.some(effect => effect.enabled && !FRAME_FREE_EFFECTS.has(effect.type))));
  if (plan.kind === 'refused' || laidOutAgain || planDocumentGeometryResources(plan).beforePlan.length > 0
    || Math.max(plan.outputSize.w, plan.outputSize.h) > (renderer.caps?.maxTextureSize ?? Infinity)) throw new Error(ASK_SET_REVIEW_COPY.noteCropRefused);
  return plan;
}

export function sampleAskSetDocumentPixels(
  renderer: Compositor,
  document: Document,
  maxEdge = 768,
): { readonly width: number; readonly height: number; readonly data: Uint8Array } {
  const sampler = renderer.createDraftThumbnailSampler(document, maxEdge);
  if (!sampler) throw new Error('Could not sample photo preview.');
  try {
    const sampled = sampler.sample(document);
    return { width: sampled.width, height: sampled.height, data: sampled.data.slice() };
  } finally {
    sampler.dispose();
  }
}

function buildAdjustmentLayerForDocument(
  document: Document,
  label: string,
  operations: readonly CreativeAssignmentOperationValueV1[],
) {
  if (operations.length === 0) return null;
  const scale = Math.max(document.width, document.height) / 1500;
  const effects = operations.map(op => {
    const node = mapCreativeAssignmentTreatmentV1(op, crypto.randomUUID());
    if (!node) throw new Error('Unsupported adjustment in set draft.');
    scaleCreativeAssignmentNodeV1(node, scale);
    // A set Keep is a new edit: the op's newer rules (edge-safe Sharpen, Clarity) apply, as on one photo.
    node.params = withNewOpVersionedParams(node.type, node.params);
    return node;
  });
  return createAdjustmentLayer({
    name: label,
    width: document.width,
    height: document.height,
    effects,
  });
}

async function computeFullSizeBackgroundFillRgba(
  renderer: Compositor,
  before: Document,
  bgFill: AskSetBackgroundFillIntent,
  cutout: AskSetWorkingCutoutSeed,
  toneAdjustment: ImageToneAdjustment | null,
) {
  const { width, height } = before;
  const fullComposite = renderer.readCompositePixelsSrgb(before);
  const fullRgba = fullComposite.data;

  const workingSample = renderer.captureCompositeSample(before, Math.max(cutout.workingWidth, cutout.workingHeight));
  const validWorkingPixels = workingSample.width === cutout.workingWidth && workingSample.height === cutout.workingHeight
    ? workingSample.data
    : null;

  const tightenedWorking = !cutout.sourceAlphaCutout && validWorkingPixels
    ? tightenSubjectEdgeSpill(cutout.workingWidth, cutout.workingHeight, validWorkingPixels, cutout.workingAlpha)
    : cutout.workingAlpha;
  const shadowWorking = !cutout.sourceAlphaCutout && !bgFill.transparent && !cutout.hasFace && validWorkingPixels
    ? extractGroundedContactShadowAlpha8(cutout.workingWidth, cutout.workingHeight, validWorkingPixels, cutout.workingAlpha, {
        hasFace: cutout.hasFace,
      })
    : null;

  let fullAlpha: Uint8Array | null = cutout.sourceAlphaCutout
    ? Uint8Array.from({ length: width * height }, (_, i) => fullRgba[i * 4 + 3]!)
    : null;
  if (!cutout.sourceAlphaCutout && cutout.seed && cutout.seedGrid) {
    fullAlpha = await renderer.refineSubjectCutoutGpu(before, cutout.seed, cutout.seedGrid);
  }
  const tightenedFull = cutout.sourceAlphaCutout ? null : upsampleAlpha8Bilinear(
    tightenedWorking,
    cutout.workingWidth,
    cutout.workingHeight,
    width,
    height,
  );
  if (!fullAlpha || fullAlpha.length !== width * height) {
    if (!tightenedFull) throw new Error(ASK_SET_SUBJECT_NOT_SEPARATED);
    fullAlpha = tightenedFull;
  } else if (tightenedFull) {
    fullAlpha = fullAlpha.slice();
    if (cutout.details) {
      const { applyCutoutDetailMask } = await import('@/lib/marketplace/cutoutDetails');
      applyCutoutDetailMask(fullAlpha, width, height, cutout.details);
    }
    for (let i = 0; i < fullAlpha.length; i += 1) {
      if (tightenedFull[i] === 0 && fullAlpha[i]! <= 44) fullAlpha[i] = 0;
    }
  }
  // The working matte is smoothed and enlarged, and the refinement reaches only a few working pixels: the backdrop it
  // carried (the wall inside a handle, a band along the outline) comes along. Enclosed openings are decided once on the
  // fixed 512-px grid (shared with the draft), while the edge itself is refined at full size. Arms and hair around a
  // face enclose skin-toned and blurred background that colour cannot settle.
  if (!cutout.sourceAlphaCutout && !cutout.hasFace && !cutout.faceUnchecked) {
    const { NO_CUTOUT_OPENINGS, planCutoutOpenings, releaseBackdropInMatte } = await import('@/lib/automation/agent/creativePartner/regions/replacementSubjectMatte');
    const openings = cutout.openings
      ?? (cutout.litBackdropChecked
        ? NO_CUTOUT_OPENINGS
        : validWorkingPixels
          ? planCutoutOpenings(cutout.workingWidth, cutout.workingHeight, validWorkingPixels, cutout.workingAlpha)
          : planCutoutOpenings(width, height, fullRgba, fullAlpha));
    releaseBackdropInMatte(width, height, fullRgba, fullAlpha, openings);
  }
  // Single hairs are finer than the working matte: they are read from the photo at its own size.
  if (cutout.hasFace && cutout.hair && !cutout.sourceAlphaCutout) {
    const { runStrandsWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
    fullAlpha = await runStrandsWorker(fullAlpha, { width, height, data: fullRgba.slice() }, cutout.hair, new AbortController().signal).catch(() => null) ?? fullAlpha;
  }
  if (shadowWorking) {
    const shadowFull = upsampleAlpha8Bilinear(
      shadowWorking,
      cutout.workingWidth,
      cutout.workingHeight,
      width,
      height,
    );
    for (let i = 0; i < fullAlpha.length; i += 1) {
      if (shadowFull[i]! > fullAlpha[i]!) fullAlpha[i] = shadowFull[i]!;
    }
  }

  const [
    { estimateStudioSweepField },
    { buildToneChannelLuts },
  ] = await Promise.all([
    import('@/lib/marketplace/plainBackgroundCutout'),
    import('@/lib/marketplace/toneMatch'),
  ]);

  const sweep = !cutout.sourceAlphaCutout && validWorkingPixels
    ? estimateStudioSweepField({ width: cutout.workingWidth, height: cutout.workingHeight, data: validWorkingPixels })
    : null;
  const toneLuts = toneAdjustment && !toneAdjustment.regional && !toneAdjustment.identity
    ? buildToneChannelLuts(toneAdjustment)
    : null;

  return renderLocalBackground({ width, height, rgba: fullRgba, subjectAlpha: fullAlpha,
    fill: bgFill, targetSize: bgFill.frameSize, hasFace: cutout.hasFace, sourceBorderContact: cutout.sourceBorderContact,
    matteConfidence: cutout.matteConfidence, sweep, toneLuts, sourceAlphaCutout: cutout.sourceAlphaCutout,
    backgroundSample: { width: workingSample.width, height: workingSample.height, rgba: workingSample.data } });
}

export const ASK_SET_SUBJECT_NOT_SEPARATED = "I couldn't separate this subject cleanly; open it and mark it with Brush.";

function stageAskSetToneMasks(
  renderer: Compositor,
  document: Document,
  regions: Awaited<ReturnType<typeof prepareAskToneRegions>>,
  maskWidth: number,
  maskHeight: number,
) {
  const { width, height } = document;
  const maskedLayers = regions.map(region => ({
    layer: { ...buildAdjustmentLayerForDocument(document, ASK_SET_REVIEW_COPY.toneLayerName[region.name], region.operations)!, hasMask: true },
    mask: region.coverage,
  }));
  return {
    layers: maskedLayers.map(item => item.layer),
    bytes: maskedLayers.reduce((bytes, item) => bytes + item.mask.byteLength, 0),
    install: () => {
      for (const { layer, mask } of maskedLayers) {
        const full = upsampleAlpha8Bilinear(mask, maskWidth, maskHeight, width, height);
        renderer.resources.ensureLayerSourceTexture(layer);
        renderer.uploadMaskDataTopDown(layer.id, width, height, Float32Array.from(full, coverage => coverage / 255));
      }
    },
    dispose: () => {
      for (const { layer } of maskedLayers) renderer.resources.dispose(layer.id);
    },
  };
}

function commitAskSetResources(
  renderer: Compositor,
  label: string,
  before: Document,
  after: Document,
  install: () => void,
  dispose: () => void,
  bytes: number,
  mutation?: DocumentMutationOptions,
  move?: PointMovePlan | null,
): Document | null {
  const undo = () => {
    dispose();
    renderer.invalidate();
  };
  const redo = () => {
    try {
      install();
      renderer.invalidate();
    } catch (error) {
      undo();
      throw error;
    }
  };
  redo();
  let committed = false;
  try {
    const publish = () => useEditorStore.getState().commitCompletedDocumentResourceCommand(label, before, after, redo, undo, [], bytes, mutation);
    committed = Boolean(move ? publishPointMove(move, publish) : publish());
    return committed ? useEditorStore.getState().document : null;
  } finally {
    if (!committed) undo();
  }
}

/**
 * Applies a reviewed set-tile draft at full resolution on the active document as one History
 * command, preserving non-destructive adjustment nodes and original base-layer pixels.
 */
export async function applyAskSetFullSizeToActiveDocument(
  renderer: Compositor,
  request: AskSetFullSizeApplyRequest,
): Promise<Document | null> {
  const before = useEditorStore.getState().document;
  if (!before || (request.expectedDocument && before !== request.expectedDocument)) {
    return null;
  }
  if (before.selection || before.layers.some(layer => layer.visible && layer.locked)) {
    throw new Error('Unlock the photo and clear its selection first.');
  }

  // No matte means no clean separation: like single-photo Ask, refuse instead of keeping a tone-only result.
  if (request.backgroundFill && !request.cutout) throw new Error(ASK_SET_SUBJECT_NOT_SEPARATED);
  if (request.backgroundFill?.frameToShorterSide && request.cutout?.matteConfidence !== 'high') {
    throw new Error(SET_FRAMING_COPY.incompleteSubject);
  }
  const label = request.label.trim() || 'Set edit';
  const reshapes = hasSetGeometry(request.operations);
  if (reshapes && (request.backgroundFill || request.toneAdjustment?.regional)) throw new Error('Unsupported adjustment in set draft.');
  const carried = reshapes ? await carriedPhoto(renderer, before, request) : null;
  if (reshapes && !carried) {
    const move = frameAskSetDocument(renderer, before, request), framed = move?.after ?? before;
    const adjustmentLayer = buildAdjustmentLayerForDocument(framed, label, withoutSetGeometry(request.operations));
    if (framed === before && !adjustmentLayer) return before;
    const after = adjustmentLayer ? { ...framed, activeLayerId: adjustmentLayer.id, layers: [...framed.layers, adjustmentLayer] } : framed;
    return commitAskSetResources(renderer, label, before, after, () => undefined, () => undefined, 0, request.mutation, move);
  }
  if (!carried && (!request.backgroundFill || !request.cutout)) {
    const adjustment = request.toneAdjustment;
    if (adjustment?.regional && (!adjustment.identity || (adjustment.backdrop && !adjustment.backdrop.identity))) {
      const sampled = renderer.captureCompositeSample(before, 768);
      const regions = await prepareAskToneRegions(sampled.data, sampled.width, sampled.height, adjustment,
        request.cutout?.workingAlpha, request.cutout?.workingWidth, request.cutout?.workingHeight);
      if (useEditorStore.getState().document !== before) return null;
      if (regions.length) {
        const masked = stageAskSetToneMasks(renderer, before, regions, sampled.width, sampled.height);
        const extra = buildAdjustmentLayerForDocument(before, label, request.operations);
        const layers = [...masked.layers, ...(extra ? [extra] : [])];
        const after = { ...before, activeLayerId: layers.at(-1)!.id, layers: [...before.layers, ...layers] };
        return commitAskSetResources(renderer, label, before, after, masked.install, masked.dispose, masked.bytes, request.mutation);
      }
      if (!request.operations.length) return null;
    }
    const adjustmentLayer = buildAdjustmentLayerForDocument(before, label, request.operations);
    if (!adjustmentLayer) return before;
    const after: Document = {
      ...before,
      activeLayerId: adjustmentLayer.id,
      layers: [...before.layers, adjustmentLayer],
    };
    if (request.mutation) {
      return commitAskSetResources(renderer, label, before, after, () => undefined, () => undefined, 0, request.mutation);
    }
    const committed = useEditorStore.getState().commitDocumentChange(label, before, after, request.mutation);
    return committed ? useEditorStore.getState().document : null;
  }

  const fill = request.backgroundFill ?? null;
  const drawn = carried ?? await computeFullSizeBackgroundFillRgba(renderer, before, fill!, request.cutout!, request.toneAdjustment ?? null);
  const placed = 'transform' in drawn ? drawn.transform : null;
  const filled = 'move' in drawn ? drawn : { ...drawn, move: placed && planPhotoPlacement(before, { output: { w: drawn.width, h: drawn.height }, scale: placed.scale,
    center: { x: (drawn.width / 2 - placed.translateX) / placed.scale, y: (drawn.height / 2 - placed.translateY) / placed.scale } }) };
  const regions = request.toneAdjustment?.regional && filled.alpha
    ? await prepareAskFramedToneRegions(filled.alpha, request.toneAdjustment, Boolean(fill?.preserveBackground && !fill.transparent))
    : [];
  if (useEditorStore.getState().document !== before) {
    return null;
  }

  const { width, height, rgba: filledRgba } = filled;
  const resized = { ...before, width, height };
  const adjustmentLayer = buildAdjustmentLayerForDocument(resized, label, withoutSetGeometry(request.operations));
  const rasterLayer = createRasterLayer({
    name: !fill ? 'Framed Photo' : fill.transparent ? 'Cutout' : `${fill.label} Background`,
    width,
    height,
    aiMade: aiMadeIn(before),
  });
  const masked = stageAskSetToneMasks(renderer, resized, regions, width, height);
  const topLayer = adjustmentLayer ?? masked.layers.at(-1) ?? rasterLayer;
  // The cutout is the whole picture: a source layer left visible would fill its clear pixels with the old background.
  // Hidden, not removed, so the original pixels stay in the file. Every other fill is opaque and covers them.
  const sourceLayers = fill?.transparent
    ? before.layers.map(layer => (layer.parentId === null && layer.visible ? { ...layer, visible: false } : layer))
    : before.layers;
  const after: Document = {
    ...before,
    width,
    height,
    activeLayerId: topLayer.id,
    layers: [...sourceLayers, rasterLayer, ...masked.layers, ...(adjustmentLayer ? [adjustmentLayer] : [])],
  };

  return commitAskSetResources(
    renderer,
    label,
    before,
    after,
    () => {
      uploadMergedPixels(renderer, rasterLayer.id, { width, height, data: filledRgba });
      masked.install();
    },
    () => {
      useEditorStore.getState().resourceBridge?.disposeLayer(rasterLayer.id);
      masked.dispose();
    },
    filledRgba.byteLength + masked.bytes,
    request.mutation,
    filled.move,
  );
}

async function encodeRgbaPngFast(width: number, height: number, rgba: Uint8Array): Promise<Uint8Array> {
  if (typeof OffscreenCanvas !== 'undefined' && typeof ImageData !== 'undefined') {
    try {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d');
      if (ctx && typeof canvas.convertToBlob === 'function') {
        const clamped = new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength);
        ctx.putImageData(new ImageData(new Uint8ClampedArray(clamped), width, height), 0, 0);
        const blob = await canvas.convertToBlob({ type: 'image/png' });
        return new Uint8Array(await blob.arrayBuffer());
      }
    } catch {
      // Fall back to pure TypeScript PNG encoding when OffscreenCanvas is unavailable or capped.
    }
  }
  return encodeRgba8Png({ width, height, data: rgba }, { level: 1 });
}

/**
 * Renders a 1:1 native-resolution (or `maxEdge`-bounded) Before/After PNG pair for 100% edge
 * inspection without mutating the document or writing History.
 */
export async function renderAskSetInspectionPair(
  renderer: Compositor,
  document: Document,
  request: Omit<AskSetFullSizeApplyRequest, 'expectedDocument'>,
  maxEdge = Math.max(document.width, document.height),
): Promise<{
  readonly width: number;
  readonly height: number;
  readonly beforeWidth: number;
  readonly beforeHeight: number;
  readonly beforePng: Uint8Array;
  readonly afterPng: Uint8Array;
}> {
  const isNativeScale = maxEdge >= Math.max(document.width, document.height);
  const sample = isNativeScale
    ? renderer.readCompositePixelsSrgb(document)
    : renderer.captureCompositeSample(document, maxEdge);
  const beforeWidth = sample.width, beforeHeight = sample.height;
  const beforeRgba = sample.data.slice();

  if (!isNativeScale) {
    const rendered = await renderSetTilePreviewInWorker({
      width: beforeWidth, height: beforeHeight, rgba: beforeRgba,
      cutoutAlpha: request.cutout?.workingAlpha,
      cutoutWidth: request.cutout?.workingWidth, cutoutHeight: request.cutout?.workingHeight,
      sourceAlphaCutout: request.cutout?.sourceAlphaCutout,
      hasFace: request.cutout?.hasFace, faceUnchecked: request.cutout?.faceUnchecked,
      litBackdropChecked: request.cutout?.litBackdropChecked, cutoutOpenings: request.cutout?.openings,
      matteConfidence: request.cutout?.matteConfidence ?? 'none',
      sourceBorderContact: request.cutout?.sourceBorderContact ?? 0,
      backgroundFill: request.backgroundFill, toneAdjustment: request.toneAdjustment,
      operations: request.operations, geometrySize: request.geometrySize ?? document, previewMaxEdge: maxEdge,
    });
    return { width: rendered.previewWidth, height: rendered.previewHeight, beforeWidth, beforeHeight,
      beforePng: await encodeRgbaPngFast(beforeWidth, beforeHeight, beforeRgba), afterPng: rendered.afterPng };
  }

  const carried = await carriedPhoto(renderer, document, request), framed = carried ? null : frameAskSetDocument(renderer, document, request);
  if (carried || framed) {
    // The very photo Keep commits, at full size, with the draft's adjustments over it.
    const cut = carried ? { width: carried.width, height: carried.height, data: carried.rgba } : renderer.readCompositePixelsSrgb(framed!.after);
    const [beforePng, afterPng] = await Promise.all([
      encodeRgbaPngFast(beforeWidth, beforeHeight, beforeRgba),
      encodeRgbaPngFast(cut.width, cut.height, applySetPreviewOperationsRgba(cut.data.slice(), cut.width, cut.height, withoutSetGeometry(request.operations))),
    ]);
    return { width: cut.width, height: cut.height, beforeWidth, beforeHeight, beforePng, afterPng };
  }
  const unframed = request.backgroundFill?.frameToShorterSide && request.cutout?.matteConfidence !== 'high';
  const filled = request.backgroundFill && request.cutout && !unframed
    ? await computeFullSizeBackgroundFillRgba(renderer, document, request.backgroundFill, request.cutout, request.toneAdjustment ?? null)
    : { width: beforeWidth, height: beforeHeight, rgba: beforeRgba, alpha: null };
  let tonedRgba = filled.rgba;
  if (!request.backgroundFill && request.toneAdjustment?.regional) {
    tonedRgba = await renderAskRegionalTone(filled.rgba, beforeWidth, beforeHeight, request.toneAdjustment,
      request.cutout?.workingAlpha, request.cutout?.workingWidth, request.cutout?.workingHeight);
  } else if (request.backgroundFill && request.toneAdjustment?.regional && filled.alpha) {
    const regions = await prepareAskFramedToneRegions(filled.alpha, request.toneAdjustment,
      Boolean(request.backgroundFill.preserveBackground && !request.backgroundFill.transparent));
    tonedRgba = await renderAskToneRegions(filled.rgba, filled.width, filled.height, regions);
  }
  const { width, height } = filled;
  const afterRgba = !unframed && request.operations.length > 0
    ? applySetPreviewOperationsRgba(tonedRgba, width, height, request.operations)
    : tonedRgba;
  const encode = request.cutout?.sourceAlphaCutout
    ? (width: number, height: number, data: Uint8Array) => encodeRgba8Png({ width, height, data }, { level: 1 })
    : encodeRgbaPngFast;
  const [beforePng, afterPng] = await Promise.all([
    encode(beforeWidth, beforeHeight, beforeRgba),
    encode(width, height, afterRgba),
  ]);
  return { width, height, beforeWidth, beforeHeight, beforePng, afterPng };
}
