import type { MutableRefObject } from 'react';
import type { Compositor } from '@/engine/Compositor';
import { createId } from '@/model/Layer';
import { registerPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import {
  clearPendingStrokeBounds,
  isTiledStrokeCoverageReader,
  strokeCoverageSource,
  strokeDirtyRect,
  strokeHasCoverage,
  type BrushStroke,
  type StrokeDirtyRect,
} from '@/tools/paint/brush';
import { loadSteadyRuntime, steadyRuntimeIfLoaded } from '@/ui/canvas/hand/steadyLoad';
import type { ConvolveSteadyFinishTask } from '@/ui/canvas/hand/steadyStrokeHost';
import type { DrawableTarget } from '@/ui/canvas/pixelOps/coverage';
import { fullLayerHistoryBytes, type PixelRegionRect, type TileCaptureRect } from '@/ui/canvas/pixelOps/regionTileHistory';
import { convolveFramePixels, convolveWholeDrawablePixels } from '@/ui/canvas/pixelOps/strokeSamples';
import type { ConvolveSession } from './interactionTypes';
import type { ConvolveFinishPorts, PendingAsyncTileCommit } from './layerSessionMachines';
import { redoFromCopy } from './useDrawableTarget';

export type ConvolveApplyImageReplaceScoped = (
  target: DrawableTarget,
  sourceId: string,
  rect: PixelRegionRect | null,
  pixels: Uint8Array,
) => boolean;

export interface SteadyConvolveFinishCallbacks {
  readonly isDisplayLost: (compositorRef?: MutableRefObject<Compositor | null>) => boolean;
  readonly recordWrittenTiles: (writtenTiles: Set<number>, width: number, rect: PixelRegionRect) => void;
  readonly convolveWrittenTileRects: (session: ConvolveSession) => TileCaptureRect[] | null;
  readonly tryScheduleConvolveAsyncCommit: (
    ports: ConvolveFinishPorts,
    session: ConvolveSession,
    target: DrawableTarget,
    rects: readonly TileCaptureRect[],
    label: string,
  ) => boolean;
  readonly discardUnchangedFullDrawable: (target: DrawableTarget, backupId: string) => boolean;
}

/** Tight per-tile covered rectangles for a cumulative CPU convolve, skipping empty interior tiles of a diagonal stroke. */
export function convolveCoveredRects(stroke: BrushStroke, dirty: StrokeDirtyRect): StrokeDirtyRect[] {
  const reader = strokeCoverageSource(stroke);
  if (!isTiledStrokeCoverageReader(reader)) return [dirty];
  const rects: StrokeDirtyRect[] = [];
  reader.forEachAllocatedTile(dirty, (x0, y0, x1, y1, tile, stride, tileX, tileY) => {
    let minX = x1;
    let minY = y1;
    let maxX = -1;
    let maxY = -1;
    for (let y = y0; y < y1; y += 1) {
      const row = (y - tileY) * stride;
      for (let x = x0; x < x1; x += 1) {
        if ((tile[row + (x - tileX)] ?? 0) > 0) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX >= minX && maxY >= minY) rects.push({ x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 });
  });
  rects.sort((a, b) => a.y - b.y || a.x - b.x);
  return rects;
}

/** Shared CPU Blur/Sharpen region upload with whole-drawable fallback when the region seam refuses. */
export function uploadConvolveCpuRect(
  session: ConvolveSession,
  target: DrawableTarget,
  rect: StrokeDirtyRect,
  applyImageReplaceScoped: ConvolveApplyImageReplaceScoped,
  clampedOpacity: number,
  recordWrittenTiles: (writtenTiles: Set<number>, width: number, rect: PixelRegionRect) => void,
  precomputedPixels?: Uint8Array,
): boolean {
  const full = { x: 0, y: 0, w: target.width, h: target.height };
  if (session.wholeDrawableRewrite) {
    const pixels = convolveWholeDrawablePixels(session, clampedOpacity);
    if (pixels) applyImageReplaceScoped(target, session.backupId, full, pixels);
    return Boolean(pixels);
  }
  const pixels = precomputedPixels ?? convolveFramePixels(session, rect, clampedOpacity);
  if (applyImageReplaceScoped(target, session.backupId, rect, pixels)) {
    recordWrittenTiles(session.writtenTiles, session.width, rect);
    return true;
  }
  // The region seam refused: rewrite the whole drawable, now and on every later frame.
  session.wholeDrawableRewrite = true;
  const whole = convolveWholeDrawablePixels(session, clampedOpacity);
  if (whole) applyImageReplaceScoped(target, session.backupId, full, whole);
  return Boolean(whole);
}

/**
 * Re-uploads the cumulative Blur/Sharpen stroke over a freshly restored backup,
 * walking only sparse covered tiles so large diagonal strokes skip empty space.
 */
export function flushConvolveCumulative(
  session: ConvolveSession,
  target: DrawableTarget,
  applyImageReplaceScoped: ConvolveApplyImageReplaceScoped,
  opacity: number,
  recordWrittenTiles: (writtenTiles: Set<number>, width: number, rect: PixelRegionRect) => void,
  isDisplayLost: (compositorRef?: MutableRefObject<Compositor | null>) => boolean,
  compositorRef?: MutableRefObject<Compositor | null>,
  presentAfter = false,
): void {
  if (isDisplayLost(compositorRef)) return;
  const clampedOpacity = Math.min(1, Math.max(0, opacity));
  const dirty = strokeDirtyRect(session.stroke);
  clearPendingStrokeBounds([session.stroke]);
  session.writtenTiles.clear();
  if (!dirty) return;
  if (!session.sourceSnapshot && session.sourcePixels.data.length === 0) return;
  const rects = session.wholeDrawableRewrite ? [dirty] : convolveCoveredRects(session.stroke, dirty);
  for (const rect of rects) {
    uploadConvolveCpuRect(session, target, rect, applyImageReplaceScoped, clampedOpacity, recordWrittenTiles);
    if (session.wholeDrawableRewrite) break;
  }
  if (session.frameFlush) {
    session.frameFlush.dirtyRef.current = true;
    session.frameFlush.flushedOnce = true;
    if (presentAfter) session.frameFlush.presentNow?.();
  }
}

/**
 * Refines a Steady Blur/Sharpen stroke off the main thread (worker Dijkstra + chunked sparse-tile
 * convolve) and settles its History entry without blocking pointerup or committing unmasked pixels
 * on cold start. Shows a cancellable busy overlay after 1 s and settles synchronously on Undo/next edit.
 */
export function scheduleSteadyConvolveFinish(
  ports: ConvolveFinishPorts,
  session: ConvolveSession,
  target: DrawableTarget,
  opacity: number,
  task: ConvolveSteadyFinishTask,
  callbacks: SteadyConvolveFinishCallbacks,
): void {
  const clampedOpacity = Math.min(1, Math.max(0, opacity));
  const pendingRef = session.frameFlush?.pendingAsyncCommitRef as MutableRefObject<PendingAsyncTileCommit | null> | undefined;
  pendingRef?.current?.settleSync();
  const expectedDocumentId = useEditorStore.getState().document?.id ?? null;
  const ac = new AbortController();
  let done = false;
  let busyEnd: (() => void) | null = null;
  let busyTimer: ReturnType<typeof setTimeout> | null = null;
  let chunkTimer: ReturnType<typeof setTimeout> | null = null;
  let unregisterStore: (() => void) | null = null;
  let refineDone = false;
  let pendingRects: StrokeDirtyRect[] | null = null;
  let nextRectIndex = 0;
  let bufferedTiles: Array<{ rect: StrokeDirtyRect; pixels: Uint8Array }> | null = null;
  let backupRestored = false;
  let wroteAnyTile = false;

  const isSameDocument = () => {
    const currentId = useEditorStore.getState().document?.id ?? null;
    return expectedDocumentId === null || currentId === expectedDocumentId;
  };
  const cleanup = () => {
    if (busyTimer !== null) { clearTimeout(busyTimer); busyTimer = null; }
    if (chunkTimer !== null) { clearTimeout(chunkTimer); chunkTimer = null; }
    busyEnd?.();
    busyEnd = null;
    unregisterStore?.();
    unregisterStore = null;
    if (pendingRef && pendingRef.current === entry) pendingRef.current = null;
    ports.steadyHost?.registerConvolveRefineCancel(null);
  };
  const rollbackAndDispose = () => {
    if (done) return;
    done = true;
    ac.abort();
    cleanup();
    task.dispose();
    session.sourceSnapshot?.dispose();
    if (isSameDocument()) {
      ports.restoreTarget(target, session.backupId);
      if (session.frameFlush) session.frameFlush.dirtyRef.current = true;
    }
    useEditorStore.getState().resourceBridge?.disposeBackup(session.backupId);
  };
  const readCleanComposite = <T,>(read: () => T): T => {
    if (task.needsColdStart) return read();
    const previewId = createId('convolve-preview');
    ports.copyTarget(target, previewId);
    ports.restoreTarget(target, session.backupId);
    try {
      return read();
    } finally {
      ports.restoreTarget(target, previewId);
      useEditorStore.getState().resourceBridge?.disposeBackup(previewId);
    }
  };
  const finalizeCommit = (allowAsyncTileCommit: boolean) => {
    if (done) return;
    if (bufferedTiles) {
      ports.restoreTarget(target, session.backupId);
      backupRestored = true;
      session.writtenTiles.clear();
      for (const item of bufferedTiles) {
        if (uploadConvolveCpuRect(session, target, item.rect, ports.applyImageReplaceScoped, clampedOpacity, callbacks.recordWrittenTiles, item.pixels)) wroteAnyTile = true;
        if (session.wholeDrawableRewrite) break;
      }
      bufferedTiles = null;
    }
    if (!wroteAnyTile && !session.wholeDrawableRewrite && !backupRestored) {
      ports.restoreTarget(target, session.backupId);
      backupRestored = true;
    }
    if (session.frameFlush) {
      session.frameFlush.dirtyRef.current = true;
      session.frameFlush.flushedOnce = true;
      session.frameFlush.presentNow?.();
    }
    done = true;
    cleanup();
    task.dispose();
    session.sourceSnapshot?.dispose();
    if ((!wroteAnyTile && !session.wholeDrawableRewrite) || !strokeHasCoverage(session.stroke)) {
      useEditorStore.getState().resourceBridge?.disposeBackup(session.backupId);
      return;
    }
    const label = session.mode === 'blur' ? 'Blur stroke' : 'Sharpen stroke';
    const tileRects = session.wholeDrawableRewrite ? null : callbacks.convolveWrittenTileRects(session);
    if (allowAsyncTileCommit && tileRects && callbacks.tryScheduleConvolveAsyncCommit(ports, session, target, tileRects, label)) return;
    const plan = tileRects
      ? ports.planTileHistory(target, session.backupId, tileRects)
      : ({ status: 'unavailable' } as const);
    if (plan.status === 'no-op') {
      useEditorStore.getState().resourceBridge?.disposeBackup(session.backupId);
      return;
    }
    if (plan.status === 'tiles') {
      ports.commitRegionTileCommand(label, target, plan.diff, { consumesFreshCanvas: true });
      useEditorStore.getState().resourceBridge?.disposeBackup(session.backupId);
      return;
    }
    if (callbacks.discardUnchangedFullDrawable(target, session.backupId)) return;
    const finalId = createId('convolve-final');
    const backupId = session.backupId;
    ports.commitCompletedResourceCommand(
      label,
      redoFromCopy(() => ports.copyTarget(target, finalId), () => ports.restoreTarget(target, finalId)),
      () => ports.restoreTarget(target, backupId),
      [finalId, backupId],
      fullLayerHistoryBytes(target.width, target.height),
      { consumesFreshCanvas: true },
    );
  };
  const prepareChunks = () => {
    const dirty = strokeDirtyRect(session.stroke);
    clearPendingStrokeBounds([session.stroke]);
    if (!dirty || (!session.sourceSnapshot && session.sourcePixels.data.length === 0)) {
      pendingRects = [];
      return;
    }
    if (session.wholeDrawableRewrite) {
      pendingRects = [dirty];
      return;
    }
    pendingRects = convolveCoveredRects(session.stroke, dirty);
    if (pendingRects.length <= 64) {
      bufferedTiles = [];
    } else {
      ports.restoreTarget(target, session.backupId);
      backupRestored = true;
      session.writtenTiles.clear();
    }
  };
  const runSlice = (sync: boolean) => {
    if (done) return;
    if (callbacks.isDisplayLost(ports.compositorRef) || !isSameDocument()) {
      rollbackAndDispose();
      return;
    }
    if (session.wholeDrawableRewrite) {
      ports.restoreTarget(target, session.backupId);
      backupRestored = true;
      session.writtenTiles.clear();
      const whole = convolveWholeDrawablePixels(session, clampedOpacity);
      if (whole) {
        ports.applyImageReplaceScoped(target, session.backupId, { x: 0, y: 0, w: target.width, h: target.height }, whole);
        wroteAnyTile = true;
      }
      finalizeCommit(!sync);
      return;
    }
    const start = sync ? 0 : performance.now();
    while (pendingRects && nextRectIndex < pendingRects.length) {
      const rect = pendingRects[nextRectIndex++]!;
      if (bufferedTiles) {
        const pixels = convolveFramePixels(session, rect, clampedOpacity, new Uint8Array(rect.w * rect.h * 4));
        bufferedTiles.push({ rect, pixels });
      } else {
        if (uploadConvolveCpuRect(session, target, rect, ports.applyImageReplaceScoped, clampedOpacity, callbacks.recordWrittenTiles)) wroteAnyTile = true;
        if (session.wholeDrawableRewrite) break;
      }
      if (!sync && nextRectIndex < pendingRects.length && performance.now() - start >= 12) {
        chunkTimer = setTimeout(() => { chunkTimer = null; runSlice(false); }, 0);
        return;
      }
    }
    finalizeCommit(!sync);
  };
  const settleSync = () => {
    if (done) return;
    ac.abort();
    if (chunkTimer !== null) { clearTimeout(chunkTimer); chunkTimer = null; }
    if (callbacks.isDisplayLost(ports.compositorRef) || !isSameDocument()) {
      rollbackAndDispose();
      return;
    }
    if (!refineDone) {
      const rt = steadyRuntimeIfLoaded();
      if (!rt) {
        // Dynamic import has not settled yet; never commit unmasked pixels while Steady is on.
        rollbackAndDispose();
        return;
      }
      const dirty = strokeDirtyRect(session.stroke);
      if (!dirty) {
        rollbackAndDispose();
        return;
      }
      let ek = task.getEdgeKeep();
      if (!ek) {
        ek = readCleanComposite(() => rt.createSteadyEdgeKeepSession({
          compositor: task.meta.compositor,
          document: task.meta.document,
          target,
          startDocPoints: [task.meta.startDocPoint],
          brushSize: task.meta.brushSize,
          zoom: task.meta.zoom,
          skipInitialCoarse: true,
        }));
        if (!ek) {
          rollbackAndDispose();
          return;
        }
        task.setEdgeKeep(ek);
        rt.setStrokeCoverageMask(session.stroke, ek.alphaAt);
      }
      if (ek.needsFullSizeRefine(dirty)) readCleanComposite(() => ek.refineFullSize(dirty));
      refineDone = true;
      prepareChunks();
    }
    runSlice(true);
  };

  const entry: PendingAsyncTileCommit = { settleSync, cancel: rollbackAndDispose };
  if (pendingRef) pendingRef.current = entry;
  unregisterStore = registerPendingRasterCommit(settleSync);
  ports.steadyHost?.registerConvolveRefineCancel(rollbackAndDispose);
  if (ports.beginBusyOverlay) {
    busyTimer = setTimeout(() => {
      if (!done && !ac.signal.aborted) busyEnd = ports.beginBusyOverlay!(rollbackAndDispose, 'Refining brush edge');
    }, 1_000);
  }

  void (async () => {
    try {
      const rt = steadyRuntimeIfLoaded() ?? await loadSteadyRuntime();
      if (done || ac.signal.aborted) return;
      if (callbacks.isDisplayLost(ports.compositorRef) || !isSameDocument()) {
        rollbackAndDispose();
        return;
      }
      const dirty = strokeDirtyRect(session.stroke);
      if (!dirty) {
        rollbackAndDispose();
        return;
      }
      let ek = task.getEdgeKeep();
      if (!ek) {
        ek = rt.createSteadyEdgeKeepSession({
          compositor: task.meta.compositor,
          document: task.meta.document,
          target,
          startDocPoints: [task.meta.startDocPoint],
          brushSize: task.meta.brushSize,
          zoom: task.meta.zoom,
          skipInitialCoarse: true,
        });
        if (!ek) {
          rollbackAndDispose();
          return;
        }
        task.setEdgeKeep(ek);
        rt.setStrokeCoverageMask(session.stroke, ek.alphaAt);
      }
      await ek.refineFullSizeAsync(dirty, rt.computeEdgeKeepMaskOffMain, readCleanComposite, ac.signal);
      if (done || ac.signal.aborted) return;
      if (callbacks.isDisplayLost(ports.compositorRef) || !isSameDocument()) {
        rollbackAndDispose();
        return;
      }
      refineDone = true;
      prepareChunks();
      runSlice(false);
    } catch {
      if (!done) rollbackAndDispose();
    }
  })();
}
