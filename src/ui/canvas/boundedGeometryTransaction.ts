import type { Compositor } from '@/engine/Compositor';
import { GeometryTextureAllocationError, boundedGeometryPeakBytes, disposeGeometryCheckpoint, geometryCheckpointControllers, type GeometryCheckpoint } from '@/engine/boundedDocumentGeometry';
import { planDocumentGeometryResources } from '@/engine/documentGeometryResources';
import { materializeDocumentGeometryPlan, type DocumentGeometryPlan } from '@/lib/document/documentGeometry';
import type { Document } from '@/model/Document';
import { estimateDocumentRetainedBytes, formatBytes } from '@/lib/document/documentTabs';
import { resolveDeviceHistoryMemoryBudgetBytes } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import {
  geometryEditCancelledMessage, geometryEditFailedMessage, geometryEditHistoryLabel, geometryEditProgressMessage,
  geometryEditRecoveryRequiredMessage, geometryEditSuccessMessage, geometryEditMemoryMessage, geometryEditAllocationMessage, geometryEditRestoringMessage,
} from './geometryEditCopy';

export interface BoundedGeometryHost {
  readonly runtime: Compositor;
  readonly precision: 'float16' | 'uint8';
  readonly currentRuntime: () => Compositor | null;
  readonly plan: DocumentGeometryPlan;
  readonly afterTransform?: (after: Document) => Document;
  readonly isEditing: () => boolean;
  readonly pauseRendering: (paused: boolean) => void;
  readonly busy: (label: string | null, cancel: (() => void) | null) => void;
  readonly toast: (message: string, kind: 'success' | 'error' | 'info') => void;
}

/** History owns a quarter of device RAM; geometry may use the other two quarters while Undo lives on disk. */
export function geometryDeviceBudgetBytes(): number { return resolveDeviceHistoryMemoryBudgetBytes() * 3; }

