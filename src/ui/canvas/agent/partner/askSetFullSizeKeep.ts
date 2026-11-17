import type { Compositor } from '@/engine/Compositor';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { scaleCreativeAssignmentNodeV1 } from '@/lib/automation/agent/creativePartner/documentUnits';
import type { CutoutDetailMask } from '@/lib/marketplace/cutoutDetails';
import type { SubjectCutoutGrid } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutGrid';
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
import { applyOperationsPreviewRgba } from './askSetWorkerOps';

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
): Promise<Uint8Array> {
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
    return out;
  }

  if (!cutout.hasFace && cutout.sourceBorderContact <= 0.025 && bgFill.frameSubject) {
    try {
      return frameSubjectOnBackground({
        width,
        height,
        rgba: fullRgba,
        subjectAlpha: fullAlpha,
        background: bgFill.rgb,
        shadow: cutout.matteConfidence === 'high' ? bgFill.shadow : 'none',
        sweep,
        toneLuts,
        targetSize: { width, height },
        targetFill: 1 - 2 * bgFill.margin,
      }).rgba;
    } catch {
      // Fall back to 1:1 replacement when framing bounds are empty.
    }
  }

  return replaceSubjectBackground({
    width,
    height,
    rgba: fullRgba,
    subjectAlpha: fullAlpha,
    background: bgFill.rgb,
    shadow: cutout.matteConfidence === 'high' ? bgFill.shadow : 'none',
    sweep,
    toneLuts,
  }).rgba;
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
  const label = request.label.trim() || 'Set edit';
  const adjustmentLayer = buildAdjustmentLayerForDocument(before, label, request.operations);

  if (!request.backgroundFill || !request.cutout) {
    if (!adjustmentLayer) return before;
    const after: Document = {
      ...before,
      activeLayerId: adjustmentLayer.id,
      layers: [...before.layers, adjustmentLayer],
    };
    const committed = useEditorStore.getState().commitDocumentChange(label, before, after);
    return committed ? useEditorStore.getState().document : null;
  }

  const filledRgba = await computeFullSizeBackgroundFillRgba(
    renderer,
    before,
    request.backgroundFill,
    request.cutout,
    request.toneAdjustment ?? null,
  );
  if (useEditorStore.getState().document !== before) {
    return null;
  }

  const rasterLayer = createRasterLayer({
    name: request.backgroundFill.transparent ? 'Cutout' : `${request.backgroundFill.label} Background`,
    width: before.width,
    height: before.height,
  });
  renderer.uploadPixelsToLayer(rasterLayer.id, before.width, before.height, filledRgba);
  const topLayer = adjustmentLayer ?? rasterLayer;
  const after: Document = {
    ...before,
    activeLayerId: topLayer.id,
    layers: [...before.layers, rasterLayer, ...(adjustmentLayer ? [adjustmentLayer] : [])],
  };

  const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
    label,
    before,
    after,
    () => {
      renderer.uploadPixelsToLayer(rasterLayer.id, before.width, before.height, filledRgba);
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
  readonly beforePng: Uint8Array;
  readonly afterPng: Uint8Array;
}> {
  const isNativeScale = maxEdge >= Math.max(document.width, document.height);
  const sample = isNativeScale
    ? renderer.readCompositePixelsSrgb(document)
    : renderer.captureCompositeSample(document, maxEdge);
  const width = sample.width;
  const height = sample.height;
  const beforeRgba = sample.data.slice();

  let afterRgba: Uint8Array;
  if (request.backgroundFill && request.cutout && isNativeScale) {
    afterRgba = await computeFullSizeBackgroundFillRgba(
      renderer,
      document,
      request.backgroundFill,
      request.cutout,
      request.toneAdjustment ?? null,
    );
  } else if (request.backgroundFill && request.cutout) {
    const cutout = request.cutout;
    const workingSample = renderer.captureCompositeSample(
      document,
      Math.max(cutout.workingWidth, cutout.workingHeight),
    );
    const tightenedWorking =
      workingSample.width === cutout.workingWidth && workingSample.height === cutout.workingHeight
        ? tightenSubjectEdgeSpill(cutout.workingWidth, cutout.workingHeight, workingSample.data, cutout.workingAlpha)
        : cutout.workingAlpha;
    const inspectAlpha = upsampleAlpha8Bilinear(
      tightenedWorking,
      cutout.workingWidth,
      cutout.workingHeight,
      width,
      height,
    );
    const [
      { estimateStudioSweepField },
      { buildToneChannelLuts },
      { frameSubjectOnBackground, replaceSubjectBackground },
    ] = await Promise.all([
      import('@/lib/marketplace/plainBackgroundCutout'),
      import('@/lib/marketplace/toneMatch'),
      import('@/lib/selection/subjectBackgroundFill'),
    ]);
    const sweep =
      workingSample.width === cutout.workingWidth && workingSample.height === cutout.workingHeight
        ? estimateStudioSweepField({
            width: cutout.workingWidth,
            height: cutout.workingHeight,
            data: workingSample.data,
          })
        : null;
    const toneLuts = request.toneAdjustment && !request.toneAdjustment.identity
      ? buildToneChannelLuts(request.toneAdjustment)
      : null;

    if (!cutout.hasFace && cutout.sourceBorderContact <= 0.025 && request.backgroundFill.frameSubject) {
      try {
        afterRgba = frameSubjectOnBackground({
          width,
          height,
          rgba: beforeRgba,
          subjectAlpha: inspectAlpha,
          background: request.backgroundFill.rgb,
          shadow: cutout.matteConfidence === 'high' ? request.backgroundFill.shadow : 'none',
          sweep,
          toneLuts,
          targetSize: { width, height },
          targetFill: 1 - 2 * request.backgroundFill.margin,
        }).rgba;
      } catch {
        afterRgba = replaceSubjectBackground({
          width,
          height,
          rgba: beforeRgba,
          subjectAlpha: inspectAlpha,
          background: request.backgroundFill.rgb,
          shadow: cutout.matteConfidence === 'high' ? request.backgroundFill.shadow : 'none',
          sweep,
          toneLuts,
        }).rgba;
      }
    } else {
      afterRgba = replaceSubjectBackground({
        width,
        height,
        rgba: beforeRgba,
        subjectAlpha: inspectAlpha,
        background: request.backgroundFill.rgb,
        shadow: cutout.matteConfidence === 'high' ? request.backgroundFill.shadow : 'none',
        sweep,
        toneLuts,
      }).rgba;
    }
  } else {
    afterRgba = beforeRgba.slice();
  }

  if (request.operations.length > 0) {
    afterRgba = applyOperationsPreviewRgba(afterRgba, width, height, request.operations);
  }

  const [beforePng, afterPng] = await Promise.all([
    encodeRgbaPngFast(width, height, beforeRgba),
    encodeRgbaPngFast(width, height, afterRgba),
  ]);
  return { width, height, beforePng, afterPng };
}
