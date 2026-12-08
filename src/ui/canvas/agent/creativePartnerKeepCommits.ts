// Keep commits for Ask's denoise, subject frame / floor shadow and mark-removal drafts. Only Keep
// reaches these, so the candidate adapter imports this module on demand (vite.config pins it to
// the lazy `agent-ask-draft` chunk); a static import from Ask's workspace would put it back in
// `agent-run`, which every Ask open downloads.
import { resampleBilinearUncached } from '@/lib/bilinearResample';
import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { creativeAssignmentHistoryLabelV1 } from '@/lib/automation/agent/creativePartner/replyLine';
/** For the adapter's crop Keep, which names its geometry step through this lazy module rather than loading replyLine eagerly. */
export { creativeAssignmentHistoryLabelV1 };
import type { MarkRemovalPatch } from '@/lib/automation/agent/creativePartner/markRemovalPatch';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectBackgroundFill';
import type { Document } from '@/model/Document';
import { createId, createRasterLayer } from '@/model/Layer';
import { commandPublishedForDocument, commandPublishedForWitness, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { Command, HistoryState } from '@/state/history';
import { fullLayerHistoryBytes } from '@/ui/canvas/pixelOps/regionTileHistory';
import { WHOLE_LAYER_FILTER_CATALOG } from '@/ui/canvas/pixelOps/wholeLayerFilterCatalog';
import {
  commitWholeLayerPixelOpTransaction,
  WholeLayerPixelOpIntegrityError,
  wholeLayerPixelOpPublicationIsExact,
} from '@/ui/canvas/pixelOps/wholeLayerPixelOpTransaction';
import {
  denoiseFilterStrengthHV1,
  renderSubjectFrameOrShadowPixels,
  resolveBackdropRgbForSubjectFrame,
  SUBJECT_FRAME_PREVIEW_MAX_EDGE,
  buildGeometryKeepOperationV1,
  installOrderedFrameEffectsV1,
  type DenoiseKernelRunnerV1,
  type FloorShadowOperationValueV1,
  type FrameSubjectOperationValueV1,
  type SplitCreativeAssignmentGraphV1,
  type SubjectFrameRenderContextV1,
} from './creativePartnerGeometryAndDenoise';
import { addMarkRemovalLayer, markRemovalLayer } from './creativePartnerMarkRemoval';
import type { CreativePartnerAcceptedMaskV1 } from '@/lib/automation/agent/creative/creativePartnerNativePorts';
import type { CreativePartnerCandidateAdapterDependenciesV1, CreativePartnerCandidateAdapterV1 } from './creativePartnerCandidateAdapter';
import { commitLayerFromAreaKeepV1 } from './creativePartnerLayerFromArea';
import { digestCreativePartnerNativeFrameV1 } from './creativePartnerNativeProof';
import { commitCreativePartnerProductDraftV1, shopEditsInGraphV1 } from './partner/creativePartnerProductDraft';

type DestructiveKeepRefusalV1 = Extract<Awaited<ReturnType<CreativePartnerCandidateAdapterV1['keep']>>, { code: 'refused' }>['reason'];

const NLM_FULL_RES_WORKING_EDGE = 1024;

/**
 * Full-size denoise for Keep: exact NLM at <= 1024 px, and Laplacian-band NLM + high-frequency
 * grain soft-thresholding above 1024 px so 12-50 MP photographs keep full-resolution sharp edges.
 */
export async function computeFullSizeDenoiseV1(
  source: ReadbackPixels,
  denoisePermille: number,
  signal: AbortSignal,
  runDenoise: DenoiseKernelRunnerV1,
): Promise<Uint8Array | null> {
  const { width, height, data } = source;
  const h = denoiseFilterStrengthHV1(denoisePermille);
  const longEdge = Math.max(width, height);
  if (longEdge <= NLM_FULL_RES_WORKING_EDGE) {
    return runDenoise(data, width, height, h, signal);
  }
  const scale = NLM_FULL_RES_WORKING_EDGE / longEdge;
  const workW = Math.max(1, Math.round(width * scale));
  const workH = Math.max(1, Math.round(height * scale));
  const downsampled = resampleBilinearUncached(
    { width, height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) },
    workW,
    workH,
  );
  if (signal.aborted) return null;
  const denoisedLow = await runDenoise(
    new Uint8Array(downsampled.data.buffer, downsampled.data.byteOffset, downsampled.data.byteLength),
    workW,
    workH,
    h,
    signal,
  );
  if (!denoisedLow || signal.aborted) return null;
  const upsampledOrig = resampleBilinearUncached(downsampled, width, height);
  const upsampledLow = resampleBilinearUncached(
    { width: workW, height: workH, data: new Uint8ClampedArray(denoisedLow.buffer, denoisedLow.byteOffset, denoisedLow.byteLength) },
    width,
    height,
  );
  const out = new Uint8Array(data.length);
  const threshold = Math.max(1, Math.round(h * 0.55));
  const origBytes = upsampledOrig.data;
  const lowBytes = upsampledLow.data;
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c += 1) {
      const detail = data[i + c]! - origBytes[i + c]!;
      const shrunk = detail > threshold ? detail - threshold : detail < -threshold ? detail + threshold : 0;
      const sum = lowBytes[i + c]! + shrunk;
      out[i + c] = sum <= 0 ? 0 : sum >= 255 ? 255 : sum;
    }
    out[i + 3] = data[i + 3]!;
  }
  return out;
}

