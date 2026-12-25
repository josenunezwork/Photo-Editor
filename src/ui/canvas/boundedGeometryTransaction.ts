import type { Compositor } from '@/engine/Compositor';
import {
  BoundedDocumentGeometry,
  GeometryTextureAllocationError,
  boundedGeometryPeakBytes,
  disposeGeometryCheckpoint,
  estimateBoundedGeometrySteps,
  geometryCheckpointControllers,
  type GeometryCheckpoint,
} from '@/engine/boundedDocumentGeometry';
import {
  inverseDocumentGeometryResourceWork,
  planDocumentGeometryResources,
  sliceDocumentGeometryResourceWork,
} from '@/engine/documentGeometryResources';
import { publishPointMove } from '@/lib/document/canvasPointMoves';
import { materializeDocumentGeometryPlan, type DocumentGeometryPlan } from '@/lib/document/documentGeometry';
import type { Document } from '@/model/Document';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { byteSizeAndLimit } from '@/lib/shell/byteFormat';
import { isQuotaExceededError } from '@/lib/platform/errorLog';
import { OPEN_PROJECTS_FOR_STORAGE, STORAGE_FULL_OPERATION, storageFullMessage } from '@/lib/platform/storageFullCopy';
import { openProjectsForStorage } from '@/lib/shell/projectHub';
import { resolveDeviceHistoryMemoryBudgetBytes } from '@/state/history';
import { useEditorStore, type DocumentCommitWitness } from '@/state/editorStore';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import type { ShowNotification } from '@/lib/platform/notifications';
import { showDocumentEditSuccess } from './documentEditNotifications';
import { type GeometryCompanion } from './geometryCompanion';
import { withGeometryCompanion } from './geometryCompanionCommit';
import {
  geometryEditFailedMessage,
  geometryEditRecoveryRequiredMessage,
  geometryEditSuccessMessage,
  geometryEditCancelledMessage,
  geometryEditHistoryLabel,
  geometryEditProgressMessage,
  geometryEditMemoryMessage,
  geometryEditAllocationMessage,
  geometryEditRestoringMessage,
} from './geometryEditResultCopy';

/** Only Image Size and Canvas Size can take the advice to choose a smaller size; a turn or a crop needs the room itself. */
function allocationReason({ kind }: DocumentGeometryPlan['operation'], { width, height }: GeometryTextureAllocationError): string {
  const reason = geometryEditAllocationMessage(width, height);
  return kind === 'scale-image' || kind === 'resize-canvas' ? reason : pixelFailureReason(reason);
}

export const GEOMETRY_PROGRESS_DELAY_MS = 400;

export interface BoundedGeometryHost {
  readonly runtime: Compositor;
  readonly precision: 'float16' | 'uint8';
  readonly currentRuntime: () => Compositor | null;
  readonly plan: DocumentGeometryPlan;
  readonly afterTransform?: (after: Document) => Document;
  readonly companion?: GeometryCompanion;
  readonly fitViewportOnAspectChange?: boolean;
  /**
   * The History step's name when the caller names it (an Ask Keep); otherwise the operation's own. A named step's
   * caller says the outcome itself (Ask's Kept pill and line), so no success toast is shown for it.
   */
  readonly historyLabel?: string;
  readonly isEditing: () => boolean;
  readonly pauseRendering: (paused: boolean) => void;
  readonly busy: (label: string | null, cancel: (() => void) | null) => void;
  readonly toast: ShowNotification;
}

/** History owns a quarter of device RAM; geometry may use the other two quarters while Undo lives on disk. */
export function geometryDeviceBudgetBytes(): number { return resolveDeviceHistoryMemoryBudgetBytes() * 3; }

