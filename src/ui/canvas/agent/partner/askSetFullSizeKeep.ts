import type { Compositor } from '@/engine/Compositor';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { scaleCreativeAssignmentNodeV1 } from '@/lib/automation/agent/creativePartner/documentUnits';
import type { CutoutDetailMask } from '@/lib/marketplace/cutoutDetails';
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
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { applyOperationsPreviewRgba, renderSetTilePreviewInWorker } from './askSetWorkerOps';
import { askSetBackgroundRgb, askSetCanFrame, askSetFrameSize, askSetTargetFill } from './askSetFraming';

export interface AskSetWorkingCutoutSeed {
  readonly workingWidth: number;
  readonly workingHeight: number;
  readonly workingAlpha: Uint8Array;
  readonly seed: Uint8Array | null;
  readonly seedGrid: SubjectCutoutGrid | null;
  readonly details: CutoutDetailMask | null;
  readonly hasFace: boolean;
  readonly matteConfidence: 'high' | 'low' | 'none';
  readonly sourceBorderContact: number;
}

export interface AskSetFullSizeApplyRequest {
  readonly label: string;
  readonly expectedDocument?: Document;
  readonly operations: readonly CreativeAssignmentOperationValueV1[];
  readonly backgroundFill?: AskSetBackgroundFillIntent | null;
  readonly toneAdjustment?: ImageToneAdjustment | null;
  readonly cutout?: AskSetWorkingCutoutSeed | null;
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
): Promise<{ width: number; height: number; rgba: Uint8Array }> {
  const { width, height } = before;
  const fullComposite = renderer.readCompositePixelsSrgb(before);
  const fullRgba = fullComposite.data;

  const workingSample = renderer.captureCompositeSample(before, Math.max(cutout.workingWidth, cutout.workingHeight));
  const validWorkingPixels = workingSample.width === cutout.workingWidth && workingSample.height === cutout.workingHeight
    ? workingSample.data
    : null;

  const tightenedWorking = validWorkingPixels
    ? tightenSubjectEdgeSpill(cutout.workingWidth, cutout.workingHeight, validWorkingPixels, cutout.workingAlpha)
    : cutout.workingAlpha;
  const shadowWorking = !bgFill.transparent && !cutout.hasFace && validWorkingPixels
    ? extractGroundedContactShadowAlpha8(cutout.workingWidth, cutout.workingHeight, validWorkingPixels, cutout.workingAlpha, {
        hasFace: cutout.hasFace,
      })
    : null;

  let fullAlpha: Uint8Array | null = null;
  if (cutout.seed && cutout.seedGrid) {
    fullAlpha = await renderer.refineSubjectCutoutGpu(before, cutout.seed, cutout.seedGrid);
  }
  const tightenedFull = upsampleAlpha8Bilinear(
    tightenedWorking,
    cutout.workingWidth,
    cutout.workingHeight,
    width,
    height,
  );
  if (!fullAlpha || fullAlpha.length !== width * height) {
    fullAlpha = tightenedFull;
  } else {
    fullAlpha = fullAlpha.slice();
    if (cutout.details) {
      const { applyCutoutDetailMask } = await import('@/lib/marketplace/cutoutDetails');
      applyCutoutDetailMask(fullAlpha, width, height, cutout.details);
    }
    for (let i = 0; i < fullAlpha.length; i += 1) {
      if (tightenedFull[i] === 0 && fullAlpha[i]! <= 44) fullAlpha[i] = 0;
    }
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
    { decontaminateSubjectForeground, frameSubjectOnBackground, replaceSubjectBackground },
  ] = await Promise.all([
    import('@/lib/marketplace/plainBackgroundCutout'),
    import('@/lib/marketplace/toneMatch'),
    import('@/lib/selection/subjectBackgroundFill'),
  ]);

  const sweep = validWorkingPixels
    ? estimateStudioSweepField({ width: cutout.workingWidth, height: cutout.workingHeight, data: validWorkingPixels })
    : null;
  const toneLuts = toneAdjustment && !toneAdjustment.identity
    ? buildToneChannelLuts(toneAdjustment)
    : null;

  const background = askSetBackgroundRgb(bgFill, workingSample.width, workingSample.height, workingSample.data, sweep);
  if (bgFill.transparent) {
    const { foreground, alpha } = decontaminateSubjectForeground({
      width,
      height,
      rgba: fullRgba,
      subjectAlpha: fullAlpha,
      background: [255, 255, 255],
      sweep,
      toneLuts,
    });
    const out = foreground.slice();
    for (let i = 0; i < alpha.length; i += 1) {
      out[i * 4 + 3] = Math.round(alpha[i]! * 255);
    }
    return { width, height, rgba: out };
  }

  if (askSetCanFrame(bgFill, cutout.hasFace, cutout.sourceBorderContact)) {
    try {
      return frameSubjectOnBackground({
        width,
        height,
        rgba: fullRgba,
        subjectAlpha: fullAlpha,
        background,
        shadow: cutout.matteConfidence === 'high' ? bgFill.shadow : 'none',
        sweep,
        toneLuts,
        targetSize: askSetFrameSize(width, height, bgFill),
        targetFill: askSetTargetFill(bgFill, width, height, fullAlpha),
      });
    } catch (error) {
      if (bgFill.frameToShorterSide || bgFill.frameShape || bgFill.preserveBackground) throw error;
      // Fall back to 1:1 replacement when framing bounds are empty.
    }
  }

  return replaceSubjectBackground({
    width,
    height,
    rgba: fullRgba,
    subjectAlpha: fullAlpha,
    background,
    shadow: cutout.matteConfidence === 'high' ? bgFill.shadow : 'none',
    sweep,
    toneLuts,
  });
}

