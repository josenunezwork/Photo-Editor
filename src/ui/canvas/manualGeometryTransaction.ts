import type { MutableRefObject } from 'react';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { Document as EditorDocument } from '@/model/Document';
import { type Compositor } from '@/engine/Compositor';
import { type AgentDocumentGeometryResourceBundle } from '@/engine/agentDocumentGeometryResources';
import { MAX_RAW_TEXTURE_SNAPSHOT_BYTES } from '@/engine/gl/rawTextureLimits';
import { showMemoryLimit } from '@/ui/canvas/memoryLimitToast';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { type DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import { publishPointMove } from '@/lib/document/canvasPointMoves';
import { prepareSavedSelectionMove } from '@/lib/selection/savedSelectionMoveWorker';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { selectionRetainedBytes } from '@/model/Selection';
import { flushPendingRasterCommit, useEditorStore, type DocumentCommitWitness, type DocumentIsolationToken, type LayerResourceBridge } from '@/state/editorStore';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import { prepareScaledGeometryTextLayers, textRedrawAbilities } from '@/state/sourceLayerPixels';
import { scaleDocumentGeometryText } from '@/state/textUniformScale';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { type GeometryCompanion } from '@/ui/canvas/geometryCompanion';
import { withGeometryCompanion } from './geometryCompanionCommit';
import { geometryEditCanvasLimitMessage, geometryEditDocumentChangedMessage } from '@/ui/canvas/geometryEditCopy';
import {
  geometryEditRendererUnavailableMessage,
  geometryEditBusyMessage,
  geometryEditSuccessMessage,
  geometryEditRecoveryRequiredMessage,
  geometryEditFailedMessage,
  geometryEditLayerLimitMessage,
  geometryEditHistoryLabel,
} from './geometryEditResultCopy';

export interface ManualGeometryTransaction {
  readonly planned: Extract<ReturnType<typeof import('@/lib/document/documentGeometry').planDocumentGeometry>, { readonly kind: 'planned' }>;
  readonly runtime: Compositor;
  readonly showToast: ShowNotification;
  readonly work: ReturnType<typeof import('@/engine/documentGeometryResources').planDocumentGeometryResources>;
  readonly beforeDocument: EditorDocument;
  readonly initial: ReturnType<typeof useEditorStore.getState>;
  readonly accounting: ReturnType<typeof import('@/engine/documentGeometryResources').estimateDocumentGeometryResourceByteAccounting>;
  readonly companion: GeometryCompanion | undefined;
  readonly bridge: LayerResourceBridge;
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly sourceDocumentEditIsActive: () => boolean;
  readonly bundleModule: typeof import('@/engine/agentDocumentGeometryResources');
  readonly documentGeometryModule: typeof import('@/lib/document/documentGeometry');
  readonly afterTransform: ((after: EditorDocument) => EditorDocument) | undefined;
  readonly historyLabel: string | undefined;
  readonly operation: DocumentGeometryOperation;
  readonly fitViewportOnAspectChange: boolean;
  readonly fitViewportOnSizeChange: boolean;
  readonly resourceModule: typeof import('@/engine/documentGeometryResources');
}

/** The checked half of the manual whole-document geometry transaction, entered with the plan made and the source still current. */
export async function executeCheckedGeometry({
  planned, runtime, showToast, work, beforeDocument, initial, accounting,
  companion, bridge, compositorRef, sourceDocumentEditIsActive, bundleModule, documentGeometryModule, afterTransform,
  historyLabel, operation, fitViewportOnAspectChange, fitViewportOnSizeChange, resourceModule,
}: ManualGeometryTransaction): Promise<DocumentCommitWitness | undefined> {
  if (planned.outputSize.w > runtime.caps.maxTextureSize || planned.outputSize.h > runtime.caps.maxTextureSize) {
    showToast(geometryEditCanvasLimitMessage(runtime.caps.maxTextureSize), 'refused');
    return;
  }
  if (work.afterPlan.some((entry) => entry.width > runtime.caps.maxTextureSize || entry.height > runtime.caps.maxTextureSize)) {
    showToast(geometryEditLayerLimitMessage(runtime.caps.maxTextureSize), 'refused');
    return;
  }
  const plannedSelectionBytes = planned.selectionPlan?.outputBytes ?? selectionRetainedBytes(beforeDocument.selection);
  const durableAdmission = admitPredictedDocumentByteGrowth({
    beforeDocument,
    predictedAfterRetainedBytes: planned.predictedRetainedBytes,
    historyBytes: initial.history.estimatedMemoryBytes,
    additionalCommandHistoryBytes: accounting.retainedCpuBytes + selectionRetainedBytes(beforeDocument.selection) + plannedSelectionBytes,
  });
  const transientAdmission = admitPredictedDocumentByteGrowth({
    beforeDocument,
    // Canvas performs a complete post-swap recapture for its publication
    // witness. The adapter accounts only its largest staged-component
    // readback, so reserve a complete retained bundle as well.
    predictedAfterRetainedBytes: estimateDocumentRetainedBytes(beforeDocument) + accounting.incrementalPeakBytes
      + accounting.retainedCpuBytes + plannedSelectionBytes,
    historyBytes: initial.history.estimatedMemoryBytes,
    additionalCommandHistoryBytes: 0,
  });
  const admission = !durableAdmission.admitted ? durableAdmission : transientAdmission;
  if (!admission.admitted) {
    showMemoryLimit(showToast, admission.refusal);
    return;
  }
  try {
    await Promise.all([runtime.prepareAgentDocumentGeometryResources(), prepareSavedSelectionMove(planned, initial.savedSelections[beforeDocument.id])]);
  } catch {
    showToast(geometryEditRendererUnavailableMessage, 'error');
    return;
  }
  flushPendingRasterCommit(); // A stroke just let go: the check below must see it, not the lock that follows.
  const prepared = withGeometryCompanion(useEditorStore.getState(), companion);
  if (prepared.document !== beforeDocument || prepared.history !== initial.history || prepared.resourceBridge !== bridge
    || compositorRef.current !== runtime || runtime.isContextLost() || sourceDocumentEditIsActive()) {
    showToast(geometryEditDocumentChangedMessage, 'refused');
    return;
  }
  let token: DocumentIsolationToken;
  try { token = prepared.acquireDocumentIsolation(beforeDocument.id, { mode: 'strict' }); }
  catch { showToast(geometryEditBusyMessage, 'refused'); return; }
  let beforeBundle: AgentDocumentGeometryResourceBundle | null = null;
  let afterBundle: AgentDocumentGeometryResourceBundle | null = null;
  let released = false;
  let resourcesMutated = false;
  let textMutated = false;
  let rescaledText: ReturnType<typeof scaleDocumentGeometryText>['rescaled'] = [];
  let publicationStarted = false;
  let renderScaledText: (phase: 'before' | 'after') => void = () => undefined;
  const current = () => {
    const state = useEditorStore.getState();
    return state.document === beforeDocument && state.history === initial.history && state.resourceBridge === bridge
      && compositorRef.current === runtime && !runtime.isContextLost();
  };
  const captureEquals = (targetRuntime: Compositor, plan: typeof work.beforePlan, expected: AgentDocumentGeometryResourceBundle): boolean => {
    let captured: AgentDocumentGeometryResourceBundle | null = null;
    try {
      captured = targetRuntime.captureAgentDocumentGeometryResources(plan, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
      return bundleModule.agentDocumentGeometryResourceBundlesEqual(plan, expected, captured, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
    } finally { if (captured) bundleModule.disposeAgentDocumentGeometryResourceBundle(captured); }
  };
  const release = (postcondition: () => boolean) => {
    prepared.releaseDocumentIsolation(token, postcondition);
    released = true;
  };
  const quarantine = () => {
    try { useEditorStore.getState().quarantineDocumentIsolation(token, 'restore-integrity-failed'); } catch { /* terminal state is already retained */ }
  };
  const rollback = (): boolean => {
    try {
      if (textMutated) renderScaledText('before');
      if (!resourcesMutated) return current();
      if (!beforeBundle) return false;
      runtime.restoreAgentDocumentGeometryResourcesChecked(work.beforePlan, beforeBundle, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
      return captureEquals(runtime, work.beforePlan, beforeBundle) && current();
    } catch { return false; }
  };
  try {
    if (!current()) throw new Error('Geometry transaction lost currentness.');
    const rawAfter = documentGeometryModule.materializeDocumentGeometryPlan(planned, beforeDocument);
    const transformedAfter = rawAfter && afterTransform ? afterTransform(rawAfter) : rawAfter;
    if (!transformedAfter) throw new Error('Geometry plan is stale.');
    const redraw = textRedrawAbilities(bridge);
    const scaled = scaleDocumentGeometryText(beforeDocument, transformedAfter, planned, runtime.caps?.maxTextureSize ?? Infinity, redraw.rendered, redraw);
    const afterDocument = scaled.document;
    rescaledText = scaled.rescaled;
    renderScaledText = prepareScaledGeometryTextLayers(() => useEditorStore.getState().resourceBridge, rescaledText);
    if (work.beforePlan.length === 0) {
      if (rescaledText.length > 0) {
        textMutated = true;
        renderScaledText('after');
      }
      // Resource-free geometry still needs the completed-resource command
      // replay route: its History-owned replay deliberately does not reuse
      // this released strict isolation token.
      const witness = publishPointMove(planned, () => prepared.commitCompletedDocumentResourceCommand(
        historyLabel ?? geometryEditHistoryLabel(operation),
        beforeDocument,
        afterDocument,
        () => renderScaledText('after'),
        () => renderScaledText('before'),
        undefined,
        0,
        { isolationToken: token, fitViewportOnAspectChange, fitViewportOnSizeChange },
      ));
      const published = useEditorStore.getState().document;
      publicationStarted = witness !== null || published !== beforeDocument || useEditorStore.getState().history !== initial.history;
      if (!witness || !published || published.revision !== beforeDocument.revision + 1) throw new Error('Geometry publication could not be verified.');
      release(() => useEditorStore.getState().document === published);
      if (historyLabel === undefined) showDocumentEditSuccess(showToast, geometryEditSuccessMessage(operation), witness);
      return witness;
    }
    beforeBundle = runtime.captureAgentDocumentGeometryResources(work.beforePlan, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
    afterBundle = resourceModule.transformDocumentGeometryResourceBundle(work, beforeBundle, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
    resourcesMutated = true;
    runtime.restoreAgentDocumentGeometryResourcesChecked(work.afterPlan, afterBundle, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
    if (rescaledText.length > 0) {
      textMutated = true;
      renderScaledText('after');
    }
    if (!captureEquals(runtime, work.afterPlan, afterBundle) || !current()) throw new Error('Geometry restore could not be verified.');
    const retainedBefore = beforeBundle;
    const retainedAfter = afterBundle;
    let retired = false;
    const retire = () => {
      if (retired) return;
      retired = true;
      bundleModule.disposeAgentDocumentGeometryResourceBundle(retainedBefore);
      bundleModule.disposeAgentDocumentGeometryResourceBundle(retainedAfter);
    };
    // History has already matched the document to this step; a Redo republishes it as a new object, so only the pixels are compared here.
    const restore = (predecessorPlan: typeof work.beforePlan, predecessorBundle: AgentDocumentGeometryResourceBundle,
      targetPlan: typeof work.beforePlan, targetBundle: AgentDocumentGeometryResourceBundle) => {
      const replayRuntime = compositorRef.current;
      const replayBridge = useEditorStore.getState().resourceBridge;
      if (!replayRuntime || !replayBridge || replayRuntime.isContextLost()
        || !captureEquals(replayRuntime, predecessorPlan, predecessorBundle)) {
        throw new Error('Geometry history predecessor is unavailable.');
      }
      replayRuntime.restoreAgentDocumentGeometryResourcesChecked(targetPlan, targetBundle, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
      if (compositorRef.current !== replayRuntime || useEditorStore.getState().resourceBridge !== replayBridge || replayRuntime.isContextLost()
        || !captureEquals(replayRuntime, targetPlan, targetBundle)) {
        throw new Error('Geometry history restore could not be verified.');
      }
      replayVerification = Object.freeze({ runtime: replayRuntime, bridge: replayBridge, plan: targetPlan, bundle: targetBundle });
    };
    let replayVerification: Readonly<{ runtime: Compositor; bridge: LayerResourceBridge; plan: typeof work.beforePlan; bundle: AgentDocumentGeometryResourceBundle }> | null = null;
    const compensate = (plan: typeof work.beforePlan, bundle: AgentDocumentGeometryResourceBundle) => {
      const recoveryRuntime = compositorRef.current;
      const recoveryBridge = useEditorStore.getState().resourceBridge;
      if (!recoveryRuntime || !recoveryBridge || recoveryRuntime.isContextLost()) throw new Error('Geometry history compensation runtime is unavailable.');
      recoveryRuntime.restoreAgentDocumentGeometryResourcesChecked(plan, bundle, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
      if (compositorRef.current !== recoveryRuntime || useEditorStore.getState().resourceBridge !== recoveryBridge
        || !captureEquals(recoveryRuntime, plan, bundle)) throw new Error('Geometry history compensation could not be verified.');
    };
    const verifyReplay = () => {
      const witness = replayVerification;
      if (!witness || compositorRef.current !== witness.runtime || useEditorStore.getState().resourceBridge !== witness.bridge
        || witness.runtime.isContextLost() || !captureEquals(witness.runtime, witness.plan, witness.bundle)) {
        throw new Error('Published geometry history resources could not be verified.');
      }
    };
    const witness = publishPointMove(planned, () => prepared.commitCompletedDocumentResourceCommand(
      historyLabel ?? geometryEditHistoryLabel(operation),
      beforeDocument,
      afterDocument,
      () => { restore(work.beforePlan, retainedBefore, work.afterPlan, retainedAfter); renderScaledText('after'); },
      () => { restore(work.afterPlan, retainedAfter, work.beforePlan, retainedBefore); renderScaledText('before'); },
      undefined,
      accounting.retainedCpuBytes,
      {
        isolationToken: token,
        fitViewportOnAspectChange,
        fitViewportOnSizeChange,
        disposeRetainedSnapshots: retire,
        resourceReplayRecovery: {
          compensateRedo: () => { compensate(work.beforePlan, retainedBefore); renderScaledText('before'); },
          compensateUndo: () => { compensate(work.afterPlan, retainedAfter); renderScaledText('after'); },
          verifyPublishedRedo: verifyReplay,
          verifyPublishedUndo: verifyReplay,
        },
      },
    ));
    const committedAfter = useEditorStore.getState().document;
    publicationStarted = witness !== null || committedAfter !== beforeDocument || useEditorStore.getState().history !== initial.history;
    if (!witness || !committedAfter || committedAfter.revision !== beforeDocument.revision + 1) throw new Error('Geometry publication could not be verified.');
    const liveRuntime = compositorRef.current;
    const liveBridge = useEditorStore.getState().resourceBridge;
    if (!liveRuntime || !liveBridge || liveRuntime.isContextLost()) throw new Error('Published geometry renderer is unavailable.');
    if (liveRuntime !== runtime) liveRuntime.restoreAgentDocumentGeometryResourcesChecked(work.afterPlan, retainedAfter, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
    release(() => useEditorStore.getState().document === committedAfter && compositorRef.current === liveRuntime
      && useEditorStore.getState().resourceBridge === liveBridge && !liveRuntime.isContextLost()
      && captureEquals(liveRuntime, work.afterPlan, retainedAfter));
    if (historyLabel === undefined) showDocumentEditSuccess(showToast, geometryEditSuccessMessage(operation), witness);
    return witness;
  } catch {
    const state = useEditorStore.getState();
    if (publicationStarted || state.document !== beforeDocument || state.history !== initial.history) {
      quarantine();
      showToast(geometryEditRecoveryRequiredMessage(operation), 'error', undefined, undefined, {
        subject: { kind: 'document', documentId: beforeDocument.id }, ending: { kind: 'dismissed' },
      });
      return;
    }
    const restored = rollback();
    if (beforeBundle) bundleModule.disposeAgentDocumentGeometryResourceBundle(beforeBundle);
    if (afterBundle) bundleModule.disposeAgentDocumentGeometryResourceBundle(afterBundle);
    if (!restored) {
      quarantine();
      showToast(geometryEditRecoveryRequiredMessage(operation), 'error', undefined, undefined, {
        subject: { kind: 'document', documentId: beforeDocument.id }, ending: { kind: 'dismissed' },
      });
      return;
    }
    try { if (!released) release(current); } catch { quarantine(); }
    showToast(pixelFailureReason(geometryEditFailedMessage(operation)), 'error');
    return;
  }
}