export async function commitFullSizeDenoiseKeepV1(input: Readonly<{
  beforeDocument: Document;
  afterModelDocument: Document;
  initialHistory: HistoryState;
  renderer: Compositor;
  bridge: LayerResourceBridge;
  denoisePermille: number;
  hasModelAdjustments: boolean;
  signal: AbortSignal;
  runDenoise: DenoiseKernelRunnerV1;
}>): Promise<
  | Readonly<{ code: 'committed'; historyCommand: Command }>
  | Readonly<{ code: 'refused'; reason: 'cancelled' | 'stale-source' | 'publication-refused' }>
  | Readonly<{ code: 'uncertain' }>
> {
  const {
    beforeDocument, afterModelDocument, initialHistory, renderer, bridge,
    denoisePermille, hasModelAdjustments, signal, runDenoise,
  } = input;
  if (signal.aborted) return { code: 'refused', reason: 'cancelled' };
  const initial = useEditorStore.getState();
  const baseLayer = beforeDocument.layers[0];
  const copyLayerChecked = bridge.copyLayerChecked;
  const restoreLayerChecked = bridge.restoreLayerChecked;
  if (
    initial.document !== beforeDocument
    || initial.history !== initialHistory
    || initial.resourceBridge !== bridge
    || renderer.isContextLost()
    || !baseLayer
    || baseLayer.type !== 'raster'
    || !copyLayerChecked
    || !restoreLayerChecked
  ) {
    return { code: 'refused', reason: 'stale-source' };
  }

  const sourcePixels = renderer.readLayerPixelsSrgb(baseLayer);
  if (!sourcePixels) return { code: 'refused', reason: 'publication-refused' };

  const output = await computeFullSizeDenoiseV1(sourcePixels, denoisePermille, signal, runDenoise);
  if (signal.aborted) return { code: 'refused', reason: 'cancelled' };
  if (!output || output.byteLength !== sourcePixels.data.byteLength) {
    return { code: 'refused', reason: 'publication-refused' };
  }

  const state = useEditorStore.getState();
  if (
    state.document !== beforeDocument
    || state.history !== initialHistory
    || state.resourceBridge !== bridge
    || renderer.isContextLost()
  ) {
    return { code: 'refused', reason: 'stale-source' };
  }

  const label = WHOLE_LAYER_FILTER_CATALOG.denoiseImage.label;
  const backupId = createId('op-backup');
  const finalId = createId('op-final');
  const historyBytes = fullLayerHistoryBytes(sourcePixels.width, sourcePixels.height);

  let witness;
  try {
    witness = commitWholeLayerPixelOpTransaction({
      backupId,
      finalId,
      layerId: baseLayer.id,
      expectedDocumentId: beforeDocument.id,
      expectedRevision: beforeDocument.revision + 1,
      original: sourcePixels,
      expected: { width: sourcePixels.width, height: sourcePixels.height, data: output },
      copyLayer: copyLayerChecked,
      upload: () => renderer.uploadPixelsToLayer(baseLayer.id, sourcePixels.width, sourcePixels.height, output),
      readback: () => renderer.readLayerPixelsSrgb(baseLayer),
      restoreLayer: restoreLayerChecked,
      disposeBackup: bridge.disposeBackup,
      commit: () => (
        hasModelAdjustments
          ? state.commitCompletedDocumentResourceCommand(
              label,
              beforeDocument,
              { ...afterModelDocument, revision: beforeDocument.revision + 1 },
              () => { useEditorStore.getState().resourceBridge?.restoreLayer(finalId, baseLayer.id); },
              () => { useEditorStore.getState().resourceBridge?.restoreLayer(backupId, baseLayer.id); },
              [finalId, backupId],
              historyBytes,
            )
          : state.commitCompletedResourceCommand(
              label,
              () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, baseLayer.id),
              () => { useEditorStore.getState().resourceBridge?.restoreLayer(backupId, baseLayer.id); },
              [finalId, backupId],
              historyBytes,
            )
      ),
    });
  } catch (error) {
    if (error instanceof WholeLayerPixelOpIntegrityError) return { code: 'uncertain' };
    return { code: 'refused', reason: 'publication-refused' };
  }

  const publishedState = useEditorStore.getState();
  const published = publishedState.document;
  const publishedCommand = commandPublishedForDocument(published);
  const publication = {
    witness,
    published,
    publishedCommand,
    topUndoCommand: publishedState.history.undoStack[publishedState.history.undoStack.length - 1],
  };
  if (!wholeLayerPixelOpPublicationIsExact(publication) || commandPublishedForWitness(witness) !== publication.publishedCommand) {
    return { code: 'uncertain' };
  }
  return { code: 'committed', historyCommand: publication.publishedCommand };
}

