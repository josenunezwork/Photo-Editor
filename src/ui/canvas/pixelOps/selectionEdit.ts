import type { AsyncRawTextureTilePairCapture } from '@/engine/gl/rawTextureTileSnapshot';
import { createId } from '@/model/Layer';
import {
  flushPendingRasterCommit,
  registerPendingRasterCommit,
  useEditorStore,
  type CompletedResourceCommandOptions,
  type DocumentCommitWitness,
} from '@/state/editorStore';
import { copyDrawableTarget, copyForRedo, restoreDrawableTarget } from '@/ui/canvas/hooks/useDrawableTarget';

import type { DrawableTarget, SelectionEditCoverage } from './coverage';
import {
  createCompatibleRegionTileDiffCommandParts,
  fullLayerHistoryBytes,
  planRegionTileHistoryFromRects,
  regionTileRects,
  regionTilesAreCheaper,
  tileRectsArea,
  type RegionTileCapturePorts,
  type RegionTileDiff,
  type RegionTileHistoryPlan,
  type TileCaptureRect,
} from './regionTileHistory';

interface SelectionEdit {
  readonly target: DrawableTarget;
  readonly coverage: SelectionEditCoverage;
  readonly label: string;
  readonly color: readonly [number, number, number, number];
  readonly erase: boolean;
  readonly options?: CompletedResourceCommandOptions;
  readonly keepUnchanged?: boolean;
  readonly onApplied: () => void;
  readonly onSettled?: (witness: DocumentCommitWitness | null) => void;
}

interface SelectionHistoryRead {
  tryFinish(): RegionTileHistoryPlan | null;
  finishSync(): RegionTileHistoryPlan;
  cancel(): void;
}

/**
 * Keep at most 24 batches of reads queued against the same before/after
 * textures and collect one batch at a time, topping the window up as each
 * lands. A fence alone does not bound getBufferSubData or pruning.
 */
function beginBatchedTileHistory(
  rects: readonly TileCaptureRect[],
  begin: (batch: readonly TileCaptureRect[]) => AsyncRawTextureTilePairCapture | null,
  plan: (batch: readonly TileCaptureRect[], capturePair: RegionTileCapturePorts['captureTilePair']) => RegionTileHistoryPlan,
): SelectionHistoryRead | null {
  // Eight 256 × 256 half-float tile pairs contain 8 MiB before atlas padding.
  const tilesPerBatch = 8;
  // 24 batches (192 tiles) bounds the sum of the queued PBOs.
  const maxInFlightBatches = 24;
  const pending: TileCaptureRect[][] = [];
  for (let start = 0; start < rects.length; start += tilesPerBatch) pending.push(rects.slice(start, start + tilesPerBatch));
  const total = pending.length;
  const inFlight: Array<{ rects: TileCaptureRect[]; capture: AsyncRawTextureTilePairCapture }> = [];
  let finished = 0;
  let stopped = false;
  const cancel = () => {
    stopped = true;
    pending.length = 0;
    for (const entry of inFlight.splice(0)) entry.capture.cancel();
  };
  // Returns false when a read could not be started; the caller treats that as unavailable.
  const fillWindow = (): boolean => {
    try {
      while (!stopped && inFlight.length < maxInFlightBatches && pending.length > 0) {
        const batch = pending.shift()!;
        const capture = begin(batch);
        if (!capture) {
          cancel();
          return false;
        }
        inFlight.push({ rects: batch, capture });
      }
    } catch {
      cancel();
      return false;
    }
    return true;
  };

  if (!fillWindow()) return null;

  const combined: RegionTileDiff = { before: [], after: [], bytes: 0 };
  let result: RegionTileHistoryPlan = { status: 'no-op' };
  const fail = () => {
    cancel();
    result = { status: 'unavailable' };
  };
  const done = () => stopped || finished === total;
  const collect = () => {
    const batch = inFlight.shift()!;
    finished += 1;
    let next: RegionTileHistoryPlan;
    try {
      const pair = batch.capture.finishSync();
      next = plan(batch.rects, () => pair);
    } catch {
      batch.capture.cancel();
      next = { status: 'unavailable' };
    }
    if (next.status === 'unavailable') {
      fail();
      return;
    }
    if (next.status === 'tiles') {
      combined.before.push(...next.diff.before);
      combined.after.push(...next.diff.after);
      combined.bytes += next.diff.bytes;
      result = { status: 'tiles', diff: combined };
    }
    if (!fillWindow()) fail();
  };

  return {
    tryFinish: () => {
      if (!done() && inFlight[0]?.capture.pollReady()) collect();
      return done() ? result : null;
    },
    finishSync: () => {
      while (!done()) collect();
      return result;
    },
    cancel,
  };
}

