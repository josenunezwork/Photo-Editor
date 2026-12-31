import type { Compositor } from '@/engine/Compositor';
import {
  BoundedDocumentGeometry,
  GeometryTextureAllocationError,
  boundedGeometryPeakBytes,
  disposeGeometryCheckpoint,
  estimateBoundedGeometrySteps,
  geometryCheckpointControllers,
  type GeometryCheckpoint,
  type GeometryCheckpointLayer,
} from '@/engine/boundedDocumentGeometry';
import { BoundedGeometryCheckpoint } from '@/engine/boundedGeometryCheckpoint';
import type { AgentDocumentGeometryResourcePlanEntry } from '@/engine/agentDocumentGeometryResources';
import {
  inverseDocumentGeometryResourceWork,
  planDocumentGeometryResources,
  sliceDocumentGeometryResourceWork,
  type DocumentGeometryResourceWork,
} from '@/engine/documentGeometryResources';
import { rawTileGlY } from '@/engine/gl/rasterTileRects';
import { publishPointMove } from '@/lib/document/canvasPointMoves';
import { prepareSavedSelectionMove } from '@/lib/selection/savedSelectionMoveWorker';
import { materializeDocumentGeometryPlan, type DocumentGeometryPlan } from '@/lib/document/documentGeometry';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { byteSizeAndLimit } from '@/lib/shell/byteFormat';
import { isQuotaExceededError } from '@/lib/platform/errorLog';
import { OPEN_PROJECTS_FOR_STORAGE, STORAGE_FULL_OPERATION, storageFullMessage } from '@/lib/platform/storageFullCopy';
import { openProjectsForStorage } from '@/lib/shell/projectHub';
import { resolveDeviceHistoryMemoryBudgetBytes } from '@/state/history';
import { flushPendingRasterCommit, useEditorStore, type DocumentCommitWitness } from '@/state/editorStore';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import { prepareScaledGeometryTextLayers, textRedrawAbilities } from '@/state/sourceLayerPixels';
import { scaleDocumentGeometryText } from '@/state/textUniformScale';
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
import { geometryEditDocumentChangedMessage } from './geometryEditCopy';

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
  /** Image Size's Detail, from 0 (natural) to 1 (crisp), for a step that makes the photo larger. */
  readonly detail?: number;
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

interface DetailLayer {
  readonly layer: Layer;
  readonly from: AgentDocumentGeometryResourcePlanEntry;
  readonly to: AgentDocumentGeometryResourcePlanEntry;
}

/** The photo layers Detail draws. Masks and every other layer are enlarged in the plain way. */
function detailLayersOf(work: DocumentGeometryResourceWork, { layers }: Document): DetailLayer[] {
  return work.beforePlan.flatMap((from, index) => {
    const to = work.afterPlan[index]!;
    const layer = layers.find(({ id }) => id === from.layerId);
    return layer?.type === 'raster' && from.source && layer.text === undefined && layer.vector === undefined
      && Math.min(from.width, from.height) > 1 && to.width >= from.width && to.height >= from.height && to.width * to.height > from.width * from.height
      ? [{ layer, from, to }] : [];
  });
}

/** The most memory the bands in work take together, whatever the size of the photo. */
const DETAIL_BANDS_BYTES = 256 * 1024 * 1024;

/** What Detail needs besides: one layer's pixels at a time, and the bands in work. */
function detailWorkingBytes(layers: readonly DetailLayer[]): number {
  return Math.max(0, ...layers.map(({ from, to }) => from.width * from.height * 8 + Math.min(DETAIL_BANDS_BYTES, to.width * to.height * 16)));
}

/**
 * Draws one layer with Detail and keeps it on this device's storage, as Undo keeps the one before it: Redo lays it down
 * again, and the larger layer is never whole in memory. `kept` holds it from the start, so a stop can discard it.
 */
