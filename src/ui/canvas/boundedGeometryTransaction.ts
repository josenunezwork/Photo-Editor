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
import { resolveDeviceHistoryMemoryBudgetBytes, type CommandSpillController } from '@/state/history';
import { useEditorStore, type DocumentCommitWitness } from '@/state/editorStore';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import type { ShowNotification } from '@/lib/platform/notifications';
import { showDocumentEditSuccess } from './documentEditNotifications';
import {
  createRegionTileSpillId,
  deleteRegionTileSpillRecord,
  isRegionTileSpillAvailable,
  readRegionTileSpillRecord,
  writeRegionTileSpillRecord,
} from './pixelOps/regionTileSpillStore';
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

let detailStageSequence = 0;

interface SpilledDetailLayer {
  readonly layerId: string;
  readonly width: number;
  readonly height: number;
  readonly byteLength: number;
  pixels: Uint8Array | null;
  spillId: string | null;
  digest: Uint8Array | null;
}

function asDigestView(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  if (bytes.buffer instanceof ArrayBuffer) {
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return copy;
}

async function sha256Bytes(bytes: Uint8Array): Promise<Uint8Array | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  return new Uint8Array(await subtle.digest('SHA-256', asDigestView(bytes)));
}

/** Spills a detailed layer's RGBA8 pixels to on-device History storage so Redo keeps 0 B resident in JS heap. */
async function trySpillDetailLayer(item: SpilledDetailLayer): Promise<void> {
  if (!item.pixels || item.spillId !== null || !isRegionTileSpillAvailable()) return;
  let id: string | null = null;
  try {
    const digest = await sha256Bytes(item.pixels);
    if (!digest) return;
    id = createRegionTileSpillId();
    const written = await writeRegionTileSpillRecord(id, item.pixels);
    if (written === 'opfs' || written === 'idb') {
      item.spillId = id;
      item.digest = digest;
      item.pixels = null;
      return;
    }
    await deleteRegionTileSpillRecord(id);
  } catch {
    if (id) await deleteRegionTileSpillRecord(id);
  }
}

async function hydrateDetailLayer(item: SpilledDetailLayer): Promise<boolean> {
  if (item.pixels !== null) return true;
  if (item.spillId === null || item.digest === null) return false;
  try {
    const payload = await readRegionTileSpillRecord(item.spillId);
    if (!payload || payload.byteLength !== item.byteLength) return false;
    const digest = await sha256Bytes(payload);
    if (!digest || digest.length !== item.digest.length || !digest.every((v, i) => v === item.digest![i])) {
      return false;
    }
    item.pixels = payload;
    return true;
  } catch {
    return false;
  }
}

async function disposeDetailLayers(items: readonly SpilledDetailLayer[]): Promise<void> {
  const ids: string[] = [];
  for (const item of items) {
    item.pixels = null;
    if (item.spillId !== null) {
      ids.push(item.spillId);
      item.spillId = null;
      item.digest = null;
    }
  }
  await Promise.all(ids.map((id) => deleteRegionTileSpillRecord(id)));
}