/** Key fills, Delete and Cut share the same scoped GPU write and history settlement. */
export function applySelectionEdit(edit: SelectionEdit): void {
  flushPendingRasterCommit();
  const state = useEditorStore.getState();
  const { document, resourceBridge: bridge, commitCompletedResourceCommand } = state;
  if (!document || !bridge?.applySelectionCoverage) {
    edit.onSettled?.(null);
    return;
  }
  state.assertDocumentMutationAuthority();
  const { target, coverage, label, color, erase, options } = edit;
  const { layer: { id }, kind, width, height } = target;
  const { rect, bytes } = coverage;
  const backupId = createId('selection-edit-before');
  const disposeBackup = () => bridge.disposeBackup(backupId);
  const restore = (sourceId: string) => restoreDrawableTarget(useEditorStore.getState().resourceBridge, target, sourceId);

  copyDrawableTarget(bridge, target, backupId);
  try {
    if (!bridge.applySelectionCoverage(id, kind, backupId, width, height, rect, bytes, color, erase)) {
      disposeBackup();
      edit.onSettled?.(null);
      return;
    }
  } catch (error) {
    restore(backupId);
    disposeBackup();
    throw error;
  }
  edit.onApplied();

  const publish = (plan: RegionTileHistoryPlan) => {
    if (plan.status === 'no-op' && !edit.keepUnchanged) {
      disposeBackup();
      edit.onSettled?.(null);
      return;
    }
    if (plan.status === 'tiles') {
      const parts = createCompatibleRegionTileDiffCommandParts(
        { layerId: id, kind },
        plan.diff,
        () => useEditorStore.getState().resourceBridge,
      );
      const witness = commitCompletedResourceCommand(label, parts.redo, parts.undo, undefined, parts.memoryBytes, {
        ...options,
        disposeRetainedSnapshots: parts.dispose,
        spillController: parts.spill,
      });
      disposeBackup();
      edit.onSettled?.(witness);
      return;
    }
    const finalId = createId('selection-edit-after');
    copyForRedo(() => copyDrawableTarget(bridge, target, finalId));
    const witness = commitCompletedResourceCommand(
      label,
      () => restore(finalId),
      () => restore(backupId),
      [finalId, backupId],
      fullLayerHistoryBytes(width, height),
      options,
    );
    edit.onSettled?.(witness);
  };

  // Hold the backup until the pending capture settles. History, tab switches
  // and the next raster gesture can force settlement before changing state.
  const schedule = (read: SelectionHistoryRead) => {
    let timer: ReturnType<typeof setTimeout>;
    const settle = (forced: boolean) => {
      const current = useEditorStore.getState();
      const isCurrent = current.document?.id === document.id && current.resourceBridge === bridge;
      let result: RegionTileHistoryPlan | null = null;
      try {
        if (isCurrent) result = forced ? read.finishSync() : read.tryFinish();
      } catch {
        read.cancel();
        result = { status: 'unavailable' };
      }
      if (isCurrent && !result) {
        timer = setTimeout(() => settle(false), 4);
        return;
      }
      clearTimeout(timer);
      unregister();
      if (result) publish(result);
      else {
        read.cancel();
        disposeBackup();
        edit.onSettled?.(null);
      }
    };
    const unregister = registerPendingRasterCommit(() => settle(true));
    timer = setTimeout(() => settle(false), 4);
  };

  const rects = regionTileRects(rect, width, height).map((tile) => {
    const x = Math.max(rect.x, tile.x);
    const y = Math.max(rect.y, tile.y);
    return {
      x,
      y,
      width: Math.min(rect.x + rect.w, tile.x + tile.width) - x,
      height: Math.min(rect.y + rect.h, tile.y + tile.height) - y,
    };
  });
  const captureOptions = kind === 'layer' ? { preferHalfFloat: true } : undefined;
  if (bridge.restoreDrawableTilesChecked && regionTilesAreCheaper(rects, width, height, kind)) {
    const makePlan = (batch: readonly TileCaptureRect[], captureTilePair?: RegionTileCapturePorts['captureTilePair']) =>
      planRegionTileHistoryFromRects(
        {
          captureTiles: (sourceId, tileRects) => bridge.captureDrawableTiles?.(id, kind, sourceId, tileRects, captureOptions) ?? [],
          captureTilePair,
        },
        backupId, id, batch, width, height, kind,
      );
    if (width * height < 4_000_000 && tileRectsArea(rects) <= 256 * 256 && bridge.captureDrawableTiles) {
      publish(makePlan(rects, bridge.captureDrawableTilePair
        ? (before, after, tileRects) => bridge.captureDrawableTilePair!(id, kind, before, after, tileRects, captureOptions)
        : undefined));
      return;
    }
    const read = beginBatchedTileHistory(
      rects,
      (batch) => bridge.beginCaptureDrawableTilePairAsync?.(id, kind, backupId, id, batch, captureOptions) ?? null,
      makePlan,
    );
    if (read) {
      schedule(read);
      return;
    }
  }

  if (!edit.keepUnchanged) {
    const difference = bridge.beginSelectionEditDifference?.(id, kind, backupId, rect);
    if (difference) {
      const finishSync = (): RegionTileHistoryPlan =>
        ({ status: difference.finishSync() === false ? 'no-op' : 'unavailable' });
      schedule({
        tryFinish: () => difference.pollReady() ? finishSync() : null,
        finishSync,
        cancel: difference.cancel,
      });
      return;
    }
  }
  publish({ status: 'unavailable' });
}