export async function commitFullSizeSubjectFrameOrShadowKeepV1(input: Readonly<{
  beforeDocument: Document;
  afterModelDocument: Document;
  graph: CreativeAssignmentGraphV1;
  initialHistory: HistoryState;
  renderer: Compositor;
  bridge: LayerResourceBridge;
  frameSubject: FrameSubjectOperationValueV1 | null;
  floorShadow: FloorShadowOperationValueV1 | null;
  backdropRgb: SplitCreativeAssignmentGraphV1['backdropRgb'];
  context: SubjectFrameRenderContextV1;
  hasModelAdjustments: boolean;
  signal: AbortSignal;
}>): Promise<
  | Readonly<{ code: 'committed'; historyCommand: Command }>
  | Readonly<{ code: 'refused'; reason: 'cancelled' | 'stale-source' | 'publication-refused' }>
  | Readonly<{ code: 'uncertain' }>
> {
  const {
    beforeDocument, afterModelDocument, graph, initialHistory, renderer, bridge,
    frameSubject, floorShadow, backdropRgb, context, hasModelAdjustments, signal,
  } = input;
  if (signal.aborted) return { code: 'refused', reason: 'cancelled' };
  const initial = useEditorStore.getState();
  const baseLayer = beforeDocument.layers[0];
  if (
    initial.document !== beforeDocument
    || initial.history !== initialHistory
    || initial.resourceBridge !== bridge
    || renderer.isContextLost()
    || !baseLayer
    || baseLayer.type !== 'raster'
  ) {
    return { code: 'refused', reason: 'stale-source' };
  }

  const sourcePixels = renderer.readLayerPixelsSrgb(baseLayer);
  if (!sourcePixels) return { code: 'refused', reason: 'publication-refused' };

  const working = await context.getWorking(signal);
  if (signal.aborted) return { code: 'refused', reason: 'cancelled' };
  if (!working) return { code: 'refused', reason: 'publication-refused' };
  const sourceAlphaCutout = working.sourceAlphaCutout === true;

  let fullAlpha: Uint8Array | null = null;
  if (sourceAlphaCutout) {
    fullAlpha = Uint8Array.from({ length: sourcePixels.width * sourcePixels.height }, (_, i) => sourcePixels.data[i * 4 + 3]!);
  } else {
    fullAlpha = await context.getFullAlpha(signal);
    if (signal.aborted) return { code: 'refused', reason: 'cancelled' };
    if (!fullAlpha || fullAlpha.length !== sourcePixels.width * sourcePixels.height) {
      fullAlpha = upsampleAlpha8Bilinear(working.alpha, working.width, working.height, sourcePixels.width, sourcePixels.height);
    }
  }

  let sweep: ReturnType<typeof estimateStudioSweepField> | null = null;
  if (!sourceAlphaCutout) {
    if (sourcePixels.width * sourcePixels.height > 1_000_000) {
      const plainBase: Document = {
        ...beforeDocument,
        selection: null,
        layers: [{ ...baseLayer, effects: [] }],
      };
      const workingSample = renderer.captureCompositeSample(plainBase, SUBJECT_FRAME_PREVIEW_MAX_EDGE);
      if (workingSample.width > 0 && workingSample.height > 0 && workingSample.data.length === workingSample.width * workingSample.height * 4) {
        sweep = estimateStudioSweepField({ width: workingSample.width, height: workingSample.height, data: workingSample.data });
      }
    } else {
      sweep = estimateStudioSweepField({ width: sourcePixels.width, height: sourcePixels.height, data: sourcePixels.data });
    }
  }

  const background = resolveBackdropRgbForSubjectFrame(
    sourcePixels.data,
    sourcePixels.width,
    sourcePixels.height,
    sourceAlphaCutout,
    backdropRgb,
    sweep,
  );
  if (!background) return { code: 'refused', reason: 'publication-refused' };

  const squareSide = Math.max(beforeDocument.width, beforeDocument.height);
  const targetWidth = frameSubject?.square === 1 ? squareSide : beforeDocument.width;
  const targetHeight = frameSubject?.square === 1 ? squareSide : beforeDocument.height;

  const rendered = renderSubjectFrameOrShadowPixels({
    width: sourcePixels.width,
    height: sourcePixels.height,
    rgba: sourcePixels.data,
    subjectAlpha: fullAlpha,
    background,
    sourceAlphaCutout,
    replaceBackdrop: backdropRgb !== null,
    frameSubject,
    floorShadow,
    targetWidth,
    targetHeight,
    sweep,
  });
  if (!rendered || signal.aborted) return { code: 'refused', reason: signal.aborted ? 'cancelled' : 'publication-refused' };

  const state = useEditorStore.getState();
  if (
    state.document !== beforeDocument
    || state.history !== initialHistory
    || state.resourceBridge !== bridge
    || renderer.isContextLost()
  ) {
    return { code: 'refused', reason: 'stale-source' };
  }

  const label = creativeAssignmentHistoryLabelV1(graph);

  // Dimension-changing Keep (e.g. 543x1000 -> 1000x1000 Extend to 1:1): install a fresh raster layer
  // and commit as one History command so Undo restores original dimensions and untouched source pixels.
  if (targetWidth !== beforeDocument.width || targetHeight !== beforeDocument.height) {
    const nextLayer = {
      ...createRasterLayer({
        name: baseLayer.name,
        width: targetWidth,
        height: targetHeight,
        sourceSize: { w: rendered.width, h: rendered.height },
      }),
      effects: hasModelAdjustments ? structuredClone(afterModelDocument.layers[0]?.effects ?? []) : [],
    };
    const extraLayers = hasModelAdjustments
      ? afterModelDocument.layers.slice(beforeDocument.layers.length).map(layer => ({
          ...structuredClone(layer),
          size: { w: targetWidth, h: targetHeight },
        }))
      : [];
    const afterDoc: Document = {
      ...beforeDocument,
      width: targetWidth,
      height: targetHeight,
      activeLayerId: nextLayer.id,
      layers: [nextLayer, ...extraLayers],
      revision: beforeDocument.revision,
    };
    const install = () => {
      if (!renderer.installLayerPixelsChecked(nextLayer, rendered.width, rendered.height, rendered.rgba)) {
        throw new Error('The framed photo could not be installed.');
      }
      renderer.invalidate();
    };
    const remove = () => {
      useEditorStore.getState().resourceBridge?.disposeLayer(nextLayer.id);
      renderer.invalidate();
    };
    try {
      install();
    } catch {
      remove();
      return { code: 'refused', reason: 'publication-refused' };
    }
    const witness = state.commitCompletedDocumentResourceCommand(
      label,
      beforeDocument,
      afterDoc,
      install,
      remove,
      [],
      rendered.rgba.byteLength,
    );
    if (!witness) {
      remove();
      return { code: 'refused', reason: 'publication-refused' };
    }
    const publishedState = useEditorStore.getState();
    const published = publishedState.document;
    const publishedCommand = commandPublishedForDocument(published);
    if (!published || !publishedCommand || commandPublishedForWitness(witness) !== publishedCommand
      || publishedState.history.undoStack.at(-1) !== publishedCommand) {
      return { code: 'uncertain' };
    }
    return { code: 'committed', historyCommand: publishedCommand };
  }

  // Same-size Keep: commit atomically through the verified whole-layer pixel transaction.
  const copyLayerChecked = bridge.copyLayerChecked;
  const restoreLayerChecked = bridge.restoreLayerChecked;
  if (!copyLayerChecked || !restoreLayerChecked) {
    return { code: 'refused', reason: 'stale-source' };
  }
  const backupId = createId('op-backup');
  const finalId = createId('op-final');
  const historyBytes = fullLayerHistoryBytes(sourcePixels.width, sourcePixels.height);
  let witness;
  try {
    witness = commitWholeLayerPixelOpTransaction({
      backupId,
      finalId,
      layerId: baseLayer.id,
      expectedDocumentId: beforeDocument.id,
      expectedRevision: beforeDocument.revision + 1,
      original: sourcePixels,
      expected: { width: rendered.width, height: rendered.height, data: rendered.rgba },
      copyLayer: copyLayerChecked,
      upload: () => renderer.uploadPixelsToLayer(baseLayer.id, rendered.width, rendered.height, rendered.rgba),
      readback: () => renderer.readLayerPixelsSrgb(baseLayer),
      restoreLayer: restoreLayerChecked,
      disposeBackup: bridge.disposeBackup,
      commit: () => (
        hasModelAdjustments
          ? state.commitCompletedDocumentResourceCommand(
              label,
              beforeDocument,
              { ...afterModelDocument, revision: beforeDocument.revision + 1 },
              () => { useEditorStore.getState().resourceBridge?.restoreLayer(finalId, baseLayer.id); },
              () => { useEditorStore.getState().resourceBridge?.restoreLayer(backupId, baseLayer.id); },
              [finalId, backupId],
              historyBytes,
            )
          : state.commitCompletedResourceCommand(
              label,
              () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, baseLayer.id),
              () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, baseLayer.id),
              [finalId, backupId],
              historyBytes,
            )
      ),
    });
  } catch (error) {
    if (error instanceof WholeLayerPixelOpIntegrityError) return { code: 'uncertain' };
    return { code: 'refused', reason: 'publication-refused' };
  }
  const publishedState = useEditorStore.getState();
  const published = publishedState.document;
  const publishedCommand = commandPublishedForDocument(published);
  const publication = {
    witness,
    published,
    publishedCommand,
    topUndoCommand: publishedState.history.undoStack[publishedState.history.undoStack.length - 1],
  };
  if (!wholeLayerPixelOpPublicationIsExact(publication) || commandPublishedForWitness(witness) !== publication.publishedCommand) {
    return { code: 'uncertain' };
  }
  return { code: 'committed', historyCommand: publication.publishedCommand };
}