async function drawDetail(runtime: Compositor, { layer, to }: DetailLayer, crispness: number, signal: AbortSignal, kept: GeometryCheckpointLayer[], onProgress: (share: number) => void): Promise<void> {
  const photo = await runtime.readLayerHalfPixelsAsync(layer);
  signal.throwIfAborted();
  if (!photo) return;
  const { enlargeWithDetail } = await import('./pixelOps/detailUpscaleClient');
  const rows = new BoundedGeometryCheckpoint();
  kept.push({ entry: to, source: rows, mask: null });
  await enlargeWithDetail({
    width: photo.width, height: photo.height, pixels: photo.data, targetWidth: to.width, targetHeight: to.height, crispness, signal, onProgress,
    onBand: ({ top, height, pixels }) => rows.append({
      role: 'resource-color', storage: 'rgba16f-half', x: 0, y: top, width: to.width, height, glY: rawTileGlY(to.height, top, height), data: pixels,
    }),
  });
}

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
  const detailWanted = host.detail === undefined || host.plan.operation.kind !== 'scale-image' ? [] : detailLayersOf(work, before);
  const peak = boundedGeometryPeakBytes(work, host.precision);
  const affectedBefore = work.beforePlan.reduce((sum, entry) => sum + entry.width * entry.height * (Number(entry.source) * 8 + Number(entry.mask) * 4), 0);
  const unaffected = Math.max(0, estimateDocumentRetainedBytes(before) - affectedBefore);
  const predicted = peak + unaffected + initial.history.estimatedMemoryBytes
    + (host.plan.selectionPlan?.outputBytes ?? 0) + host.plan.outputSize.w * host.plan.outputSize.h * 16;
  const budget = geometryDeviceBudgetBytes();
  if (!Number.isSafeInteger(predicted) || predicted > budget) {
    host.toast(geometryEditMemoryMessage(...byteSizeAndLimit(predicted, budget)), 'error'); return;
  }
  // A size this device can make is made: without Detail when Detail alone is too much for it.
  const detailLayers = host.precision === 'float16' && predicted + detailWorkingBytes(detailWanted) <= budget ? detailWanted : [];
  const [adapter] = await Promise.all([host.runtime.prepareBoundedDocumentGeometry(), prepareSavedSelectionMove(host.plan, initial.savedSelections[before.id])]);
  // A stroke just let go is written now; taking the photo would write it, and the turn would then count as broken.
  flushPendingRasterCommit();
  if (useEditorStore.getState().document !== before || useEditorStore.getState().history !== initial.history || host.isEditing()
    || host.currentRuntime() !== host.runtime) { host.toast(geometryEditDocumentChangedMessage, 'refused'); return; }
  try { adapter.validateTargets([...work.afterPlan, { layerId: 'geometry-composite-probe', source: true, mask: false, width: host.plan.outputSize.w, height: host.plan.outputSize.h }]); }
  catch (error) {
    host.toast(error instanceof GeometryTextureAllocationError ? allocationReason(host.plan.operation, error)
      : pixelFailureReason(geometryEditFailedMessage(host.plan.operation)), 'error');
    return;
  }
  const rawAfter = materializeDocumentGeometryPlan(host.plan, before);
  const transformedAfter = rawAfter && host.afterTransform ? host.afterTransform(rawAfter) : rawAfter;
  if (!transformedAfter) return;
  const redraw = textRedrawAbilities(bridge);
  const { document: after, rescaled: rescaledText } = scaleDocumentGeometryText(
    before, transformedAfter, host.plan, host.runtime.caps?.maxTextureSize ?? Infinity, redraw.rendered, redraw,
  );
  const renderScaledText = prepareScaledGeometryTextLayers(() => useEditorStore.getState().resourceBridge, rescaledText);

  const inverseWork = inverseDocumentGeometryResourceWork(work);
  const needsCheckpoint = inverseWork === null && work.beforePlan.length > 0;
  const token = initial.acquireDocumentIsolation(before.id, { mode: 'strict' });
  const controller = new AbortController();
  const start = performance.now();
  let lastYield = start;
  let steps = 0;
  const plainSteps = estimateBoundedGeometrySteps(work, needsCheckpoint);
  // Detail takes nearly all of the time.
  const detailSteps = detailLayers.length > 0 ? plainSteps * 19 : 0;
  const total = plainSteps + detailSteps;
  let beforeCheckpoint: GeometryCheckpoint | null = null;
  const detailed: GeometryCheckpointLayer[] = [];
  let mutated = false;
  let textMutated = false;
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
      if (rescaledText.length > 0) {
        textMutated = true;
        renderScaledText('after');
      }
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
        renderScaledText(forward ? 'after' : 'before');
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
        renderScaledText(forward ? 'before' : 'after');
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
    const captured = steps;
    for (const [index, layer] of detailLayers.entries()) {
      await drawDetail(host.runtime, layer, host.detail!, controller.signal, detailed, share => {
        steps = captured + detailSteps * (index + share) / detailLayers.length;
        if (performance.now() - start >= GEOMETRY_PROGRESS_DELAY_MS) publishProgress();
      });
      if (!current()) throw new Error('Geometry source changed.');
    }
    mutated = true;
    await adapter.transform(work, step, count => { completedLayers = count; });
    for (const { entry, source } of detailed) {
      await source!.forEachAsync(tile => {
        controller.signal.throwIfAborted();
        if (!current()) throw new Error('Geometry source changed.');
        host.runtime.restoreDrawableTiles(entry.layerId, 'layer', [tile]);
      });
    }
    if (rescaledText.length > 0) {
      textMutated = true;
      renderScaledText('after');
    }
    if (!adapter.matchesPlan(work.afterPlan) || !current()) throw new Error('Geometry result could not be verified.');
    controller.signal.throwIfAborted();
    stopProgress();

    const retainedBefore = beforeCheckpoint;
    const baseSpill = geometryCheckpointControllers([retainedBefore, detailed]);
    const redraw = (redone: DocumentGeometryResourceWork) => {
      replayAdapter.transformSync(redone);
      for (const { entry, source } of detailed) {
        if (redone.afterPlan.some(({ layerId }) => layerId === entry.layerId)) source!.forEach(tile => replayRuntime.restoreDrawableTiles(entry.layerId, 'layer', [tile]));
      }
      replayRuntime.finishBoundedDocumentGeometry(redone.afterPlan);
    };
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
      redraw(work);
      renderScaledText('after');
      if (!replayAdapter.matchesPlan(work.afterPlan)) throw new Error('Geometry history restore is inexact.');
      verifyReplay = replayAdapter.witness(work.afterPlan);
    };

    const undoLossy = () => {
      if (host.currentRuntime() !== replayRuntime || replayRuntime.isContextLost() || !replayAdapter.matchesPlan(work.afterPlan)) {
        throw new Error('Geometry history predecessor changed.');
      }
      undoCompletedLayers = 0;
      replayAdapter.restore(retainedBefore, count => { undoCompletedLayers = count; });
      renderScaledText('before');
      replayRuntime.finishBoundedDocumentGeometry(work.beforePlan);
      if (!replayAdapter.matchesPlan(work.beforePlan)) throw new Error('Geometry history restore is inexact.');
      verifyReplay = replayAdapter.witness(work.beforePlan);
    };

    const compensateRedoLossy = () => {
      if (host.currentRuntime() !== replayRuntime || replayRuntime.isContextLost()) throw new Error('Geometry recovery renderer changed.');
      replayAdapter.restore(retainedBefore);
      renderScaledText('before');
      replayRuntime.finishBoundedDocumentGeometry(work.beforePlan);
      if (!replayAdapter.matchesPlan(work.beforePlan)) throw new Error('Geometry recovery is inexact.');
    };

    const compensateUndoLossy = () => {
      if (host.currentRuntime() !== replayRuntime || replayRuntime.isContextLost()) throw new Error('Geometry recovery renderer changed.');
      if (undoCompletedLayers > 0) redraw(sliceDocumentGeometryResourceWork(work, 0, undoCompletedLayers));
      renderScaledText('after');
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
        disposeRetainedSnapshots: () => { void disposeGeometryCheckpoint([...retainedBefore, ...detailed]); },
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
    if (host.historyLabel === undefined) showDocumentEditSuccess(host.toast, geometryEditSuccessMessage(host.plan.operation, detailLayers.length < detailWanted.length), witness);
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
      if (textMutated) renderScaledText('before');
      initial.releaseDocumentIsolation(token, current);
      released = true;
      await disposeGeometryCheckpoint([...beforeCheckpoint ?? [], ...detailed]);
      if (!controller.signal.aborted && isQuotaExceededError(error)) {
        const checkpointBytes = work.beforePlan.reduce((bytes, entry) => bytes + entry.width * entry.height *
          (Number(entry.source) * (host.precision === 'float16' ? 8 : 4) + Number(entry.mask) * 4), 0)
          + detailLayers.reduce((bytes, { to }) => bytes + to.width * to.height * 8, 0);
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
    if (!released && !published) await disposeGeometryCheckpoint([...beforeCheckpoint ?? [], ...detailed]);
  }
}