function resolveReplayAdapter(
  host: BoundedGeometryHost,
  initialRuntime: Compositor,
  initialAdapter: BoundedDocumentGeometry,
): { runtime: Compositor; adapter: BoundedDocumentGeometry } {
  const runtime = host.currentRuntime();
  if (!runtime || runtime.isContextLost()) throw new Error('Geometry history renderer is unavailable.');
  if (runtime === initialRuntime) return { runtime, adapter: initialAdapter };
  if (typeof runtime.createBoundedDocumentGeometry !== 'function') throw new Error('Geometry history renderer changed.');
  return {
    runtime,
    adapter: runtime.createBoundedDocumentGeometry((gl, formats, resources) => new BoundedDocumentGeometry(gl, formats, resources)),
  };
}

export async function executeBoundedGeometry(host: BoundedGeometryHost): Promise<DocumentCommitWitness | undefined> {
  const initial = withGeometryCompanion(useEditorStore.getState(), host.companion);
  const before = initial.document;
  const bridge = initial.resourceBridge;
  if (!before || !bridge) return;
  const work = planDocumentGeometryResources(host.plan);
  const peak = boundedGeometryPeakBytes(work, host.precision);
  const affectedBefore = work.beforePlan.reduce((sum, entry) => sum + entry.width * entry.height * (Number(entry.source) * 8 + Number(entry.mask) * 4), 0);
  const unaffected = Math.max(0, estimateDocumentRetainedBytes(before) - affectedBefore);
  const predicted = peak + unaffected + initial.history.estimatedMemoryBytes
    + (host.plan.selectionPlan?.outputBytes ?? 0) + host.plan.outputSize.w * host.plan.outputSize.h * 16;
  const budget = geometryDeviceBudgetBytes();
  if (!Number.isSafeInteger(predicted) || predicted > budget) {
    host.toast(geometryEditMemoryMessage(...byteSizeAndLimit(predicted, budget)), 'error'); return;
  }
  const adapter = await host.runtime.prepareBoundedDocumentGeometry();
  if (useEditorStore.getState().document !== before || useEditorStore.getState().history !== initial.history || host.isEditing()
    || host.currentRuntime() !== host.runtime) return;
  try { adapter.validateTargets([...work.afterPlan, { layerId: 'geometry-composite-probe', source: true, mask: false, width: host.plan.outputSize.w, height: host.plan.outputSize.h }]); }
  catch (error) {
    host.toast(error instanceof GeometryTextureAllocationError ? allocationReason(host.plan.operation, error)
      : pixelFailureReason(geometryEditFailedMessage(host.plan.operation)), 'error');
    return;
  }
  const rawAfter = materializeDocumentGeometryPlan(host.plan, before);
  const after = rawAfter && host.afterTransform ? host.afterTransform(rawAfter) : rawAfter;
  if (!after) return;

  const inverseWork = inverseDocumentGeometryResourceWork(work);
  const needsCheckpoint = inverseWork === null && work.beforePlan.length > 0;
  const token = initial.acquireDocumentIsolation(before.id, { mode: 'strict' });
  const controller = new AbortController();
  const start = performance.now();
  let lastYield = start;
  let steps = 0;
  const total = estimateBoundedGeometrySteps(work, needsCheckpoint);
  let beforeCheckpoint: GeometryCheckpoint | null = null;
  let mutated = false;
  let completedLayers = 0;
  let published = false;
  let released = false;
  let progressActive = true;

  const current = () => useEditorStore.getState().document === before && useEditorStore.getState().history === initial.history
    && useEditorStore.getState().resourceBridge === bridge && host.currentRuntime() === host.runtime && !host.runtime.isContextLost();
  const publishProgress = () => {
    if (!progressActive) return;
    const label = geometryEditProgressMessage(host.plan.operation, Math.min(99, Math.round(steps / Math.max(1, total) * 100)));
    host.busy(label, () => controller.abort());
  };
  const stopProgress = () => {
    progressActive = false;
    clearTimeout(progressTimer);
  };
  const progressTimer = setTimeout(() => {
    if (progressActive && !controller.signal.aborted && current()) publishProgress();
  }, GEOMETRY_PROGRESS_DELAY_MS);

  const step = async () => {
    controller.signal.throwIfAborted();
    if (!current()) throw new Error('Geometry source changed.');
    steps += 1;
    const now = performance.now();
    if (now - start >= GEOMETRY_PROGRESS_DELAY_MS && now - lastYield >= 32) {
      publishProgress();
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      lastYield = performance.now();
      controller.signal.throwIfAborted();
      if (!current()) throw new Error('Geometry source changed.');
    }
  };

  host.pauseRendering(true);
  try {
    if (!needsCheckpoint) {
      await adapter.transform(work, step, count => {
        mutated = true;
        completedLayers = count;
      });
      if (!adapter.matchesPlan(work.afterPlan) || !current()) throw new Error('Geometry result could not be verified.');
      controller.signal.throwIfAborted();
      stopProgress();

      const verifyInitial = adapter.witness(work.afterPlan);
      let verifyReplay = verifyInitial;
      let replayRuntime = host.runtime;
      let replayCompletedLayers = 0;

      const replayInvertible = (forward: boolean) => {
        const resolved = resolveReplayAdapter(host, host.runtime, adapter);
        replayRuntime = resolved.runtime;
        const stepWork = forward ? work : (inverseWork ?? work);
        if (!resolved.adapter.matchesPlan(stepWork.beforePlan)) throw new Error('Geometry history predecessor changed.');
        replayCompletedLayers = 0;
        resolved.adapter.transformSync(stepWork, count => { replayCompletedLayers = count; });
        resolved.runtime.finishBoundedDocumentGeometry(stepWork.afterPlan);
        if (!resolved.adapter.matchesPlan(stepWork.afterPlan)) throw new Error('Geometry history restore is inexact.');
        verifyReplay = resolved.adapter.witness(stepWork.afterPlan);
      };

      const compensateInvertible = (forward: boolean) => {
        const resolved = resolveReplayAdapter(host, host.runtime, adapter);
        if (resolved.runtime !== replayRuntime) throw new Error('Geometry recovery renderer changed.');
        const revertWork = forward ? (inverseWork ?? work) : work;
        if (replayCompletedLayers > 0) {
          const partial = sliceDocumentGeometryResourceWork(revertWork, 0, replayCompletedLayers);
          resolved.adapter.transformSync(partial);
          resolved.runtime.finishBoundedDocumentGeometry(partial.afterPlan);
        }
        if (!resolved.adapter.matchesPlan(revertWork.afterPlan)) throw new Error('Geometry recovery is inexact.');
      };

      const verifyInvertible = () => {
        if (host.currentRuntime() !== replayRuntime || !verifyReplay()) throw new Error('Published geometry resources changed.');
      };

      const witness = publishPointMove(host.plan, () => initial.commitCompletedDocumentResourceCommand(
        host.historyLabel ?? geometryEditHistoryLabel(host.plan.operation),
        before,
        after,
        () => replayInvertible(true),
        () => replayInvertible(false),
        undefined,
        0,
        {
          isolationToken: token,
          fitViewportOnAspectChange: host.fitViewportOnAspectChange,
          fitViewportOnSizeChange: host.plan.operation.kind === 'scale-image' || host.plan.operation.kind === 'crop',
          resourceReplayRecovery: {
            compensateRedo: () => compensateInvertible(true),
            compensateUndo: () => compensateInvertible(false),
            verifyPublishedRedo: verifyInvertible,
            verifyPublishedUndo: verifyInvertible,
          },
        },
      ));
      const committed = useEditorStore.getState().document;
      published = !!witness || committed !== before || useEditorStore.getState().history !== initial.history;
      if (!witness || !committed || committed.revision !== before.revision + 1) throw new Error('Geometry publication failed.');
      host.runtime.finishBoundedDocumentGeometry(work.afterPlan);
      initial.releaseDocumentIsolation(token, () => useEditorStore.getState().document === committed && host.currentRuntime() === host.runtime && verifyInitial());
      released = true;
      if (host.historyLabel === undefined) showDocumentEditSuccess(host.toast, geometryEditSuccessMessage(host.plan.operation), witness);
      return witness;
    }

    beforeCheckpoint = await adapter.capture(work.beforePlan, step);
    mutated = true;
    await adapter.transform(work, step, count => { completedLayers = count; });
    if (!adapter.matchesPlan(work.afterPlan) || !current()) throw new Error('Geometry result could not be verified.');
    controller.signal.throwIfAborted();
    stopProgress();

    const retainedBefore = beforeCheckpoint;
    const baseSpill = geometryCheckpointControllers([retainedBefore]);
    let replayRuntime = host.runtime;
    let replayAdapter = adapter;
    const spill = {
      ...baseSpill,
      hydrate: async () => {
        if (!await baseSpill.hydrate()) return false;
        const runtime = host.currentRuntime();
        if (!runtime || runtime.isContextLost()) {
          await baseSpill.beginSpill();
          return false;
        }
        try {
          replayAdapter = await runtime.prepareBoundedDocumentGeometry();
          replayRuntime = runtime;
          return true;
        } catch {
          await baseSpill.beginSpill();
          return false;
        }
      },
    };

    const verifyInitial = adapter.witness(work.afterPlan);
    let verifyReplay = verifyInitial;
    let undoCompletedLayers = 0;

    const redoLossy = () => {
      if (host.currentRuntime() !== replayRuntime || replayRuntime.isContextLost() || !replayAdapter.matchesPlan(work.beforePlan)) {
        throw new Error('Geometry history predecessor changed.');
      }
      replayAdapter.transformSync(work);
      replayRuntime.finishBoundedDocumentGeometry(work.afterPlan);
      if (!replayAdapter.matchesPlan(work.afterPlan)) throw new Error('Geometry history restore is inexact.');
      verifyReplay = replayAdapter.witness(work.afterPlan);
    };

    const undoLossy = () => {
      if (host.currentRuntime() !== replayRuntime || replayRuntime.isContextLost() || !replayAdapter.matchesPlan(work.afterPlan)) {
        throw new Error('Geometry history predecessor changed.');
      }
      undoCompletedLayers = 0;
      replayAdapter.restore(retainedBefore, count => { undoCompletedLayers = count; });
      replayRuntime.finishBoundedDocumentGeometry(work.beforePlan);
      if (!replayAdapter.matchesPlan(work.beforePlan)) throw new Error('Geometry history restore is inexact.');
      verifyReplay = replayAdapter.witness(work.beforePlan);
    };

    const compensateRedoLossy = () => {
      if (host.currentRuntime() !== replayRuntime || replayRuntime.isContextLost()) throw new Error('Geometry recovery renderer changed.');
      replayAdapter.restore(retainedBefore);
      replayRuntime.finishBoundedDocumentGeometry(work.beforePlan);
      if (!replayAdapter.matchesPlan(work.beforePlan)) throw new Error('Geometry recovery is inexact.');
    };

    const compensateUndoLossy = () => {
      if (host.currentRuntime() !== replayRuntime || replayRuntime.isContextLost()) throw new Error('Geometry recovery renderer changed.');
      if (undoCompletedLayers > 0) {
        const partial = sliceDocumentGeometryResourceWork(work, 0, undoCompletedLayers);
        replayAdapter.transformSync(partial);
        replayRuntime.finishBoundedDocumentGeometry(partial.afterPlan);
      }
      if (!replayAdapter.matchesPlan(work.afterPlan)) throw new Error('Geometry recovery is inexact.');
    };

    const verifyLossy = () => {
      if (host.currentRuntime() !== replayRuntime || !verifyReplay()) throw new Error('Published geometry resources changed.');
      // Synchronous replay and its compensation finish before this microtask releases hydrated tiles.
      queueMicrotask(() => { void spill.beginSpill(); });
    };

    const witness = publishPointMove(host.plan, () => initial.commitCompletedDocumentResourceCommand(
      host.historyLabel ?? geometryEditHistoryLabel(host.plan.operation),
      before,
      after,
      redoLossy,
      undoLossy,
      undefined,
      0,
      {
        isolationToken: token,
        fitViewportOnAspectChange: host.fitViewportOnAspectChange,
        fitViewportOnSizeChange: host.plan.operation.kind === 'scale-image' || host.plan.operation.kind === 'crop',
        spillController: spill,
        disposeRetainedSnapshots: () => { void disposeGeometryCheckpoint(retainedBefore); },
        resourceReplayRecovery: {
          compensateRedo: compensateRedoLossy,
          compensateUndo: compensateUndoLossy,
          verifyPublishedRedo: verifyLossy,
          verifyPublishedUndo: verifyLossy,
        },
      },
    ));
    const committed = useEditorStore.getState().document;
    published = !!witness || committed !== before || useEditorStore.getState().history !== initial.history;
    if (!witness || !committed || committed.revision !== before.revision + 1) throw new Error('Geometry publication failed.');
    host.runtime.finishBoundedDocumentGeometry(work.afterPlan);
    initial.releaseDocumentIsolation(token, () => useEditorStore.getState().document === committed && host.currentRuntime() === host.runtime && verifyInitial());
    released = true;
    if (host.historyLabel === undefined) showDocumentEditSuccess(host.toast, geometryEditSuccessMessage(host.plan.operation), witness);
    return witness;
  } catch (error) {
    stopProgress();
    if (published || useEditorStore.getState().document !== before || useEditorStore.getState().history !== initial.history) {
      initial.quarantineDocumentIsolation(token, 'restore-integrity-failed');
      host.toast(geometryEditRecoveryRequiredMessage(host.plan.operation), 'error');
      return;
    }
    try {
      if (needsCheckpoint) {
        if (mutated && beforeCheckpoint) {
          host.busy(geometryEditRestoringMessage, null);
          await adapter.restoreAsync(beforeCheckpoint);
          if (!adapter.matchesPlan(work.beforePlan)) throw new Error('Geometry rollback is inexact.');
          host.runtime.finishBoundedDocumentGeometry(work.beforePlan);
        }
      } else if (inverseWork && completedLayers > 0) {
        host.busy(geometryEditRestoringMessage, null);
        const partial = sliceDocumentGeometryResourceWork(inverseWork, 0, completedLayers);
        adapter.transformSync(partial);
        if (!adapter.matchesPlan(work.beforePlan)) throw new Error('Geometry rollback is inexact.');
        host.runtime.finishBoundedDocumentGeometry(partial.afterPlan);
      } else if (mutated && !adapter.matchesPlan(work.beforePlan)) {
        throw new Error('Geometry rollback is inexact.');
      }
      initial.releaseDocumentIsolation(token, current);
      released = true;
      if (beforeCheckpoint) await disposeGeometryCheckpoint(beforeCheckpoint);
      if (!controller.signal.aborted && isQuotaExceededError(error)) {
        const checkpointBytes = work.beforePlan.reduce((bytes, entry) => bytes + entry.width * entry.height *
          (Number(entry.source) * (host.precision === 'float16' ? 8 : 4) + Number(entry.mask) * 4), 0);
        host.toast(storageFullMessage(STORAGE_FULL_OPERATION.geometryUndo, checkpointBytes), 'error', {
          label: OPEN_PROJECTS_FOR_STORAGE, run: openProjectsForStorage,
        });
      } else {
        host.toast(controller.signal.aborted ? geometryEditCancelledMessage(host.plan.operation) : pixelFailureReason(geometryEditFailedMessage(host.plan.operation)), controller.signal.aborted ? 'info' : 'error');
      }
    } catch {
      initial.quarantineDocumentIsolation(token, 'restore-integrity-failed');
      host.toast(geometryEditRecoveryRequiredMessage(host.plan.operation), 'error');
    }
  } finally {
    stopProgress();
    host.busy(null, null);
    host.pauseRendering(false);
    if (!released && !published) {
      if (beforeCheckpoint) await disposeGeometryCheckpoint(beforeCheckpoint);
    }
  }
}