export function commitMarkRemovalKeep(input: Readonly<{
  document: Document;
  history: HistoryState;
  renderer: Compositor;
  bridge: LayerResourceBridge;
  graph: CreativeAssignmentGraphV1;
  patch: MarkRemovalPatch;
  pixels: Uint8Array;
  isCurrent: () => boolean;
}>): { code: 'committed'; historyCommand: Command } | { code: 'refused' } | { code: 'uncertain' } {
  const { document, history, renderer, bridge, graph, patch, pixels, isCurrent } = input;
  const layer = markRemovalLayer(patch);
  const draft = addMarkRemovalLayer(document, layer);
  const admission = admitPredictedDocumentByteGrowth({
    beforeDocument: document,
    predictedAfterRetainedBytes: estimateDocumentRetainedBytes(draft),
    historyBytes: history.estimatedMemoryBytes,
    additionalCommandHistoryBytes: pixels.byteLength,
  });
  const install = (target: LayerResourceBridge | null) => {
    if (!target?.installLayerPixelsChecked?.(layer, patch.width, patch.height, pixels)) {
      throw new Error('Mark removal layer could not be installed.');
    }
  };
  const current = () => {
    const live = useEditorStore.getState();
    return live.document === document && live.history === history && live.resourceBridge === bridge && isCurrent();
  };
  if (!admission.admitted || !current() || !renderer.layerResourceAbsent(layer.id)) return { code: 'refused' };
  try {
    install(bridge);
    const installed = renderer.captureLayerResourceWitness(layer.id, patch.width, patch.height);
    if (installed && current() && renderer.layerResourceWitnessMatches(installed)) {
      const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
        creativeAssignmentHistoryLabelV1(graph), document, draft,
        () => install(useEditorStore.getState().resourceBridge),
        () => useEditorStore.getState().resourceBridge?.disposeLayer(layer.id),
        undefined, pixels.byteLength,
      );
      const command = commandPublishedForWitness(witness);
      if (command) return { code: 'committed', historyCommand: command };
    }
  } catch { /* The live document and resource below distinguish refusal from publication uncertainty. */ }
  const live = useEditorStore.getState();
  if (live.document !== document || live.history !== history || live.resourceBridge !== bridge
    || live.automationIsolationQuarantine) return { code: 'uncertain' };
  try { bridge.disposeLayer(layer.id); } catch { /* Absence determines whether keeping can safely retry. */ }
  return { code: renderer.layerResourceAbsent(layer.id) ? 'refused' : 'uncertain' };
}