async function uploadDetailedLayerAsync(
  runtime: Compositor,
  afterLayer: Document['layers'][number] | undefined,
  item: SpilledDetailLayer,
  signal: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<void> {
  signal.throwIfAborted();
  const pixels = item.pixels;
  if (!pixels) throw new Error('Detail layer pixels are unavailable for upload.');
  if (
    afterLayer
    && afterLayer.type === 'raster'
    && typeof runtime.installLayerPixelsCheckedAsync === 'function'
    && typeof runtime.installPreparedWholeLayerPixelsChecked === 'function'
  ) {
    const stageId = `__detail-stage-${afterLayer.id}-${++detailStageSequence}`;
    const stageLayer = {
      ...afterLayer,
      id: stageId,
      mask: undefined,
      size: { w: item.width, h: item.height },
      sourceSize: { w: item.width, h: item.height },
    };
    try {
      const staged = await runtime.installLayerPixelsCheckedAsync(stageLayer, item.width, item.height, pixels, {
        signal,
        onProgress,
      });
      signal.throwIfAborted();
      if (staged && runtime.installPreparedWholeLayerPixelsChecked(item.layerId, stageId, item.width, item.height)) {
        return;
      }
      if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      if (runtime.isContextLost()) throw new Error('Detail layer upload failed.');
      // Async staging needs an extra full-size layer texture; if VRAM refused that copy, fall through
      // to direct checked upload (one fewer layer texture) after disposing the stage texture.
    } finally {
      runtime.disposeLayerResource?.(stageId);
    }
  }
  signal.throwIfAborted();
  if (
    typeof runtime.uploadAndVerifyPixelsToLayerChecked !== 'function'
    || !runtime.uploadAndVerifyPixelsToLayerChecked(item.layerId, item.width, item.height, pixels)
  ) {
    throw new Error('Detail layer upload failed.');
  }
}

function uploadDetailedLayerSync(runtime: Compositor, item: SpilledDetailLayer): void {
  if (!item.pixels) throw new Error('Hydrate detail geometry Redo before replay.');
  if (
    typeof runtime.uploadAndVerifyPixelsToLayerChecked !== 'function'
    || !runtime.uploadAndVerifyPixelsToLayerChecked(item.layerId, item.width, item.height, item.pixels)
  ) {
    throw new Error('Detail geometry history upload failed.');
  }
}

export interface BoundedGeometryHost {
  readonly runtime: Compositor;
  readonly precision: 'float16' | 'uint8';
  readonly currentRuntime: () => Compositor | null;
  readonly plan: DocumentGeometryPlan;
  readonly afterTransform?: (after: Document) => Document;
  readonly companion?: GeometryCompanion;
  /** When set (0..1) on an enlarging `scale-image`, raster photo layers run tiled Detail enlargement in a worker. */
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
  // Collect raster photo layers where neither axis shrinks and at least one grows; masks & other layers follow the plain path.
  const detailTargets = host.detail !== undefined && host.plan.operation.kind === 'scale-image'
    ? work.beforePlan.flatMap((entry, index) => {
        const afterEntry = work.afterPlan[index]!;
        const layer = before.layers.find((candidate) => candidate.id === entry.layerId);
        if (
          !entry.source || !layer || layer.type !== 'raster'
          || layer.text !== undefined || layer.vector !== undefined
          || afterEntry.width < entry.width || afterEntry.height < entry.height
          || (afterEntry.width === entry.width && afterEntry.height === entry.height)
        ) {
          return [];
        }
        return [{ layer, beforeEntry: entry, afterEntry }];
      })
    : [];
  const canSpillDetail = detailTargets.length > 0 && isRegionTileSpillAvailable();
  const detailSourcePeak = detailTargets.reduce(
    (max, item) => Math.max(max, item.beforeEntry.width * item.beforeEntry.height * 8),
    0,
  );
  const detailOutputCpuBytes = canSpillDetail
    ? detailTargets.reduce((max, item) => Math.max(max, item.afterEntry.width * item.afterEntry.height * 4), 0)
    : detailTargets.reduce((sum, item) => sum + item.afterEntry.width * item.afterEntry.height * 4, 0);
  const detailGpuStageBytes = detailTargets.reduce(
    (max, item) => Math.max(max, item.afterEntry.width * item.afterEntry.height * (host.precision === 'float16' ? 12 : 8)),
    0,
  );
  const detailExtraBytes = detailTargets.length > 0
    ? detailSourcePeak + detailOutputCpuBytes + detailGpuStageBytes
    : 0;
  const peak = boundedGeometryPeakBytes(work, host.precision);
  const affectedBefore = work.beforePlan.reduce((sum, entry) => sum + entry.width * entry.height * (Number(entry.source) * 8 + Number(entry.mask) * 4), 0);
  const unaffected = Math.max(0, estimateDocumentRetainedBytes(before) - affectedBefore);
  const predicted = peak + unaffected + initial.history.estimatedMemoryBytes + detailExtraBytes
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
  const hasDetail = detailTargets.length > 0;
  let lastYield = start;
  let steps = 0;
  let phase: 'capture' | 'detail' | 'transform' | 'upload' = 'capture';
  let phaseSteps = 0;
  let detailPercent = 0;
  let maxPublishedPct = 0;
  const total = estimateBoundedGeometrySteps(work, needsCheckpoint);
  const transformTotal = Math.max(1, estimateBoundedGeometrySteps(work, false));
  const captureTotal = Math.max(1, total - transformTotal);
  let beforeCheckpoint: GeometryCheckpoint | null = null;
  const detailedLayers: SpilledDetailLayer[] = [];
  let mutated = false;
  let completedLayers = 0;
  let published = false;
  let released = false;
  let progressActive = true;

  const current = () => useEditorStore.getState().document === before && useEditorStore.getState().history === initial.history
    && useEditorStore.getState().resourceBridge === bridge && host.currentRuntime() === host.runtime && !host.runtime.isContextLost();
  const computePercent = () => {
    if (!hasDetail) return Math.min(99, Math.round(steps / Math.max(1, total) * 100));
    if (phase === 'capture') return Math.min(12, Math.round((phaseSteps / captureTotal) * 12));
    if (phase === 'transform') return Math.min(92, Math.round(86 + (phaseSteps / transformTotal) * 6));
    return detailPercent;
  };
  const publishProgress = () => {
    if (!progressActive) return;
    const pct = Math.min(99, Math.max(maxPublishedPct, computePercent()));
    maxPublishedPct = pct;
    const label = geometryEditProgressMessage(host.plan.operation, pct);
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
    phaseSteps += 1;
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

    phase = 'capture';
    phaseSteps = 0;
    beforeCheckpoint = await adapter.capture(work.beforePlan, step);

    if (detailTargets.length > 0) {
      const { runDetailUpscaleInWorker } = await import('./pixelOps/detailUpscaleClient');
      const crispness = host.detail!;
      phase = 'detail';
      detailPercent = 12;
      if (performance.now() - start >= GEOMETRY_PROGRESS_DELAY_MS && current()) publishProgress();
      for (let idx = 0; idx < detailTargets.length; idx += 1) {
        const { layer, beforeEntry, afterEntry } = detailTargets[idx]!;
        controller.signal.throwIfAborted();
        if (!current()) throw new Error('Geometry source changed.');
        const readback = typeof host.runtime.readLayerPixelsSrgbAsync === 'function'
          ? await host.runtime.readLayerPixelsSrgbAsync(layer, controller.signal)
          : host.runtime.readLayerPixelsSrgb?.(layer) ?? null;
        controller.signal.throwIfAborted();
        if (!current()) throw new Error('Geometry source changed.');
        if (!readback || readback.width !== beforeEntry.width || readback.height !== beforeEntry.height) continue;
        const sourceBytes = new Uint8Array(readback.data.buffer, readback.data.byteOffset, readback.data.byteLength);
        const pixels = await runDetailUpscaleInWorker({
          width: readback.width,
          height: readback.height,
          pixels: sourceBytes,
          targetWidth: afterEntry.width,
          targetHeight: afterEntry.height,
          crispness,
          signal: controller.signal,
          onProgress: (fraction) => {
            const overall = (idx + fraction) / detailTargets.length;
            detailPercent = Math.min(86, Math.max(12, Math.round(12 + overall * 74)));
            if (performance.now() - start >= GEOMETRY_PROGRESS_DELAY_MS && current()) publishProgress();
          },
        });
        controller.signal.throwIfAborted();
        if (!current()) throw new Error('Geometry source changed.');
        const item: SpilledDetailLayer = {
          layerId: layer.id,
          width: afterEntry.width,
          height: afterEntry.height,
          byteLength: pixels.byteLength,
          pixels,
          spillId: null,
          digest: null,
        };
        detailedLayers.push(item);
        // On multi-layer enlargements, spill each finished layer immediately so at most one output sits in JS heap.
        if (detailTargets.length > 1) {
          await trySpillDetailLayer(item);
        }
      }
      detailPercent = 86;
      if (performance.now() - start >= GEOMETRY_PROGRESS_DELAY_MS && current()) publishProgress();
    }

    mutated = true;
    phase = 'transform';
    phaseSteps = 0;
    await adapter.transform(work, step, count => { completedLayers = count; });
    if (detailedLayers.length > 0) {
      phase = 'upload';
      detailPercent = 92;
      if (performance.now() - start >= GEOMETRY_PROGRESS_DELAY_MS && current()) publishProgress();
      for (let idx = 0; idx < detailedLayers.length; idx += 1) {
        const item = detailedLayers[idx]!;
        controller.signal.throwIfAborted();
        if (!current()) throw new Error('Geometry source changed.');
        if (item.pixels === null && !await hydrateDetailLayer(item)) {
          throw new Error('Detail layer pixels could not be restored from storage.');
        }
        controller.signal.throwIfAborted();
        if (!current()) throw new Error('Geometry source changed.');
        const afterLayer = after.layers.find((candidate) => candidate.id === item.layerId);
        await uploadDetailedLayerAsync(host.runtime, afterLayer, item, controller.signal, (fraction) => {
          const overall = (idx + fraction) / detailedLayers.length;
          detailPercent = Math.min(99, Math.max(92, Math.round(92 + overall * 7)));
          if (performance.now() - start >= GEOMETRY_PROGRESS_DELAY_MS && current()) publishProgress();
        });
        controller.signal.throwIfAborted();
        if (!current()) throw new Error('Geometry source changed.');
        if (item.spillId !== null) {
          item.pixels = null;
        } else {
          await trySpillDetailLayer(item);
        }
      }
    }
    if (!adapter.matchesPlan(work.afterPlan) || !current()) throw new Error('Geometry result could not be verified.');
    controller.signal.throwIfAborted();
    stopProgress();

    const retainedBefore = beforeCheckpoint;
    let retainedDetailed: SpilledDetailLayer[] = detailedLayers.slice();
    const detailResidentBytes = () => retainedDetailed.reduce((sum, item) => sum + (item.pixels?.byteLength ?? 0), 0);
    const releaseDetailed = () => {
      for (const item of retainedDetailed) {
        if (item.spillId !== null) item.pixels = null;
      }
    };
    const baseSpill = geometryCheckpointControllers([retainedBefore]);
    let replayRuntime = host.runtime;
    let replayAdapter = adapter;
    const spill: CommandSpillController = {
      ...baseSpill,
      canSpill: () => baseSpill.canSpill() || retainedDetailed.some((item) => item.spillId !== null && item.pixels !== null),
      residentMemoryBytes: () => baseSpill.residentMemoryBytes() + detailResidentBytes(),
      needsHydration: () => baseSpill.needsHydration() || retainedDetailed.some((item) => item.spillId !== null && item.pixels === null),
      beginSpill: async () => {
        const baseOk = await baseSpill.beginSpill();
        releaseDetailed();
        return baseOk;
      },
      hydrate: async () => {
        if (!await baseSpill.hydrate()) return false;
        for (const item of retainedDetailed) {
          if (item.pixels === null && item.spillId !== null && !await hydrateDetailLayer(item)) {
            releaseDetailed();
            await baseSpill.beginSpill();
            return false;
          }
        }
        const runtime = host.currentRuntime();
        if (!runtime || runtime.isContextLost()) {
          releaseDetailed();
          await baseSpill.beginSpill();
          return false;
        }
        try {
          replayAdapter = await runtime.prepareBoundedDocumentGeometry();
          replayRuntime = runtime;
          return true;
        } catch {
          releaseDetailed();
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
      for (const item of retainedDetailed) {
        uploadDetailedLayerSync(replayRuntime, item);
      }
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
        if (retainedDetailed.length > 0) {
          const restoredIds = new Set(partial.afterPlan.map((entry) => entry.layerId));
          for (const item of retainedDetailed) {
            if (restoredIds.has(item.layerId)) uploadDetailedLayerSync(replayRuntime, item);
          }
        }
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
      detailResidentBytes(),
      {
        isolationToken: token,
        fitViewportOnAspectChange: host.fitViewportOnAspectChange,
        fitViewportOnSizeChange: host.plan.operation.kind === 'scale-image' || host.plan.operation.kind === 'crop',
        spillController: spill,
        disposeRetainedSnapshots: () => {
          void disposeDetailLayers(retainedDetailed);
          retainedDetailed = [];
          void disposeGeometryCheckpoint(retainedBefore);
        },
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
      if (detailedLayers.length > 0) await disposeDetailLayers(detailedLayers);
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
      if (detailedLayers.length > 0) await disposeDetailLayers(detailedLayers);
    }
  }
}
