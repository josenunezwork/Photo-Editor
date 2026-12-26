// Keep commits for Ask's denoise, subject frame / floor shadow and mark-removal drafts. Only Keep
// reaches these. `vite.config.ts` pins them to `agent-run`, Ask's own chunk, so a Keep never needs
// another download: the person may be offline, or a deploy may have replaced the files.
import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import type { CreativeAssignmentGraphV1, CreativeAssignmentPublicationReviewV1, CreativeAssignmentSourceV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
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
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import { commandPublishedForDocument, commandPublishedForWitness, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { prepareScaledGeometryTextLayers, textRedrawAbilities } from '@/state/sourceLayerPixels';
import { scaleDocumentGeometryText, type RescaledGeometryTextLayer } from '@/state/textUniformScale';
import type { Command, HistoryState } from '@/state/history';
import { fullLayerHistoryBytes } from '@/ui/canvas/pixelOps/regionTileHistory';
import { WHOLE_LAYER_FILTER_CATALOG } from '@/ui/canvas/pixelOps/wholeLayerFilterCatalog';
import {
  commitWholeLayerPixelOpTransaction,
  WholeLayerPixelOpIntegrityError,
  wholeLayerPixelOpPublicationIsExact,
} from '@/ui/canvas/pixelOps/wholeLayerPixelOpTransaction';
import {
  fullSizeSubjectAlphaV1,
  denoiseFilterStrengthHV1,
  areasInSubjectFrameV1,
  renderSubjectFrameOrShadowPixels,
  resolveBackdropRgbForSubjectFrame,
  SUBJECT_FRAME_PREVIEW_MAX_EDGE,
  buildGeometryKeepOperationV1,
  cutAreaMaskOnFrameV1,
  framedLayersWithLookV1,
  installOrderedFrameEffectsV1,
  type DenoiseKernelRunnerV1,
  type FloorShadowOperationValueV1,
  type FrameSubjectOperationValueV1,
  type SplitCreativeAssignmentGraphV1,
  type SubjectFrameRenderContextV1,
} from './creativePartnerGeometryAndDenoise';
import { addMarkRemovalLayer, markRemovalLayer } from './creativePartnerMarkRemoval';
import type { CreativePartnerAcceptedMaskV1, CreativePartnerKeepPreparationV1, CreativePartnerKeepTicketV1, CreativePartnerNativeEnvironmentV1, CreativePartnerResourceOwnerV1 } from '@/lib/automation/agent/creative/creativePartnerNativePorts';
import { createCreativePartnerNativeKeepV1, type CreativePartnerNativeKeepPortsV1 } from '@/lib/automation/agent/creative/creativePartnerNativeKeep';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import type { CreativePartnerKeepOutcomeV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { createCreativePartnerAdjustmentMaskResourceOwnerV1, createCreativePartnerFrozenReferenceResourceOwnerV1, type CreativePartnerNativeResourceHandleV1,
  createCreativePartnerNativeResourceRegistryV1 } from '@/lib/automation/agent/creative/creativePartnerNativeResources';
import type { CreativeAssignmentNativeIdsV1, CreativeAssignmentCompiledV1, CreativeAssignmentCompilerPortV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import { regionMaskIsAdmittedV1 } from '@/lib/automation/agent/creativePartner/regions/regionAdmission';
import { reviewedSelectionAlpha8DigestAsyncV1, reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { materializeDocumentGeometryPlan, planDocumentGeometry } from '@/lib/document/documentGeometry';
import { cropResamples } from '@/engine/documentGeometryResources';
import type { CreativePartnerAdapterCandidateV1, CreativePartnerAdapterMaskV1, CreativePartnerCandidateAdapterDependenciesV1, CreativePartnerCandidateAdapterV1 } from './creativePartnerCandidateAdapter';
import { creativePartnerDocumentModelV1 } from './creativePartnerSelectionContext';
import { commitLayerFromAreaKeepV1 } from './creativePartnerLayerFromArea';
import { digestCreativePartnerNativeFrameV1 } from './creativePartnerNativeProof';
import { commitCreativePartnerProductDraftV1, shopEditsInGraphV1 } from './partner/creativePartnerProductDraft';
import type { CreativePartnerEditorStateV1, CreativePartnerKeepGuardV1 } from './creativePartnerKeepGuard';
import { keepCopiesV1 } from './creativePartnerKeepRedo';

/**
 * The one check every destructive Ask Keep writes through. `publish` leaves the stored pixels out: by then the Keep
 * itself has replaced them, and nothing yields between `current` and it.
 */
export function createCreativePartnerKeepGuardV1(input: Readonly<{
  document: Document; history: HistoryState; bridge: LayerResourceBridge; renderer: Compositor;
  /** The adapter's own check, which also compares the stored pixels and masks. */
  sourceCurrent: () => boolean;
}>): CreativePartnerKeepGuardV1 {
  const same = (state: CreativePartnerEditorStateV1) => state.document === input.document && state.history === input.history
    && state.resourceBridge === input.bridge && !input.renderer.isContextLost();
  return Object.freeze({
    current: () => same(useEditorStore.getState()) && input.sourceCurrent(),
    publish: <T>(commit: (state: CreativePartnerEditorStateV1) => T): T => {
      const state = useEditorStore.getState();
      if (!same(state)) throw new Error('The photo changed while it was being kept.');
      return commit(state);
    },
  });
}

type DestructiveKeepRefusalV1 = Extract<Awaited<ReturnType<CreativePartnerCandidateAdapterV1['keep']>>, { code: 'refused' }>['reason'];

/** Noise reduction for Keep: the menu's filter on every pixel of the photo, so kept edges are as sharp as they were. */
export async function computeFullSizeDenoiseV1(
  source: ReadbackPixels,
  denoisePermille: number,
  signal: AbortSignal,
  runDenoise: DenoiseKernelRunnerV1,
): Promise<Uint8Array | null> {
  return runDenoise(source.data, source.width, source.height, denoiseFilterStrengthHV1(denoisePermille), signal);
}

function maskCoverage(alpha8: Uint8Array): 'none' | 'some' | 'all' {
  const first = alpha8[0]! > 0;
  return alpha8.every(value => value > 0 === first) ? first ? 'all' : 'none' : 'some';
}

/**
 * The masks of the look a pixel Keep carries along. The compiled document only says those layers have a mask: kept
 * without one, the look covers the whole photo and neither a save nor a recovery copy can be written.
 */
function keptLookMasksV1(input: Readonly<{
  document: Document; before: Document; resourcePlan: CreativeAssignmentCompiledV1['resourcePlan'];
  masks: readonly CreativePartnerAcceptedMaskV1[]; renderer: Compositor; bridge: LayerResourceBridge; onRecovery: () => void;
}>): CreativePartnerResourceOwnerV1 | null {
  const { document, before, renderer, bridge } = input;
  const owners: CreativePartnerResourceOwnerV1[] = [];
  for (const resource of input.resourcePlan) {
    const mask = input.masks.find(value => value.region.regionId === resource.regionId);
    const layer = document.layers.find(value => value.id === resource.targetLayerId);
    const owner = resource.kind === 'mask-only' && mask && layer ? createCreativePartnerAdjustmentMaskResourceOwnerV1({
      layer, mask, renderer, bridge, retainAcrossPaging: true, onRecovery: input.onRecovery,
      // The command beside this one replaces the photo's own pixels, so only the document and its bridge bind the mask.
      sourceIsCurrent: () => true,
      bridgeIsCurrent: () => {
        const live = useEditorStore.getState();
        return live.document?.id === before.id && live.resourceBridge === bridge;
      },
    }) : null;
    if (!owner) return null;
    owners.push(owner);
  }
  const registry = createCreativePartnerNativeResourceRegistryV1(input.onRecovery);
  const handles = owners.map((owner, index) => registry.register(owner, () => renderer.layerResourceAbsent(input.resourcePlan[index]!.targetLayerId)));
  if (!handles.every(handle => handle !== null)) return null;
  const transition = registry.transition([], handles);
  for (const handle of handles) registry.release(handle);
  return transition;
}

export async function commitFullSizeDenoiseKeepV1(input: Readonly<{
  beforeDocument: Document;
  afterModelDocument: Document;
  guard: CreativePartnerKeepGuardV1;
  renderer: Compositor;
  bridge: LayerResourceBridge;
  denoisePermille: number;
  hasModelAdjustments: boolean;
  /** What History calls a Keep that carries a look as well; noise reduction alone keeps the filter's own name. */
  label: string;
  /** Installs, and for Undo and Redo removes and returns, the masks of the look kept with it. */
  lookMasks: CreativePartnerResourceOwnerV1 | null;
  signal: AbortSignal;
  runDenoise: DenoiseKernelRunnerV1;
}>): Promise<
  | Readonly<{ code: 'committed'; historyCommand: Command }>
  | Readonly<{ code: 'refused'; reason: 'cancelled' | 'stale-source' | 'publication-refused' }>
  | Readonly<{ code: 'uncertain' }>
> {
  const {
    beforeDocument, afterModelDocument, guard, renderer, bridge,
    denoisePermille, hasModelAdjustments, lookMasks, signal, runDenoise,
  } = input;
  if (signal.aborted) return { code: 'refused', reason: 'cancelled' };
  const baseLayer = beforeDocument.layers[0];
  const copyLayerChecked = bridge.copyLayerChecked;
  const restoreLayerChecked = bridge.restoreLayerChecked;
  if (
    !guard.current()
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

  if (lookMasks && !(lookMasks.prepareAsync ? await lookMasks.prepareAsync(signal) : lookMasks.prepare())) {
    return lookMasks.isBlocked() ? { code: 'uncertain' } : { code: 'refused', reason: signal.aborted ? 'cancelled' : 'publication-refused' };
  }
  const refuse = (reason: 'cancelled' | 'stale-source' | 'publication-refused') =>
    !lookMasks || lookMasks.rollbackUnpublished() ? { code: 'refused' as const, reason } : { code: 'uncertain' as const };

  if (!guard.current()) {
    return refuse('stale-source');
  }

  const label = hasModelAdjustments ? input.label : WHOLE_LAYER_FILTER_CATALOG.denoiseImage.label;
  const backupId = createId('op-backup');
  const finalId = createId('op-final');
  const copies = keepCopiesV1(finalId, copyLayerChecked);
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
      copyLayer: copies.copyLayer,
      upload: () => renderer.uploadPixelsToLayer(baseLayer.id, sourcePixels.width, sourcePixels.height, output),
      readback: () => renderer.readLayerPixelsSrgb(baseLayer),
      restoreLayer: restoreLayerChecked,
      disposeBackup: bridge.disposeBackup,
      commit: () => guard.publish(state => (
        hasModelAdjustments
          ? state.commitCompletedDocumentResourceCommand(
              label,
              beforeDocument,
              { ...afterModelDocument, revision: beforeDocument.revision },
              // The masks go first: they refuse before the photo's own pixels move.
              copies.redo(() => { lookMasks?.redo(); useEditorStore.getState().resourceBridge?.restoreLayer(finalId, baseLayer.id); }),
              () => { lookMasks?.undo(); useEditorStore.getState().resourceBridge?.restoreLayer(backupId, baseLayer.id); },
              [finalId, backupId],
              historyBytes + (lookMasks?.retainedMemoryBytes ?? 0),
              lookMasks ? { disposeRetainedSnapshots: () => { lookMasks.disposeRetainedData(); } } : undefined,
            )
          : state.commitCompletedResourceCommand(
              label,
              copies.redo(() => { useEditorStore.getState().resourceBridge?.restoreLayer(finalId, baseLayer.id); }),
              () => { useEditorStore.getState().resourceBridge?.restoreLayer(backupId, baseLayer.id); },
              [finalId, backupId],
              historyBytes,
            )
      )),
    });
  } catch (error) {
    if (error instanceof WholeLayerPixelOpIntegrityError) return { code: 'uncertain' };
    return refuse('publication-refused');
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
  guard: CreativePartnerKeepGuardV1;
  renderer: Compositor;
  bridge: LayerResourceBridge;
  frameSubject: FrameSubjectOperationValueV1 | null;
  floorShadow: FloorShadowOperationValueV1 | null;
  backdropRgb: SplitCreativeAssignmentGraphV1['backdropRgb'];
  transparentBackdrop: boolean;
  context: SubjectFrameRenderContextV1;
  hasModelAdjustments: boolean;
  signal: AbortSignal;
}>): Promise<
  | Readonly<{ code: 'committed'; historyCommand: Command }>
  | Readonly<{ code: 'refused'; reason: 'cancelled' | 'stale-source' | 'publication-refused' }>
  | Readonly<{ code: 'uncertain' }>
> {
  const {
    beforeDocument, afterModelDocument, graph, guard, renderer, bridge,
    frameSubject, floorShadow, backdropRgb, transparentBackdrop, context, hasModelAdjustments, signal,
  } = input;
  if (signal.aborted) return { code: 'refused', reason: 'cancelled' };
  const baseLayer = beforeDocument.layers[0];
  if (
    !guard.current()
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

  const fullAlpha = await fullSizeSubjectAlphaV1(context, working, sourcePixels, signal);
  if (signal.aborted) return { code: 'refused', reason: 'cancelled' };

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
    backdropRgb ?? (transparentBackdrop ? [0, 0, 0] : null),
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
    transparentBackdrop,
    frameSubject,
    floorShadow,
    targetWidth,
    targetHeight,
    sweep,
  });
  if (!rendered || signal.aborted) return { code: 'refused', reason: signal.aborted ? 'cancelled' : 'publication-refused' };

  if (!guard.current()) {
    return { code: 'refused', reason: 'stale-source' };
  }

  const label = creativeAssignmentHistoryLabelV1(graph);
  // The product moved inside the frame, and every adjustment's area moves with it.
  const placedLayers = afterModelDocument.layers.map(layer => areasInSubjectFrameV1(layer, rendered.moved, sourcePixels, rendered));
  const areasMoved = placedLayers.some((layer, index) => layer !== afterModelDocument.layers[index]);

  // Dimension-changing Keep (e.g. 543x1000 -> 1000x1000 Extend to 1:1) or replacing a masked photo:
  // install a fresh unmasked raster layer and commit as one History command so Undo restores original dimensions and mask.
  if (targetWidth !== beforeDocument.width || targetHeight !== beforeDocument.height || baseLayer.hasMask) {
    const nextLayer = {
      ...createRasterLayer({
        name: baseLayer.name,
        width: targetWidth,
        height: targetHeight,
        sourceSize: { w: rendered.width, h: rendered.height },
        aiMade: baseLayer.aiMade,
      }),
      effects: hasModelAdjustments ? structuredClone(placedLayers[0]?.effects ?? []) : [],
    };
    const extraLayers = hasModelAdjustments
      ? placedLayers.slice(1).map(layer => ({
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
    const witness = guard.publish(state => state.commitCompletedDocumentResourceCommand(
      label,
      beforeDocument,
      afterDoc,
      install,
      remove,
      [],
      rendered.rgba.byteLength,
    ));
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
  const copies = keepCopiesV1(finalId, copyLayerChecked);
  const historyBytes = fullLayerHistoryBytes(sourcePixels.width, sourcePixels.height);
  // A background kept earlier is drawn into these pixels, so its own layer goes: its mask lies where the product was.
  const layersChange = hasModelAdjustments || areasMoved || afterModelDocument.layers.length !== beforeDocument.layers.length;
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
      copyLayer: copies.copyLayer,
      upload: () => renderer.uploadPixelsToLayer(baseLayer.id, rendered.width, rendered.height, rendered.rgba),
      readback: () => renderer.readLayerPixelsSrgb(baseLayer),
      restoreLayer: restoreLayerChecked,
      disposeBackup: bridge.disposeBackup,
      commit: () => guard.publish(state => (
        layersChange
          ? state.commitCompletedDocumentResourceCommand(
              label,
              beforeDocument,
              { ...afterModelDocument, layers: placedLayers, revision: beforeDocument.revision },
              copies.redo(() => { useEditorStore.getState().resourceBridge?.restoreLayer(finalId, baseLayer.id); }),
              () => { useEditorStore.getState().resourceBridge?.restoreLayer(backupId, baseLayer.id); },
              [finalId, backupId],
              historyBytes,
            )
          : state.commitCompletedResourceCommand(
              label,
              copies.redo(() => { useEditorStore.getState().resourceBridge?.restoreLayer(finalId, baseLayer.id); }),
              () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, baseLayer.id),
              [finalId, backupId],
              historyBytes,
            )
      )),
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
  guard: CreativePartnerKeepGuardV1;
}>): { code: 'committed'; historyCommand: Command } | { code: 'refused' } | { code: 'uncertain' } {
  const { document, history, renderer, bridge, graph, patch, pixels, guard } = input;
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
  if (!admission.admitted || !guard.current() || !renderer.layerResourceAbsent(layer.id)) return { code: 'refused' };
  try {
    install(bridge);
    const installed = renderer.captureLayerResourceWitness(layer.id, patch.width, patch.height);
    if (installed && guard.current() && renderer.layerResourceWitnessMatches(installed)) {
      const witness = guard.publish(state => state.commitCompletedDocumentResourceCommand(
        creativeAssignmentHistoryLabelV1(graph), document, draft,
        () => install(useEditorStore.getState().resourceBridge),
        () => useEditorStore.getState().resourceBridge?.disposeLayer(layer.id),
        undefined, pixels.byteLength,
      ));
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
 * True when this Keep's own step is in History and the photo is no longer the one the Keep left: the person edited it,
 * or took the Keep back, straight after it landed. The Keep stands, and Ask treats the photo as changed.
 */
function changedSinceKeepV1(command: Command, published: Document | null): boolean {
  const { document, history, automationIsolationQuarantine } = useEditorStore.getState();
  return !!document && !automationIsolationQuarantine
    && (history.undoStack.includes(command) || history.redoStack.includes(command))
    && (document !== published || commandPublishedForDocument(document) !== command);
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
  /** The masks `builtDocument` names. Only noise reduction can carry them; anything else refuses before it writes. */
  resourcePlan: CreativeAssignmentCompiledV1['resourcePlan']; onRecovery: () => void;
}>): Promise<
  | Readonly<{ code: 'refused'; reason: DestructiveKeepRefusalV1 }>
  | Readonly<{ code: 'uncertain' }>
  /** Kept, and the photo changed again before it could be read back. */
  | Readonly<{ code: 'changed-since'; historyCommand: Command }>
  | Readonly<{ code: 'committed'; historyCommand: Command; published: Document; postState: ReturnType<typeof useEditorStore.getState>; keptDigest: string | null }>
> {
  const { split, renderer, storage } = input;
  const hasModelAdjustments = split.mappedGraph.operations.length > 0;
  const guard = createCreativePartnerKeepGuardV1({ document: input.anchorDocument, history: input.anchorHistory, bridge: input.bridge, renderer, sourceCurrent: input.keepCurrent });
  let historyCommand: Command | null = null;
  let layerFromAreaCompositeBefore: string | null = null;
  // A look kept earlier already has its mask, and keeps it under the same layer; only a new look's mask must be installed.
  const newMasks = input.resourcePlan.filter(resource => !input.anchorDocument.layers.some(layer => layer.id === resource.targetLayerId && layer.hasMask));
  if (newMasks.length > 0 && split.denoise === null) return { code: 'refused' as const, reason: 'unsupported' as const };
  if (split.crop !== null || split.straighten !== null) {
    if (!input.commitDocumentGeometry) return { code: 'refused' as const, reason: 'unsupported' as const };
    const geomOp = buildGeometryKeepOperationV1(input.anchorDocument, split.crop, split.straighten);
    const frameEffectLayerId = input.frameEffectLayerId;
    const afterTransform = frameEffectLayerId ? (after: Document) => installOrderedFrameEffectsV1(
      after, input.builtDocument, input.graph, input.globalEffectIds, frameEffectLayerId,
    ) : hasModelAdjustments ? (after: Document): Document => ({ ...after, layers: framedLayersWithLookV1(after, input.builtDocument) })
      : undefined;
    // True: a kept crop refits the view (as the product-frame Keep does), so the photo is not left in a corner.
    const witness = await input.commitDocumentGeometry(geomOp, afterTransform, true, creativeAssignmentHistoryLabelV1(input.graph));
    const post = useEditorStore.getState();
    if (!witness || !post.document || post.document === input.anchorDocument) {
      const label = creativeAssignmentHistoryLabelV1(input.graph);
      // Nothing was published, so a changed History is the person's own edit, unless its last step is this Keep's.
      if (post.automationIsolationQuarantine || post.history !== input.anchorHistory && post.history.undoStack.at(-1)?.label === label) return { code: 'uncertain' as const };
      return { code: 'refused' as const, reason: guard.current() ? 'publication-refused' as const : 'stale-source' as const };
    }
    historyCommand = commandPublishedForWitness(witness);
  } else if (split.frameSubject !== null || split.floorShadow !== null) {
    if (!input.subjectFrameContext) return { code: 'refused' as const, reason: 'unsupported' as const };
    const edits = shopEditsInGraphV1(input.graph);
    const frameOutcome = edits
      ? await commitCreativePartnerProductDraftV1({
        sourceDocument: input.anchorDocument, compiledDocument: input.builtDocument, graph: input.graph,
        guard, renderer, context: input.subjectFrameContext, edits, signal: input.signal,
      })
      : await commitFullSizeSubjectFrameOrShadowKeepV1({
        beforeDocument: input.anchorDocument,
        afterModelDocument: input.builtDocument,
        graph: input.graph,
        guard,
        renderer,
        bridge: input.bridge,
        frameSubject: split.frameSubject,
        floorShadow: split.floorShadow,
        backdropRgb: split.backdropRgb,
        transparentBackdrop: split.transparentBackdrop,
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
      renderer, bridge: input.bridge, mask, cut, guard });
    if (made.code === 'refused') return { code: 'refused' as const, reason: 'publication-refused' as const };
    if (made.code === 'uncertain') return { code: 'uncertain' as const };
    historyCommand = made.historyCommand;
    layerFromAreaCompositeBefore = compositeBefore;
  } else if (input.markRepair) {
    const repair = commitMarkRemovalKeep({
      document: input.anchorDocument, history: input.anchorHistory, graph: input.graph, renderer, bridge: input.bridge,
      ...input.markRepair, guard,
    });
    if (repair.code === 'refused') return { code: 'refused' as const, reason: 'publication-refused' as const };
    if (repair.code === 'uncertain') return { code: 'uncertain' as const };
    historyCommand = repair.historyCommand;
  } else if (split.denoise !== null) {
    const lookMasks = newMasks.length === 0 ? null : keptLookMasksV1({ document: input.builtDocument, before: input.anchorDocument,
      resourcePlan: newMasks, masks: input.masks, renderer, bridge: input.bridge, onRecovery: input.onRecovery });
    if (newMasks.length > 0 && !lookMasks) return { code: 'refused' as const, reason: 'unsupported' as const };
    const denoiseOutcome = await commitFullSizeDenoiseKeepV1({
      beforeDocument: input.anchorDocument,
      afterModelDocument: input.builtDocument,
      guard,
      renderer,
      bridge: input.bridge,
      denoisePermille: split.denoise.denoisePermille,
      hasModelAdjustments,
      label: creativeAssignmentHistoryLabelV1(input.graph),
      lookMasks,
      signal: input.signal,
      runDenoise: input.runDenoise,
    });
    if (denoiseOutcome.code === 'refused') return denoiseOutcome;
    if (denoiseOutcome.code === 'uncertain') return { code: 'uncertain' as const };
    historyCommand = denoiseOutcome.historyCommand;
  }

  const postState = useEditorStore.getState();
  const published = postState.document;
  if (historyCommand && changedSinceKeepV1(historyCommand, published)) return { code: 'changed-since' as const, historyCommand };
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

/** A mask resource the adapter keeps installed for a kept draft, by target layer. */
export type CreativePartnerRetainedResourceV1 = { handle: CreativePartnerNativeResourceHandleV1; acceptanceId: string; referenceKey: string | null; readonly onPublished: () => void };

/**
 * What the adapter's native Keep ports read from the adapter. The values a Keep rebases (`original`, `sourceModel`,
 * the resource maps) are accessors on the adapter's own variables, so these ports see them as the adapter does.
 */
export interface CreativePartnerAdapterKeepV1 {
  readonly compiler: CreativeAssignmentCompilerPortV1;
  readonly claims: WeakMap<object, CreativePartnerKeepPreparationV1>;
  readonly claimCandidates: WeakMap<object, CreativePartnerAdapterCandidateV1>;
  readonly current: (c: CreativePartnerAdapterCandidateV1) => boolean;
  readonly absent: (c: CreativePartnerAdapterCandidateV1) => boolean;
  readonly displayedCurrent: (c: CreativePartnerAdapterCandidateV1) => boolean;
  readonly clear: (c: CreativePartnerAdapterCandidateV1) => boolean;
  readonly localMaskedCrop: (split: SplitCreativeAssignmentGraphV1) => ReturnType<typeof buildGeometryKeepOperationV1> | null;
  readonly geometryKeepPlan: (split: SplitCreativeAssignmentGraphV1, compiled: Document, live: Pick<CreativePartnerNativeEnvironmentV1, 'document' | 'history'>) =>
    | Readonly<{ code: 'planned'; plan: Extract<ReturnType<typeof planDocumentGeometry>, { kind: 'planned' }>; masked: ReturnType<typeof buildGeometryKeepOperationV1> | null }>
    | Readonly<{ code: 'refused'; reason: 'unsupported' }> | null;
  readonly renderer: Compositor;
  readonly registry: ReturnType<typeof createCreativePartnerNativeResourceRegistryV1>;
  readonly block: () => void;
  readonly readHistoryEnvironment: () => Readonly<{ document: Document | null; bridge: LayerResourceBridge | null }> | null;
  readonly initialBridge: LayerResourceBridge;
  readonly storage: 'rgba16f-float32' | 'rgba8';
  /** The photo may be see-through: a cutout, or a photo whose own mask hides part of it. */
  readonly photoSeeThrough: boolean;
  readonly committedResources: Map<string, CreativePartnerRetainedResourceV1>;
  pendingResources: Map<string, CreativePartnerRetainedResourceV1> | null;
  pendingOwner: CreativePartnerResourceOwnerV1 | null;
  readonly original: Document;
  readonly sourceModel: string;
  readonly onPublication: CreativePartnerNativeKeepPortsV1['onPublication'];
  readonly reviews: WeakMap<object, CreativePartnerKeepTicketV1>;
  readonly refinedMasks: WeakMap<CreativePartnerAdapterMaskV1, Uint8Array>;
  readonly keptTransparentBackdrop: boolean;
  readonly ports: Pick<CreativePartnerCandidateAdapterDependenciesV1, 'commitDocumentGeometry' | 'readEnvironment'>;
  readonly denoiseRunner: Readonly<{ run: DenoiseKernelRunnerV1 }>;
  readonly initialDocumentEpoch: number;
  readonly initialContextGeneration: number;
  readonly rebaseGeometryKeep: (c: CreativePartnerAdapterCandidateV1, published: Document, history: CreativePartnerNativeEnvironmentV1['history'], review: CreativeAssignmentPublicationReviewV1,
    keptDigest: string | null, environment: CreativePartnerNativeEnvironmentV1, commitIds: CreativeAssignmentNativeIdsV1) => Command | null;
  readonly sourceDocument: Document;
  readonly source: CreativeAssignmentSourceV1;
  readonly recovery: boolean;
}

/** The adapter's native Keep ports. Keep-only, so they load with this module (see the note at the top). */
export function createCreativePartnerAdapterNativeKeepPortsV1(a: CreativePartnerAdapterKeepV1): CreativePartnerNativeKeepPortsV1 {
  const { compiler, claims, claimCandidates, current, absent, displayedCurrent, clear, geometryKeepPlan, renderer, registry, block, readHistoryEnvironment, storage, photoSeeThrough } = a;
  const keepRescaledText = new WeakMap<CreativePartnerKeepPreparationV1, readonly RescaledGeometryTextLayer[]>();
  return { compiler, documentModel: creativePartnerDocumentModelV1,
    withPublication(p, action) {
      const c = claimCandidates.get(p); if (!c) return undefined;
      return c.publicationContext ? c.publicationContext.withPublication(action) : action();
    },
    claim(ticket) { const value = claims.get(ticket.token); claims.delete(ticket.token); return value ?? null; },
    isCurrent(p) { const c = claimCandidates.get(p); return !!c && current(c) && !!c.proof && p.review.finalFrameId === c.frame?.frameId
      && p.review.proofDigests.length === 1 && p.review.proofDigests[0] === c.proof.proofDigest
      && (c.releasedForKeep ? absent(c) : displayedCurrent(c)); },
    releasePreview(p) { const c = claimCandidates.get(p); if (!c || !displayedCurrent(c)) return false; c.releasedForKeep = true; return clear(c); },
    materializeForKeep(p, built) {
      const c = claimCandidates.get(p);
      if (!c || !c.split.changesDocumentPixelsOrGeometry) return built.document;
      const keep = geometryKeepPlan(c.split, built.document, p.anchor);
      if (keep?.code !== 'planned' || !keep.masked || keep.masked.kind !== 'crop') return null;
      const { plan, masked: crop } = keep;
      const { w: width, h: height } = plan.outputSize;
      const rawAfter = materializeDocumentGeometryPlan(plan, built.document);
      if (!rawAfter) return null;
      const redraw = textRedrawAbilities(a.initialBridge);
      const scaledText = scaleDocumentGeometryText(built.document, rawAfter, plan, renderer.caps?.maxTextureSize ?? Infinity, redraw.rendered, redraw);
      if (scaledText.rescaled.length > 0) keepRescaledText.set(p, scaledText.rescaled);
      const after = scaledText.document;
      const outputMasks: CreativePartnerAdapterMaskV1[] = [];
      const emptied = new Set<string>();
      for (const mask of c.keepMasks ?? c.masks) {
        let alpha8: Uint8Array | null;
        if (cropResamples(crop, mask.region)) {
          // A turn: the mask is cut as Keep cuts the mask of a look already on the photo, which a turn's draft shows turned whole.
          alpha8 = cutAreaMaskOnFrameV1(mask.alpha8, mask.region.width, mask.region.height, crop, width, height);
          if (!alpha8) return null;
        } else {
          const frame = new Uint8Array(crop.width * crop.height);
          for (let y = 0; y < crop.height; y += 1) {
            const start = (crop.y + y) * mask.region.width + crop.x;
            frame.set(mask.alpha8.subarray(start, start + crop.width), y * crop.width);
          }
          alpha8 = width === crop.width && height === crop.height
            ? frame : upsampleAlpha8Bilinear(frame, crop.width, crop.height, width, height);
        }
        const maskDigest = reviewedSelectionAlpha8DigestV1(width, height, alpha8);
        if (!maskDigest) return null;
        const coverage = maskCoverage(alpha8);
        // The crop left none of this area in the frame: its look changes nothing, so it is not kept as an empty layer.
        if (coverage === 'none') { emptied.add(mask.region.regionId); continue; }
        outputMasks.push({ region: { ...mask.region, width, height, maskDigest }, alpha8, localPreview: true, ...(coverage === 'all' ? { coversFrame: true as const } : {}) });
      }
      c.keepMasks = outputMasks;
      const dropped = new Set(built.resourcePlan.filter(resource => resource.kind === 'mask-only' && emptied.has(resource.regionId)).map(resource => resource.targetLayerId));
      return dropped.size === 0 ? after : { ...after, layers: after.layers.filter(layer => !dropped.has(layer.id)),
        activeLayerId: after.activeLayerId !== null && dropped.has(after.activeLayerId) ? after.layers[0]!.id : after.activeLayerId };
    },
    resources(p, built) {
      {
        if (a.pendingResources || built.strategy !== 'masked-adjustment-v1') throw new Error('cp-resource-transition-busy');
        const rescaledText = keepRescaledText.get(p) ?? [];
        const wrapWithText = (inner: CreativePartnerResourceOwnerV1 | null): CreativePartnerResourceOwnerV1 | null => {
          if (rescaledText.length === 0) return inner;
          const renderText = prepareScaledGeometryTextLayers(() => readHistoryEnvironment()?.bridge ?? a.initialBridge, rescaledText);
          let textApplied = false;
          const applyAfter = () => {
            try { renderText('after'); textApplied = true; return true; }
            catch {
              if (inner) inner.rollbackUnpublished();
              return false;
            }
          };
          return {
            retainedMemoryBytes: inner?.retainedMemoryBytes ?? 0,
            prepare() {
              if (inner && !inner.prepare()) return false;
              return applyAfter();
            },
            ...(inner?.prepareAsync ? {
              async prepareAsync(signal?: AbortSignal) {
                if (!(await inner.prepareAsync!(signal))) return false;
                return applyAfter();
              },
            } : {}),
            verifyInstalled: () => (inner ? inner.verifyInstalled() : true),
            rollbackUnpublished() {
              let ok = true;
              if (textApplied) {
                try { renderText('before'); textApplied = false; } catch { ok = false; }
              }
              return (inner ? inner.rollbackUnpublished() : true) && ok;
            },
            undo() {
              inner?.undo();
              renderText('before');
            },
            redo() {
              inner?.redo();
              renderText('after');
            },
            disposeRetainedData() { inner?.disposeRetainedData(); },
            isBlocked: () => (inner ? inner.isBlocked() : false),
          };
        };
        if (built.resourcePlan.length === 0 && a.committedResources.size === 0) return wrapWithText(null);
        const after = new Map<string, CreativePartnerRetainedResourceV1>(); a.pendingResources = after;
        for (const resource of built.resourcePlan) {
          if (resource.kind !== 'mask-only' && resource.kind !== 'frozen-reference') throw new Error('cp-resource-strategy-unavailable');
          const mask = (claimCandidates.get(p)?.keepMasks ?? p.masks).find(value => value.region.regionId === resource.regionId);
          const layer = built.document.layers.find(value => value.id === resource.targetLayerId);
          if (!mask || !layer) throw new Error('cp-resource-region-unavailable');
          const referenceKey = resource.kind === 'frozen-reference' ? JSON.stringify(p.draft.graph.protection) : null;
          const previous = a.committedResources.get(resource.targetLayerId);
          if (previous) {
            if (previous.acceptanceId !== mask.region.acceptanceId || previous.referenceKey !== referenceKey || !registry.isInstalled(previous.handle)) throw new Error('cp-resource-alias');
            after.set(resource.targetLayerId, previous); continue;
          }
          // Capture the original used by this command. A later Keep can rebase the adapter,
          // and a tab switch replaces textures through checked local pages.
          const historySource = a.original;
          const historySourceModel = a.sourceModel;
          const sourceProofs = a.original.layers.filter(item => item.type === 'raster' || item.hasMask)
            .map(item => renderer.captureLayerHistoryResourceProof(item.id, item.sourceSize.w, item.sourceSize.h));
          // Once kept, History's order stands for the photo: a later crop or rotation and its Undo rebuild the photo's textures.
          let published = false;
          const sourceIsCurrent = () => creativePartnerDocumentModelV1(historySource) === historySourceModel
            && (published || sourceProofs.every(proof => proof?.() === true));
          const bridgeIsCurrent = () => {
            const live = readHistoryEnvironment();
            return live?.document?.id === historySource.id && live.bridge === a.initialBridge;
          };
          const ownerInput = { layer, mask, renderer, bridge: a.initialBridge, sourceIsCurrent, bridgeIsCurrent,
            retainAcrossPaging: true, onRecovery: block };
          const c = claimCandidates.get(p);
          const owner = resource.kind === 'frozen-reference'
            ? c?.protection && createCreativePartnerFrozenReferenceResourceOwnerV1({ ...ownerInput, reference: c.protection.pixels })
            : createCreativePartnerAdjustmentMaskResourceOwnerV1(ownerInput);
          if (!owner) throw new Error('cp-mask-owner-unavailable');
          const handle = registry.register(owner, () => bridgeIsCurrent() && renderer.layerResourceAbsent(resource.targetLayerId)
            && !renderer.resources.isLayerResourcePaged(resource.targetLayerId));
          if (!handle) { owner.disposeRetainedData(); throw new Error('cp-mask-registration-unavailable'); }
          after.set(resource.targetLayerId, { handle, acceptanceId: mask.region.acceptanceId, referenceKey, onPublished: () => { published = true; } });
        }
        const pendingOwner = registry.transition([...a.committedResources.values()].map(value => value.handle), [...after.values()].map(value => value.handle));
        if (!pendingOwner) throw new Error('cp-mask-transition-unavailable');
        const wrappedOwner = wrapWithText(pendingOwner)!;
        a.pendingOwner = wrappedOwner;
        return wrappedOwner;
      }
    }, onRecovery: block,
    async verifyKept(p, built) {
      const c = claimCandidates.get(p);
      if (!c || c.attempt.origin !== 'local' || c.protection) return !!c;
      let provenNativeDigest: string | null = null;
      // A module that fails to load is an unproven Keep, so it refuses before anything is written.
      const keptProof = await import('./creativePartnerKeptProof').catch(() => null);
      if (!keptProof) return false;
      // With every look dropped the Keep is a crop alone: no look means no edge outside which the photo must be unchanged.
      const cropAlone = c.split.changesDocumentPixelsOrGeometry && built.proofStages.length === 0;
      if (!cropAlone && !await keptProof.proveCreativePartnerKeptComplementV1({ renderer, compiled: built, masks: c.keepMasks ?? c.masks, baselineDocument: p.anchor.document,
        sourceAllowsTranslucent: photoSeeThrough,
        isCurrent: () => current(c) && c.releasedForKeep && absent(c), signal: c.controller.signal,
        onFinalNativeDigest: digest => { provenNativeDigest = digest; } })) return false;
      const allowTranslucent = photoSeeThrough
        || built.document.layers.some(layer => layer.visible && layer.type === 'adjustment'
          && layer.effects.length === 1 && layer.effects[0]!.type === 'color-fill'
          && layer.effects[0]!.params.subjectSafeMask === true && layer.effects[0]!.params.transparent === true);
      const keptDigest = provenNativeDigest ?? (await digestCreativePartnerNativeFrameV1({ renderer, document: built.document,
        width: built.document.width, height: built.document.height, storage, localPreview: true, allowTranslucent,
        isCurrent: () => current(c) && c.releasedForKeep && absent(c) }))?.nativeDigest ?? null;
      if (!keptDigest || !c.proof) return false;
      c.proof = { ...c.proof, nativeDigest: keptDigest };
      return true;
    },
    onPublication: a.onPublication,
  };
}

/**
 * The adapter's Keep: consumes the review, refines local masks at full size, then commits a destructive draft (crop,
 * frame, lift, mark removal, denoise) or runs the native Keep. Keep-only, so it loads with this module; the adapter
 * awaits that load before the review is consumed.
 */
export async function keepCreativePartnerCandidateV1(a: CreativePartnerAdapterKeepV1, review: CreativeAssignmentPublicationReviewV1,
  signal?: AbortSignal): Promise<CreativePartnerKeepOutcomeV1> {
  const { reviews, claims, claimCandidates, refinedMasks, current, absent, displayedCurrent, clear, localMaskedCrop, compiler, renderer, registry,
    block, storage, photoSeeThrough, keptTransparentBackdrop, ports, denoiseRunner, initialBridge, initialDocumentEpoch,
    initialContextGeneration, rebaseGeometryKeep } = a;
    const ticket = reviews.get(review); reviews.delete(review);
    if (!ticket) return { code: 'refused', reviewId: review.reviewId, reason: 'publication-refused' };
    const p = claims.get(ticket.token); const c = p && claimCandidates.get(p);
    const abort = () => c?.controller.abort(); signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
    try {
      if (c?.attempt.origin === 'local') {
        const keepMasks: CreativePartnerAdapterMaskV1[] = [];
        for (const mask of c.masks) {
          const alpha8 = refinedMasks.get(mask) ?? (mask.forKeep ? await mask.forKeep(c.controller.signal) : mask.alpha8);
          if (!alpha8 || !current(c) || !regionMaskIsAdmittedV1(alpha8, a.sourceDocument.width, a.sourceDocument.height, Number.MAX_SAFE_INTEGER))
            return { code: 'refused', reviewId: review.reviewId, reason: 'stale-region' };
          const maskDigest = await reviewedSelectionAlpha8DigestAsyncV1(a.sourceDocument.width, a.sourceDocument.height, alpha8, c.controller.signal);
          if (!maskDigest || !current(c)) return { code: 'refused', reviewId: review.reviewId, reason: 'stale-region' };
          refinedMasks.set(mask, alpha8);
          keepMasks.push({ region: { ...mask.region, maskDigest }, alpha8, localPreview: true });
        }
        c.keepMasks = keepMasks;
        if (a.sourceDocument.width * a.sourceDocument.height >= 4_000_000) {
          await new Promise<void>(resolve => setTimeout(resolve, 0));
        }
      }
      if (c?.split.changesDocumentPixelsOrGeometry && !localMaskedCrop(c.split)) {
        const claimed = claims.get(ticket.token);
        claims.delete(ticket.token);
        if (!claimed || claimed.signal.aborted || !current(c) || !c.proof
          || claimed.review.finalFrameId !== c.frame?.frameId
          || claimed.review.proofDigests.length !== 1
          || claimed.review.proofDigests[0] !== c.proof.proofDigest
          || !displayedCurrent(c)
          || useEditorStore.getState().document !== claimed.anchor.document
          || useEditorStore.getState().history !== claimed.anchor.history) {
          return { code: 'refused', reviewId: review.reviewId, reason: claimed?.signal.aborted ? 'cancelled' : 'stale-source' };
        }
        const destructiveResult = await automationExecutionGate.runExclusive(async () => {
          if (claimed.signal.aborted || !current(c) || !displayedCurrent(c)
            || useEditorStore.getState().document !== claimed.anchor.document
            || useEditorStore.getState().history !== claimed.anchor.history) {
            return { code: 'refused' as const, reason: claimed.signal.aborted ? 'cancelled' as const : 'stale-frame' as const };
          }
          const built = compiler.compile({ ...claimed.compileInput, ownedIds: claimed.commitIds });
          if (built.code !== 'compiled') return { code: 'refused' as const, reason: built.reason };
          if (!compiler.matchesPreparedGraph(claimed.preview, built, { from: claimed.previewIds, to: claimed.commitIds })) {
            return { code: 'refused' as const, reason: 'stale-frame' as const };
          }
          c.releasedForKeep = true;
          if (!clear(c)) return { code: 'refused' as const, reason: 'stale-frame' as const };

          // The commit itself (crop or straighten, subject frame or shadow, lift or copy, mark removal, denoise)
          // and its first full-size readback.
          const made = await commitDestructiveKeepV1({ split: c.split, graph: c.draft.graph,
            frameEffectLayerId: c.frameEffectLayerId, subjectFrameContext: c.subjectFrameContext, markRepair: c.markRepair,
            masks: c.keepMasks ?? c.masks, anchorDocument: claimed.anchor.document, anchorHistory: claimed.anchor.history,
            globalEffectIds: claimed.commitIds.globalEffects, signal: claimed.signal, builtDocument: built.document,
            resourcePlan: built.resourcePlan, onRecovery: block, renderer,
            bridge: initialBridge, storage, allowTranslucent: photoSeeThrough || keptTransparentBackdrop,
            commitDocumentGeometry: ports.commitDocumentGeometry, runDenoise: denoiseRunner.run,
            keepCurrent: () => !claimed.signal.aborted && current(c) && c.releasedForKeep && absent(c) });
          if (made.code === 'changed-since') return { code: 'committed' as const, historyCommand: made.historyCommand };
          if (made.code !== 'committed') return made;
          const { historyCommand, published, postState, keptDigest } = made;
          // The tab mirror can lag the store publication until the next render. Use the
          // verified published document for the readback, then require the mirror to agree.
          const liveEnv = ports.readEnvironment();
          if (changedSinceKeepV1(historyCommand, published)) return { code: 'committed' as const, historyCommand };
          if (!keptDigest || !liveEnv || liveEnv.document !== published || liveEnv.history !== postState.history
            || liveEnv.bridge !== initialBridge || liveEnv.renderer !== renderer
            || liveEnv.documentEpoch !== initialDocumentEpoch || liveEnv.contextGeneration !== initialContextGeneration) return { code: 'uncertain' as const };

          if (!rebaseGeometryKeep(c, published, postState.history, review, keptDigest, liveEnv, claimed.commitIds)) return { code: 'uncertain' as const };
          return { code: 'committed' as const, historyCommand };
        }, { signal: claimed.signal });

        if (destructiveResult.code === 'refused') return { code: 'refused', reviewId: review.reviewId, reason: destructiveResult.reason };
        if (destructiveResult.code === 'uncertain') { block(); return { code: 'uncertain', reviewId: review.reviewId }; }
        return { code: 'committed', reviewId: review.reviewId, branchId: review.branchId, historyCommand: destructiveResult.historyCommand,
          anchor: { currentSource: a.source, publicationId: review.reviewId, commandId: review.reviewId, ownedGraphDigest: review.graphDigest } };
      }
      const isTransparentOnlyMaskKeep = Boolean(
        c && c.attempt.origin === 'local'
        && !c.split.changesDocumentPixelsOrGeometry
        && c.draft.graph.protection === null
        && c.draft.graph.operations.length === 1
        && c.draft.graph.regions.length === 1
        && (() => {
          const op = c.draft.graph.operations[0]!;
          return op.kind === 'color-fill' && op.scope.kind === 'region' && op.opacityPermille === 1000 && op.transparentPermille >= 500;
        })()
        && typeof initialBridge.createMask === 'function'
        && (typeof initialBridge.uploadMaskTopDown === 'function' || typeof initialBridge.uploadMask === 'function'),
      );
      if (isTransparentOnlyMaskKeep && c) {
        const bgMask = (c.keepMasks ?? c.masks)[0]?.alpha8;
        const liveClaim = claims.get(ticket.token);
        if (bgMask && liveClaim && bgMask.length === a.sourceDocument.width * a.sourceDocument.height
          && liveClaim.anchor.document.layers.length === 1
          && liveClaim.anchor.document.layers[0]?.type === 'raster'
          && !liveClaim.anchor.document.layers[0].hasMask) {
          const { width, height } = a.sourceDocument;
          const subjectNorm = new Float32Array(bgMask.length);
          for (let i = 0; i < bgMask.length; i += 1) subjectNorm[i] = (255 - bgMask[i]!) / 255;
          const subjectSelection = createSelectionFromNormalizedMask(width, height, subjectNorm);
          const { findPhotoMaskTarget } = await import('@/ui/canvas/photoMask');
          const target = findPhotoMaskTarget(liveClaim.anchor.document, subjectSelection, renderer, () => undefined);
          if (target && !target.layer.hasMask) {
            await target.readyEdges?.();
            const claimed = claims.get(ticket.token);
            claims.delete(ticket.token);
            if (!claimed || claimed.signal.aborted || !current(c) || !c.proof
              || claimed.review.finalFrameId !== c.frame?.frameId
              || claimed.review.proofDigests.length !== 1
              || claimed.review.proofDigests[0] !== c.proof.proofDigest
              || !displayedCurrent(c)
              || useEditorStore.getState().document !== claimed.anchor.document
              || useEditorStore.getState().history !== claimed.anchor.history) {
              return { code: 'refused', reviewId: review.reviewId, reason: claimed?.signal.aborted ? 'cancelled' : 'stale-source' };
            }
            const maskResult = await automationExecutionGate.runExclusive(async () => {
              if (claimed.signal.aborted || !current(c) || !displayedCurrent(c)
                || useEditorStore.getState().document !== claimed.anchor.document
                || useEditorStore.getState().history !== claimed.anchor.history) {
                return { code: 'refused' as const, reason: claimed.signal.aborted ? 'cancelled' as const : 'stale-frame' as const };
              }
              c.releasedForKeep = true;
              if (!clear(c)) return { code: 'refused' as const, reason: 'stale-frame' as const };
              const label = creativeAssignmentHistoryLabelV1(c.draft.graph);
              const ok = useEditorStore.getState().replaceLayerBackground(
                claimed.anchor.document,
                initialBridge,
                subjectSelection,
                null,
                target,
                label,
              );
              const postState = useEditorStore.getState();
              const published = postState.document;
              const historyCommand = commandPublishedForDocument(published);
              if (!ok || !published || !historyCommand || postState.history.undoStack.at(-1) !== historyCommand) {
                return { code: 'refused' as const, reason: 'publication-refused' as const };
              }
              if (changedSinceKeepV1(historyCommand, published)) return { code: 'committed' as const, historyCommand };
              const keptDigest = (await digestCreativePartnerNativeFrameV1({
                renderer,
                document: published,
                width: published.width,
                height: published.height,
                storage,
                localPreview: true,
                allowTranslucent: true,
                isCurrent: () => useEditorStore.getState().document === published,
              }))?.nativeDigest ?? null;
              const liveEnv = ports.readEnvironment();
              if (changedSinceKeepV1(historyCommand, published)) return { code: 'committed' as const, historyCommand };
              if (!keptDigest || !liveEnv || liveEnv.document !== published || liveEnv.history !== postState.history
                || liveEnv.bridge !== initialBridge || liveEnv.renderer !== renderer
                || liveEnv.documentEpoch !== initialDocumentEpoch || liveEnv.contextGeneration !== initialContextGeneration) {
                return { code: 'uncertain' as const };
              }
              if (!rebaseGeometryKeep(c, published, postState.history, review, keptDigest, liveEnv, claimed.commitIds)) {
                return { code: 'uncertain' as const };
              }
              return { code: 'committed' as const, historyCommand };
            }, { signal: claimed.signal });
            if (maskResult.code === 'refused') return { code: 'refused', reviewId: review.reviewId, reason: maskResult.reason };
            if (maskResult.code === 'uncertain') { block(); return { code: 'uncertain', reviewId: review.reviewId }; }
            return { code: 'committed', reviewId: review.reviewId, branchId: review.branchId, historyCommand: maskResult.historyCommand,
              anchor: { currentSource: a.source, publicationId: review.reviewId, commandId: review.reviewId, ownedGraphDigest: review.graphDigest } };
          }
        }
      }
      const result = await createCreativePartnerNativeKeepV1(createCreativePartnerAdapterNativeKeepPortsV1(a))(ticket);
      if (result.code === 'refused') return { ...result, reviewId: review.reviewId };
      if (result.code === 'uncertain' || result.recoveryRequired || a.recovery) return { code: 'uncertain', reviewId: review.reviewId };
      const historyCommand = result.publication.historyAfter.undoStack.at(-1);
      if (!historyCommand) { block(); return { code: 'uncertain', reviewId: review.reviewId }; }
      return { code: 'committed', reviewId: review.reviewId, branchId: review.branchId, historyCommand,
        anchor: { currentSource: a.source, publicationId: review.reviewId, commandId: review.reviewId, ownedGraphDigest: review.graphDigest } };
    } finally {
      signal?.removeEventListener('abort', abort);
      const pendingResources = a.pendingResources;
      if (pendingResources) for (const [id, value] of pendingResources) if (!a.committedResources.has(id)) registry.release(value.handle);
      a.pendingResources = null; a.pendingOwner = null;
    }
}