/**
 * The Ask adapter's destructive Keep, after the draft is released inside the execution gate: commits the
 * kind of edit the draft holds, checks the publication and reads the kept frame's digest. A lift or copy
 * whose composite changed is taken back at once. Lives here so `agent-run` does not carry Keep-only code.
 */
export async function commitDestructiveKeepV1(input: Readonly<{
  split: SplitCreativeAssignmentGraphV1; graph: CreativeAssignmentGraphV1; frameEffectLayerId: string | null;
  subjectFrameContext: SubjectFrameRenderContextV1 | null;
  markRepair: Readonly<{ patch: MarkRemovalPatch; pixels: Uint8Array; digest: string }> | null;
  masks: readonly CreativePartnerAcceptedMaskV1[]; anchorDocument: Document; anchorHistory: HistoryState;
  globalEffectIds: Parameters<typeof installOrderedFrameEffectsV1>[3]; signal: AbortSignal; builtDocument: Document;
  renderer: Compositor; bridge: LayerResourceBridge; storage: 'rgba16f-float32' | 'rgba8'; allowTranslucent: boolean;
  commitDocumentGeometry: CreativePartnerCandidateAdapterDependenciesV1['commitDocumentGeometry'];
  runDenoise: DenoiseKernelRunnerV1; keepCurrent: () => boolean;
}>): Promise<
  | Readonly<{ code: 'refused'; reason: DestructiveKeepRefusalV1 }>
  | Readonly<{ code: 'uncertain' }>
  | Readonly<{ code: 'committed'; historyCommand: Command; published: Document; postState: ReturnType<typeof useEditorStore.getState>; keptDigest: string | null }>