export const ASK_SET_SUBJECT_NOT_SEPARATED = "I couldn't separate this subject cleanly; open it and mark it with Brush.";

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
  if (!request.backgroundFill || !request.cutout) {
    const adjustmentLayer = buildAdjustmentLayerForDocument(before, label, request.operations);
    if (!adjustmentLayer) return before;
    const after: Document = {
      ...before,
      activeLayerId: adjustmentLayer.id,
      layers: [...before.layers, adjustmentLayer],
    };
    const committed = useEditorStore.getState().commitDocumentChange(label, before, after);
    return committed ? useEditorStore.getState().document : null;
  }

  const filled = await computeFullSizeBackgroundFillRgba(
    renderer,
    before,
    request.backgroundFill,
    request.cutout,
    request.toneAdjustment ?? null,
  );
  if (useEditorStore.getState().document !== before) {
    return null;
  }

  const { width, height, rgba: filledRgba } = filled;
  const adjustmentLayer = buildAdjustmentLayerForDocument({ ...before, width, height }, label, request.operations);
  const rasterLayer = createRasterLayer({
    name: request.backgroundFill.transparent ? 'Cutout' : `${request.backgroundFill.label} Background`,
    width,
    height,
  });
  renderer.uploadPixelsToLayer(rasterLayer.id, width, height, filledRgba);
  const topLayer = adjustmentLayer ?? rasterLayer;
  const after: Document = {
    ...before,
    width,
    height,
    activeLayerId: topLayer.id,
    layers: [...before.layers, rasterLayer, ...(adjustmentLayer ? [adjustmentLayer] : [])],
  };

  const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
    label,
    before,
    after,
    () => {
      renderer.uploadPixelsToLayer(rasterLayer.id, width, height, filledRgba);
      renderer.invalidate();
    },
    () => {
      useEditorStore.getState().resourceBridge?.disposeLayer(rasterLayer.id);
      renderer.invalidate();
    },
    [],
    filledRgba.byteLength,
  );
  if (!witness) {
    useEditorStore.getState().resourceBridge?.disposeLayer(rasterLayer.id);
    return null;
  }
  renderer.invalidate();
  return useEditorStore.getState().document;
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
      hasFace: request.cutout?.hasFace, matteConfidence: request.cutout?.matteConfidence ?? 'none',
      sourceBorderContact: request.cutout?.sourceBorderContact ?? 0,
      backgroundFill: request.backgroundFill, toneAdjustment: request.toneAdjustment,
      operations: request.operations, previewMaxEdge: maxEdge,
    });
    return { width: rendered.previewWidth, height: rendered.previewHeight, beforeWidth, beforeHeight,
      beforePng: await encodeRgbaPngFast(beforeWidth, beforeHeight, beforeRgba), afterPng: rendered.afterPng };
  }

  const unframed = request.backgroundFill?.frameToShorterSide && request.cutout?.matteConfidence !== 'high';
  const filled = request.backgroundFill && request.cutout && !unframed
    ? await computeFullSizeBackgroundFillRgba(renderer, document, request.backgroundFill, request.cutout, request.toneAdjustment ?? null)
    : { width: beforeWidth, height: beforeHeight, rgba: beforeRgba.slice() };
  const { width, height } = filled;
  const afterRgba = !unframed && request.operations.length > 0
    ? applyOperationsPreviewRgba(filled.rgba, width, height, request.operations)
    : filled.rgba;
  const [beforePng, afterPng] = await Promise.all([
    encodeRgbaPngFast(beforeWidth, beforeHeight, beforeRgba),
    encodeRgbaPngFast(width, height, afterRgba),
  ]);
  return { width, height, beforeWidth, beforeHeight, beforePng, afterPng };
}