export async function executeBoundedGeometry(host: BoundedGeometryHost): Promise<void> {
  const initial = useEditorStore.getState();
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
    host.toast(geometryEditMemoryMessage(formatBytes(predicted), formatBytes(budget)), 'error'); return;
  }
  const adapter = await host.runtime.prepareBoundedDocumentGeometry();
  if (useEditorStore.getState().document !== before || useEditorStore.getState().history !== initial.history || host.isEditing()
    || host.currentRuntime() !== host.runtime) return;
  try { adapter.validateTargets([...work.afterPlan, { layerId: 'geometry-composite-probe', source: true, mask: false, width: host.plan.outputSize.w, height: host.plan.outputSize.h }]); }
  catch (error) {
    host.toast(error instanceof GeometryTextureAllocationError ? geometryEditAllocationMessage(error.width, error.height)
      : geometryEditFailedMessage(host.plan.operation), 'error');
    return;
  }
  const rawAfter = materializeDocumentGeometryPlan(host.plan, before);
  const after = rawAfter && host.afterTransform ? host.afterTransform(rawAfter) : rawAfter;
  if (!after) return;
  const token = initial.acquireDocumentIsolation(before.id, { mode: 'strict' });
  const controller = new AbortController();
  const start = performance.now();
  let lastYield = start;
  let steps = 0;
  const total = [...work.beforePlan, ...work.afterPlan, ...work.afterPlan].reduce((sum, entry) => sum
    + Math.ceil(entry.width / 256) * Math.ceil(entry.height / 256) * (Number(entry.source) + Number(entry.mask)), 0);
  let beforeCheckpoint: GeometryCheckpoint | null = null;
  let afterCheckpoint: GeometryCheckpoint | null = null;
  let mutated = false;
  let published = false;
  let released = false;
  const current = () => useEditorStore.getState().document === before && useEditorStore.getState().history === initial.history
    && useEditorStore.getState().resourceBridge === bridge && host.currentRuntime() === host.runtime && !host.runtime.isContextLost();
  const step = async () => {
    controller.signal.throwIfAborted();
    if (!current()) throw new Error('Geometry source changed.');
    steps++;
    const now = performance.now();
    if (now - start >= 300 && now - lastYield >= 32) {
      const label = geometryEditProgressMessage(host.plan.operation, Math.min(99, Math.round(steps / Math.max(1, total) * 100)));
      host.busy(label, () => controller.abort());
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      lastYield = performance.now();
      controller.signal.throwIfAborted();
      if (!current()) throw new Error('Geometry source changed.');
    }
  };
  host.pauseRendering(true);
  try {
    beforeCheckpoint = await adapter.capture(work.beforePlan, step);
    mutated = true;
    await adapter.transform(work, step);
    afterCheckpoint = await adapter.capture(work.afterPlan, step);
    if (!await adapter.matchesAsync(afterCheckpoint) || !current()) throw new Error('Geometry result could not be verified.');
    controller.signal.throwIfAborted();
    const retainedBefore = beforeCheckpoint;
    const retainedAfter = afterCheckpoint;
    const baseSpill = geometryCheckpointControllers([retainedBefore, retainedAfter]);
    let replayRuntime = host.runtime;
    let replayAdapter = adapter;
    const spill = { ...baseSpill, hydrate: async () => {
      if (!await baseSpill.hydrate()) return false;
      const runtime = host.currentRuntime();
      if (!runtime || runtime.isContextLost()) return false;
      try {
        replayAdapter = await runtime.prepareBoundedDocumentGeometry();
        replayRuntime = runtime;
        return true;
      } catch { return false; }
    } };
    const verifyInitial = adapter.witness(work.afterPlan);
    let verifyReplay = verifyInitial;
    const restore = (predecessor: GeometryCheckpoint, target: GeometryCheckpoint) => {
      if (host.currentRuntime() !== replayRuntime || !replayAdapter.matches(predecessor)) throw new Error('Geometry history predecessor changed.');
      replayAdapter.restore(target);
      replayRuntime.finishBoundedDocumentGeometry(target.map(layer => layer.entry));
      if (!replayAdapter.matches(target)) throw new Error('Geometry history restore is inexact.');
      verifyReplay = replayAdapter.witness(target.map(layer => layer.entry));
    };
    const compensate = (target: GeometryCheckpoint) => {
      if (host.currentRuntime() !== replayRuntime) throw new Error('Geometry recovery renderer changed.');
      replayAdapter.restore(target);
      replayRuntime.finishBoundedDocumentGeometry(target.map(layer => layer.entry));
      if (!replayAdapter.matches(target)) throw new Error('Geometry recovery is inexact.');
    };
    const verify = () => {
      if (host.currentRuntime() !== replayRuntime || !verifyReplay()) throw new Error('Published geometry resources changed.');
      // Synchronous replay and its compensation finish before this microtask releases hydrated tiles.
      queueMicrotask(() => { void spill.beginSpill(); });
    };
    const witness = initial.commitCompletedDocumentResourceCommand(geometryEditHistoryLabel(host.plan.operation), before, after,
      () => restore(retainedBefore, retainedAfter), () => restore(retainedAfter, retainedBefore), undefined, 0,
      { isolationToken: token, spillController: spill,
        disposeRetainedSnapshots: () => { disposeGeometryCheckpoint(retainedBefore); disposeGeometryCheckpoint(retainedAfter); },
        resourceReplayRecovery: { compensateRedo: () => compensate(retainedBefore), compensateUndo: () => compensate(retainedAfter), verifyPublishedRedo: verify, verifyPublishedUndo: verify } });
    const committed = useEditorStore.getState().document;
    published = !!witness || committed !== before || useEditorStore.getState().history !== initial.history;
    if (!witness || !committed || committed.revision !== before.revision + 1) throw new Error('Geometry publication failed.');
    host.runtime.finishBoundedDocumentGeometry(work.afterPlan);
    initial.releaseDocumentIsolation(token, () => useEditorStore.getState().document === committed && host.currentRuntime() === host.runtime && verifyInitial());
    released = true;
    host.toast(geometryEditSuccessMessage(host.plan.operation), 'success');
  } catch {
    if (published || useEditorStore.getState().document !== before || useEditorStore.getState().history !== initial.history) {
      initial.quarantineDocumentIsolation(token, 'restore-integrity-failed');
      host.toast(geometryEditRecoveryRequiredMessage(host.plan.operation), 'error');
      return;
    }
    try {
      if (mutated && beforeCheckpoint) {
        host.busy(geometryEditRestoringMessage, null);
        await adapter.restoreAsync(beforeCheckpoint);
        if (!await adapter.matchesAsync(beforeCheckpoint)) throw new Error('Geometry rollback is inexact.');
        host.runtime.finishBoundedDocumentGeometry(work.beforePlan);
      }
      initial.releaseDocumentIsolation(token, current);
      released = true;
      if (beforeCheckpoint) disposeGeometryCheckpoint(beforeCheckpoint);
      if (afterCheckpoint) disposeGeometryCheckpoint(afterCheckpoint);
      host.toast(controller.signal.aborted ? geometryEditCancelledMessage(host.plan.operation) : geometryEditFailedMessage(host.plan.operation), controller.signal.aborted ? 'info' : 'error');
    } catch {
      initial.quarantineDocumentIsolation(token, 'restore-integrity-failed');
      host.toast(geometryEditRecoveryRequiredMessage(host.plan.operation), 'error');
    }
  } finally {
    host.busy(null, null);
    host.pauseRendering(false);
    if (!released && !published) {
      if (beforeCheckpoint) disposeGeometryCheckpoint(beforeCheckpoint);
      if (afterCheckpoint) disposeGeometryCheckpoint(afterCheckpoint);
    }
  }
}