> {
  const { split, renderer, storage } = input;
  const hasModelAdjustments = split.mappedGraph.operations.length > 0;
  let historyCommand: Command | null = null;
  let layerFromAreaCompositeBefore: string | null = null;
  if (split.crop !== null || split.straighten !== null) {
    if (!input.commitDocumentGeometry) return { code: 'refused' as const, reason: 'unsupported' as const };
    const geomOp = buildGeometryKeepOperationV1(input.anchorDocument, split.crop, split.straighten);
    const frameEffectLayerId = input.frameEffectLayerId;
    const afterTransform = frameEffectLayerId ? (after: Document) => installOrderedFrameEffectsV1(
      after, input.builtDocument, input.graph, input.globalEffectIds, frameEffectLayerId,
    ) : hasModelAdjustments ? (after: Document): Document => {
      const extraLayers = input.builtDocument.layers.slice(input.anchorDocument.layers.length).map(layer => ({
        ...layer,
        size: { w: after.width, h: after.height },
      }));
      const baseEffects = input.builtDocument.layers[0]?.effects ?? after.layers[0]?.effects ?? [];
      return {
        ...after,
        layers: [
          ...after.layers.map((layer, index) => (index === 0 ? { ...layer, effects: structuredClone(baseEffects) } : layer)),
          ...structuredClone(extraLayers),
        ],
      };
    } : undefined;
    const witness = await input.commitDocumentGeometry(geomOp, afterTransform, false, creativeAssignmentHistoryLabelV1(input.graph));
    const post = useEditorStore.getState();
    if (!witness || !post.document || post.document === input.anchorDocument) {
      if (post.history !== input.anchorHistory || post.automationIsolationQuarantine) return { code: 'uncertain' as const };
      return { code: 'refused' as const, reason: 'publication-refused' as const };
    }
    historyCommand = commandPublishedForWitness(witness);
  } else if (split.frameSubject !== null || split.floorShadow !== null) {
    if (!input.subjectFrameContext) return { code: 'refused' as const, reason: 'unsupported' as const };
    const edits = shopEditsInGraphV1(input.graph);
    const frameOutcome = edits
      ? await commitCreativePartnerProductDraftV1({
        sourceDocument: input.anchorDocument, compiledDocument: input.builtDocument, graph: input.graph,
        history: input.anchorHistory, renderer, bridge: input.bridge, context: input.subjectFrameContext, edits, signal: input.signal,
      })
      : await commitFullSizeSubjectFrameOrShadowKeepV1({
        beforeDocument: input.anchorDocument,
        afterModelDocument: input.builtDocument,
        graph: input.graph,
        initialHistory: input.anchorHistory,
        renderer,
        bridge: input.bridge,
        frameSubject: split.frameSubject,
        floorShadow: split.floorShadow,
        backdropRgb: split.backdropRgb,
        context: input.subjectFrameContext,
        hasModelAdjustments,
        signal: input.signal,
      });
    if (frameOutcome.code === 'refused') return frameOutcome;
    if (frameOutcome.code === 'uncertain') return { code: 'uncertain' as const };
    historyCommand = frameOutcome.historyCommand;
  } else if (split.layerFromArea) {
    const { cut, regionId } = split.layerFromArea;
    const mask = input.masks.find(value => value.region.regionId === regionId)?.alpha8;
    if (!mask) return { code: 'refused' as const, reason: 'stale-region' as const };
    const keepCurrent = input.keepCurrent;
    const compositeBefore = (await digestCreativePartnerNativeFrameV1({ renderer, document: input.anchorDocument,
      width: input.anchorDocument.width, height: input.anchorDocument.height, storage, localPreview: true,
      allowTranslucent: input.allowTranslucent, isCurrent: keepCurrent }))?.nativeDigest ?? null;
    if (!compositeBefore || !keepCurrent()) return { code: 'refused' as const, reason: 'stale-frame' as const };
    const made = commitLayerFromAreaKeepV1({ document: input.anchorDocument, history: input.anchorHistory, graph: input.graph,
      renderer, bridge: input.bridge, mask, cut, isCurrent: keepCurrent });
    if (made.code === 'refused') return { code: 'refused' as const, reason: 'publication-refused' as const };
    if (made.code === 'uncertain') return { code: 'uncertain' as const };
    historyCommand = made.historyCommand;
    layerFromAreaCompositeBefore = compositeBefore;
  } else if (input.markRepair) {
    const repair = commitMarkRemovalKeep({
      document: input.anchorDocument, history: input.anchorHistory, graph: input.graph, renderer, bridge: input.bridge,
      ...input.markRepair, isCurrent: input.keepCurrent,
    });
    if (repair.code === 'refused') return { code: 'refused' as const, reason: 'publication-refused' as const };
    if (repair.code === 'uncertain') return { code: 'uncertain' as const };
    historyCommand = repair.historyCommand;
  } else if (split.denoise !== null) {
    const denoiseOutcome = await commitFullSizeDenoiseKeepV1({
      beforeDocument: input.anchorDocument,
      afterModelDocument: input.builtDocument,
      initialHistory: input.anchorHistory,
      renderer,
      bridge: input.bridge,
      denoisePermille: split.denoise.denoisePermille,
      hasModelAdjustments,
      signal: input.signal,
      runDenoise: input.runDenoise,
    });
    if (denoiseOutcome.code === 'refused') return denoiseOutcome;
    if (denoiseOutcome.code === 'uncertain') return { code: 'uncertain' as const };
    historyCommand = denoiseOutcome.historyCommand;
  }

  const postState = useEditorStore.getState();
  const published = postState.document;
  if (!published || published.revision !== input.anchorDocument.revision + 1
    || !historyCommand || commandPublishedForDocument(published) !== historyCommand
    || postState.history.undoStack.at(-1) !== historyCommand) return { code: 'uncertain' as const };
  const keptDigest = (await digestCreativePartnerNativeFrameV1({
    renderer,
    document: published,
    width: published.width,
    height: published.height,
    storage,
    localPreview: true,
    allowTranslucent: input.allowTranslucent,
    isCurrent: () => useEditorStore.getState().document === published,
  }))?.nativeDigest ?? null;
  // A lift or a copy leaves the composite exactly as it was, whatever lies above the photo layer. If it does not,
  // the Keep is taken back at once rather than left in History.
  if (layerFromAreaCompositeBefore !== null && keptDigest && keptDigest !== layerFromAreaCompositeBefore && historyCommand) {
    const undone = useEditorStore.getState().undoExpectedCommand(historyCommand);
    return undone.code === 'undone' ? { code: 'refused' as const, reason: 'publication-refused' as const } : { code: 'uncertain' as const };
  }
  return { code: 'committed' as const, historyCommand, published, postState, keptDigest };
}
