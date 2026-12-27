import type { MutableRefObject, PointerEvent } from 'react';
import type { Compositor, PaintImageEncoding } from '@/engine/Compositor';
import {
  filterTileRectsByCoverage,
  GPU_COVERAGE_BLEED_PX,
  RASTER_HISTORY_TILE_SIZE,
  tileRectsForDirtyRect,
} from '@/engine/gl/rasterTileRects';
import type { ShowNotification } from '@/lib/platform/notifications';
import { documentToSourcePoint, prepareSourceToDocumentPoint, sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { PixelBuffer as ExportPixelBuffer } from '@/lib/export/exportFormats';
import type { PaintCoverageEffect } from '@/model/EditorValueTypes';
import type { Document as EditorDocument } from '@/model/Document';
import { createId, type Layer } from '@/model/Layer';
import { selectionValueAt, type Selection } from '@/model/Selection';
import { registerPendingRasterCommit, useEditorStore, type CompletedResourceCommandOptions, type DocumentCommitWitness } from '@/state/editorStore';
import {
  beginBrushStroke,
  clearPendingStrokeBounds,
  combinedPendingStrokeDirtyRect,
  combinedStrokeTightTileRects,
  consumePendingStrokeDabs,
  extendBrushStroke,
  strokeCoverageSource,
  strokeDirtyRect,
  selectionClipTexelShift,
  strokeHasCoverage,
  strokeSelectionClip,
  strokePendingDirtyRect,
  type BrushOptions,
  type BrushSample,
} from '@/tools/paint/brush';
import { cloneSampleOffset } from '@/tools/paint/clone';
import { convolveKernel } from '@/tools/paint/convolve';
import { cloneSourceBufferPoint, cloneSourcePoint } from '@/lib/shell/cloneSource';
import { rectOnImage } from '@/tools/paint/healRect';
import { createLiquifyField, liquifyFieldPixelBounds, liquifyGridSize, type LiquifyDirtyRegion } from '@/tools/paint/liquify';
import { createSmoother, flushSmoother, smoothPath, type StrokeSmoother } from '@/tools/paint/strokeSmoothing';
import {
  beginSmudgeStroke,
  consumeSmudgePendingRegion,
  extendSmudgeStroke,
  materializeSmudgePixels,
  smudgeStrokeDirtyRect,
  smudgeStrokeTouchedTileRects,
  type SmudgeOptions,
} from '@/tools/paint/smudge';
import { historyBrushPixelsFor, useHistoryBrushStore } from '@/state/historyBrushStore';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { steadyEdgeKeepActive } from '@/ui/canvas/hand/steadyOptions';
import type { SteadyStrokeHost } from '@/ui/canvas/hand/steadyStrokeHost';
import { flushConvolveCumulative, scheduleSteadyConvolveFinish, uploadConvolveCpuRect } from './convolveSteadyFinish';
import { createCloneSourceTileCache } from '@/ui/canvas/pixelOps/cloneSourceTileCache';
import { hasVisibleAlpha, type DrawableTarget } from '@/ui/canvas/pixelOps/coverage';
import { transparentPixelsRefusal } from '@/ui/canvas/lockRefusal';
import { fadedStrokePixels } from '@/ui/canvas/pixelOps/fadedStrokePixels';
import { paintStrokeCopy } from '@/ui/layout/paintStrokeCopy';
import {
  fullLayerHistoryBytes,
  drawableMatchesBackup,
  regionTileRects,
  regionTilesAreCheaper,
  tileRectsArea,
  type PixelRegionRect,
  planRegionTileHistoryFromRects,
  type RegionTileCapturePorts,
  type RegionTileDiff,
  type RegionTileHistoryPlan,
  type TileCaptureRect,
} from '@/ui/canvas/pixelOps/regionTileHistory';
import {
  cloneFramePixels,
  clonePixelsFromStroke,
  healPixelsFromStroke,
} from '@/ui/canvas/pixelOps/strokeSamples';
import { strokeAxisPoint, type StrokeAxisLock } from './gestureGeometry';
import { holdLiquify, isLiquifyHoldStep } from './liquifyHold';
import { toolPressBlockCopy } from './toolPressBlockCopy';
import { copyDrawableTarget, redoFromCopy, restoreDrawableTarget } from './useDrawableTarget';
import type { CloneSession, ConvolveSession, LiquifySession, RasterFrameFlush, SmudgeSession } from './interactionTypes';
import {
  type EditorState,
  strokeStartPoint,
  pointerPressure,
  cloneSourceRefusalCopy,
  showCloneSourceToast,
  drawableBecameHidden,
  snapshotRasterLayerGeometry,
} from './gesturePolicies';

// Clone, Blur / Sharpen, Smudge and Liquify strokes: their per-frame flush, async tile save and session machines.
// ─────────────────────────────────────────────────────────────────────────────
// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Frame flush and async tile save — Coalesced pointer samples, the GPU clone, async tile commits, and the smudge and convolve flushes.
//   2. Raster session lifecycle        — Lifecycle grammar, shared settlement, and phase ports preserve pointer, ref, and history ordering.
//   3. Concrete raster machines        — Clone, convolve, smudge, and liquify keep distinct readback, preview, footprint, and history rules.
// Search for "── N." to jump. Moved out of useCanvasInteraction.ts (docs/adr/2105-the-giant-canvas-and-menu-files-are-split-into-named-parts.md); only that hook and tests import it.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Frame flush and async tile save ───────────────────────────────────────

interface CoalescedDocSample {
  readonly docPoint: LocalPoint;
  readonly pressure: number;
}

export interface PendingAsyncTileCommit {
  settleSync: () => void;
  cancel: () => void;
}

export interface PaintFrameFlushPort {
  readonly dirtyRef: MutableRefObject<boolean>;
  readonly schedulePaintFrameFlush?: (flush: () => void) => void;
  readonly presentPaintFrameNow?: () => void;
  readonly pendingAsyncCommitRef: MutableRefObject<PendingAsyncTileCommit | null>;
}

function rasterFrameFlush(
  portRef: MutableRefObject<PaintFrameFlushPort> | undefined,
  isActive: () => boolean,
): RasterFrameFlush | null {
  if (!portRef) return null;
  const port = portRef.current;
  return {
    flushedOnce: false,
    pendingFrameFlush: false,
    dirtyRef: port.dirtyRef,
    scheduleFrameFlush: port.schedulePaintFrameFlush,
    presentNow: port.presentPaintFrameNow,
    pendingAsyncCommitRef: port.pendingAsyncCommitRef,
    isActive,
  };
}

function scheduleRasterFrame(
  flush: RasterFrameFlush | null | undefined,
  layerId: string,
  forceSync: boolean,
  run: () => void,
): boolean {
  if (!flush || forceSync || !flush.flushedOnce || !flush.scheduleFrameFlush) return false;
  if (!flush.pendingFrameFlush) {
    flush.pendingFrameFlush = true;
    const queuedIn = useEditorStore.getState().document;
    flush.scheduleFrameFlush(() => {
      flush.pendingFrameFlush = false;
      if (!flush.isActive() || drawableBecameHidden(queuedIn, layerId)) return;
      run();
    });
  }
  return true;
}

function completeRasterFrameFlush(
  flush: RasterFrameFlush | null | undefined,
  wasFlushedOnce: boolean,
  presentAfter: boolean,
): void {
  if (!flush) return;
  flush.flushedOnce = true;
  if (presentAfter && wasFlushedOnce) flush.presentNow?.();
}

export const coalescedDocSamples = new WeakMap<PointerEvent<HTMLElement>, readonly CoalescedDocSample[]>();
const GPU_CLONE_VISIBLE_SENTINEL = new Uint8Array([0, 0, 0, 255]);
const GPU_CLONE_EMPTY_SENTINEL = new Uint8Array(4);

export function populateCoalescedDocSamples(
  event: PointerEvent<HTMLElement>,
  getLocalPoint: (clientX: number, clientY: number) => LocalPoint,
  screenToDocument: (point: LocalPoint) => LocalPoint,
): void {
  const nativeEvent = (event as { nativeEvent?: globalThis.PointerEvent }).nativeEvent
    ?? (event as unknown as { getCoalescedEvents?: () => globalThis.PointerEvent[] });
  if (typeof nativeEvent?.getCoalescedEvents !== 'function') {
    return;
  }
  const events = nativeEvent.getCoalescedEvents();
  if (!events || events.length <= 1) {
    return;
  }
  const samples: CoalescedDocSample[] = [];
  for (let i = 0; i < events.length; i += 1) {
    const item = events[i]!;
    samples.push({
      docPoint: screenToDocument(getLocalPoint(item.clientX, item.clientY)),
      pressure: pointerPressure({
        pointerType: event.pointerType,
        pressure: item.pressure,
      }),
    });
  }
  coalescedDocSamples.set(event, samples);
}

/** `merged`: the document whose picture the stroke copies from, or null for the layer it paints on. */
function tryPrepareGpuCloneSource(
  currentDocument: EditorDocument,
  target: DrawableTarget,
  merged: EditorDocument | null,
): ExportPixelBuffer | null {
  if (
    target.layer.quad
    || (currentDocument.selection && selectionClipTexelShift({ ...target.layer, offset: target.offset }, target.width, target.height) === null)
  ) {
    return null;
  }
  const bridge = useEditorStore.getState().resourceBridge;
  if (!bridge?.applyGpuCloneDabs) {
    return null;
  }
  if (merged && !bridge.stageCloneMergedSource?.(merged)) {
    return null;
  }
  return {
    width: merged?.width ?? target.width,
    height: merged?.height ?? target.height,
    data: GPU_CLONE_EMPTY_SENTINEL,
  };
}

function flushGpuCloneSession(
  session: CloneSession,
  target: DrawableTarget,
  opacity: number,
  forceSync = false,
  presentAfter = forceSync,
): boolean {
  const gpu = session.gpuClone;
  if (!gpu) {
    return false;
  }
  if (!forceSync && gpu.flushedOnce && gpu.scheduleFrameFlush) {
    if (!gpu.pendingFrameFlush) {
      gpu.pendingFrameFlush = true;
      const queuedIn = useEditorStore.getState().document;
      gpu.scheduleFrameFlush(() => {
        gpu.pendingFrameFlush = false;
        if (!gpu.isActive() || drawableBecameHidden(queuedIn, session.layerId)) return;
        flushGpuCloneSession(session, target, opacity, true, false);
      });
    }
    return true;
  }
  gpu.pendingFrameFlush = false;
  const wasFlushedOnce = gpu.flushedOnce;
  const bridge = useEditorStore.getState().resourceBridge;
  if (!bridge?.applyGpuCloneDabs) {
    return false;
  }
  const rect = combinedPendingStrokeDirtyRect([session.stroke]);
  const dabs = consumePendingStrokeDabs([session.stroke]);
  if (!rect || dabs.length === 0) {
    session.outputPixels = strokeHasCoverage(session.stroke) ? GPU_CLONE_VISIBLE_SENTINEL : GPU_CLONE_EMPTY_SENTINEL;
    if (presentAfter && wasFlushedOnce) {
      gpu.presentNow?.();
    }
    return true;
  }
  const applied = bridge.applyGpuCloneDabs(
    target.layer.id,
    session.backupId,
    gpu.strokeKey,
    target.width,
    target.height,
    rect,
    dabs,
    !wasFlushedOnce,
    opacity,
    gpu.sampleMerged,
    session.sampleOffset,
    session.layerGeometry,
    strokeSelectionClip([session.stroke]),
  );
  if (!applied) {
    return false;
  }
  gpu.flushedOnce = true;
  clearPendingStrokeBounds([session.stroke]);
  gpu.dirtyRef.current = true;
  session.outputPixels = strokeHasCoverage(session.stroke) ? GPU_CLONE_VISIBLE_SENTINEL : GPU_CLONE_EMPTY_SENTINEL;
  if (presentAfter && wasFlushedOnce) {
    gpu.presentNow?.();
  }
  return true;
}

/**
 * One GPU Clone frame. A refusal retires the GPU path for the rest of the gesture:
 * the refused flush already drained its dabs, so the float coverage can no longer
 * be trusted and the scoped CPU frame (cumulative rect over the backup) takes over.
 */
function tryGpuCloneFrame(session: CloneSession, target: DrawableTarget, opacity: number, forceSync = false): boolean {
  if (!session.gpuClone) return false;
  if (flushGpuCloneSession(session, target, opacity, forceSync)) return true;
  session.gpuClone = null;
  session.needsCumulativeFlush = true;
  return false;
}

/**
 * Tile cells a GPU stroke may have changed. Its upsampled float coverage reaches up to
 * GPU_COVERAGE_BLEED_PX past the exact CPU footprint, so a cell is kept when coverage
 * lies within that distance of it, and kept whole: tightening to the CPU footprint
 * would drop exactly the texels the GPU pass bled into.
 */
export function tileRectsNearCoverage(
  rects: readonly TileCaptureRect[],
  coverage: Parameters<typeof filterTileRectsByCoverage>[1],
  width: number,
  height: number,
): TileCaptureRect[] {
  return rects.filter((rect) => {
    const x = Math.max(0, rect.x - GPU_COVERAGE_BLEED_PX);
    const y = Math.max(0, rect.y - GPU_COVERAGE_BLEED_PX);
    const right = Math.min(width, rect.x + rect.width + GPU_COVERAGE_BLEED_PX);
    const bottom = Math.min(height, rect.y + rect.height + GPU_COVERAGE_BLEED_PX);
    return filterTileRectsByCoverage([{ x, y, width: right - x, height: bottom - y }], coverage, width).length > 0;
  });
}

const ASYNC_TILE_COMMIT_MIN_AREA = 1_000_000;
const ASYNC_TILE_COMMIT_MIN_DRAWABLE_PIXELS = 4_000_000;

/** Reads a stroke's Undo tiles late, without holding the pointer up. When it returns true it owns the backup. */
export function tryScheduleAsyncLayerTileCommit<Witness>(
  pendingRef: MutableRefObject<PendingAsyncTileCommit | null>,
  target: DrawableTarget,
  backupId: string,
  rects: readonly TileCaptureRect[],
  label: string,
  commitRegionTileCommand: (
    label: string,
    target: DrawableTarget,
    diff: RegionTileDiff,
    options?: CompletedResourceCommandOptions,
  ) => Witness,
  options: CompletedResourceCommandOptions | undefined,
  onBeforeStart?: () => void,
  onSettled?: (witness: Witness | DocumentCommitWitness | null) => void,
): boolean {
  if (
    target.kind !== 'layer'
    || rects.length === 0
    || (target.width * target.height < ASYNC_TILE_COMMIT_MIN_DRAWABLE_PIXELS && tileRectsArea(rects) < ASYNC_TILE_COMMIT_MIN_AREA)
    || !regionTilesAreCheaper(rects, target.width, target.height)
  ) {
    return false;
  }
  const store = useEditorStore.getState();
  const bridge = store.resourceBridge;
  if (!bridge?.beginCaptureDrawableTilePairAsync || !bridge.restoreDrawableTilesChecked) {
    return false;
  }
  pendingRef.current?.settleSync();
  const expectedDocumentId = useEditorStore.getState().document?.id ?? null;
  const capture = bridge.beginCaptureDrawableTilePairAsync(
    target.layer.id,
    'layer',
    backupId,
    target.layer.id,
    rects,
    { preferHalfFloat: true },
  );
  if (!capture) {
    return false;
  }
  onBeforeStart?.();
  const settleUnchanged = () => {
    bridge.disposeBackup(backupId);
    onSettled?.(null);
  };
  let timer: ReturnType<typeof setTimeout> | null = null;
  let done = false;
  let unregisterFromStore: (() => void) | null = null;
  const finishNow = () => {
    if (done) return;
    done = true;
    unregisterFromStore?.();
    unregisterFromStore = null;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (pendingRef.current === entry) {
      pendingRef.current = null;
    }
    const currentDocumentId = useEditorStore.getState().document?.id ?? null;
    if (expectedDocumentId !== null && currentDocumentId !== expectedDocumentId) {
      capture.cancel();
      settleUnchanged();
      return;
    }
    const readNow = { captureTiles: (sourceId: string, tiles: readonly TileCaptureRect[]) => (
      bridge.captureDrawableTiles?.(target.layer.id, 'layer', sourceId, tiles, { preferHalfFloat: true }) ?? []
    ) };
    const planFrom = (ports: RegionTileCapturePorts) => (
      planRegionTileHistoryFromRects(ports, backupId, target.layer.id, rects, target.width, target.height)
    );
    let plan = planFrom({ ...readNow, captureTilePair: () => capture.finishSync() });
    // The stroke is on the photo, so History must list it: a late read that failed is made again, now.
    if (plan.status === 'unavailable') plan = planFrom(readNow);
    if (plan.status === 'no-op') {
      settleUnchanged();
      return;
    }
    if (plan.status === 'tiles') {
      const witness = commitRegionTileCommand(label, target, plan.diff, options);
      bridge.disposeBackup(backupId);
      onSettled?.(witness);
      return;
    }
    const finalId = createId('stroke-final');
    const restore = (sourceId: string) => restoreDrawableTarget(useEditorStore.getState().resourceBridge, target, sourceId);
    const witness = useEditorStore.getState().commitCompletedResourceCommand(
      label,
      redoFromCopy(() => copyDrawableTarget(bridge, target, finalId), () => restore(finalId)),
      () => restore(backupId),
      [finalId, backupId],
      fullLayerHistoryBytes(target.width, target.height),
      options,
    );
    onSettled?.(witness);
  };
  const cancel = () => {
    if (done) return;
    done = true;
    unregisterFromStore?.();
    unregisterFromStore = null;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (pendingRef.current === entry) {
      pendingRef.current = null;
    }
    capture.cancel();
    settleUnchanged();
  };
  const poll = () => {
    timer = null;
    if (done) return;
    if (capture.pollReady()) {
      finishNow();
    } else {
      timer = setTimeout(poll, 2);
    }
  };
  const entry: PendingAsyncTileCommit = { settleSync: finishNow, cancel };
  pendingRef.current = entry;
  unregisterFromStore = registerPendingRasterCommit(finishNow);
  timer = setTimeout(poll, 2);
  return true;
}

function tryScheduleCloneAsyncCommit(
  ports: CloneFinishPorts,
  session: CloneSession,
  target: DrawableTarget,
  rects: readonly TileCaptureRect[] | null,
  label: string,
): boolean {
  const pendingRef = (session.gpuClone ?? session.frameFlush)?.pendingAsyncCommitRef;
  if (!pendingRef || !rects) {
    return false;
  }
  return tryScheduleAsyncLayerTileCommit(
    pendingRef as MutableRefObject<PendingAsyncTileCommit | null>,
    target,
    session.backupId,
    rects,
    label,
    ports.commitRegionTileCommand,
    { consumesFreshCanvas: true },
  );
}

function isDisplayLost(compositorRef: MutableRefObject<Compositor | null> | undefined): boolean {
  return Boolean(compositorRef && (!compositorRef.current || compositorRef.current.isContextLost?.() === true));
}

function createStrokeSourceGuarded<T>(
  compositor: Compositor,
  backupId: string,
  showToast: ShowNotification | undefined,
  create: () => T,
): { readonly ok: true; readonly value: T } | { readonly ok: false } {
  if (compositor.isContextLost?.() === true) {
    useEditorStore.getState().resourceBridge?.disposeBackup(backupId);
    showToast?.(paintStrokeCopy.displayUnavailable, 'info');
    return { ok: false };
  }
  try {
    return { ok: true, value: create() };
  } catch (error) {
    useEditorStore.getState().resourceBridge?.disposeBackup(backupId);
    if (compositor.isContextLost?.() !== true) throw error;
    showToast?.(paintStrokeCopy.displayUnavailable, 'info');
    return { ok: false };
  }
}

function flushSmudgeSession(
  session: SmudgeSession,
  target: DrawableTarget,
  applyImageReplaceScoped: ApplyImageReplaceScopedPort,
  forceSync = false,
  presentAfter = forceSync,
  compositorRef?: MutableRefObject<Compositor | null>,
): void {
  if (isDisplayLost(compositorRef)) return;
  const flush = session.frameFlush;
  if (flush && !forceSync && flush.flushedOnce && flush.scheduleFrameFlush) {
    if (!flush.pendingFrameFlush) {
      flush.pendingFrameFlush = true;
      const queuedIn = useEditorStore.getState().document;
      flush.scheduleFrameFlush(() => {
        flush.pendingFrameFlush = false;
        if (!flush.isActive() || drawableBecameHidden(queuedIn, session.layerId)) return;
        flushSmudgeSession(session, target, applyImageReplaceScoped, true, false, compositorRef);
      });
    }
    return;
  }
  if (flush) flush.pendingFrameFlush = false;
  if (isDisplayLost(compositorRef)) return;
  const pending = consumeSmudgePendingRegion(session.stroke);
  if (!pending) return;
  const wasFlushedOnce = flush?.flushedOnce ?? false;
  if (!applyImageReplaceScoped(target, session.backupId, pending.rect, pending.pixels)) {
    session.wholeDrawableRewrite = true;
    if (pending.pixels.byteLength !== target.width * target.height * 4) {
      const full = materializeSmudgePixels(session.stroke);
      applyImageReplaceScoped(target, session.backupId, { x: 0, y: 0, w: target.width, h: target.height }, full);
    }
  }
  if (flush) {
    flush.flushedOnce = true;
    if (presentAfter && wasFlushedOnce) {
      flush.presentNow?.();
    }
  }
}

function tryScheduleSmudgeAsyncCommit(
  ports: SmudgeFinishPorts,
  session: SmudgeSession,
  target: DrawableTarget,
  dirtyRect: PixelRegionRect,
  label: string,
): boolean {
  const pendingRef = session.frameFlush?.pendingAsyncCommitRef;
  if (!pendingRef) return false;
  const rects = smudgeStrokeTouchedTileRects(session.stroke) ?? regionTileRects(dirtyRect, target.width, target.height);
  return tryScheduleAsyncLayerTileCommit(
    pendingRef as MutableRefObject<PendingAsyncTileCommit | null>,
    target,
    session.backupId,
    rects,
    label,
    ports.commitRegionTileCommand,
    { consumesFreshCanvas: true },
  );
}

interface GpuConvolveState {
  readonly strokeKey: string;
  readonly effect: Extract<PaintCoverageEffect, { type: 'convolve' }>;
  flushedOnce: boolean;
  usedGpu: boolean;
  retired: boolean;
  needsCumulativeFallback: boolean;
  readonly readWholeFallback?: () => ExportPixelBuffer | null;
}

const gpuConvolveSessions = new WeakMap<ConvolveSession, GpuConvolveState>();

function canUseGpuConvolve(currentDocument: EditorDocument, target: DrawableTarget): boolean {
  return !target.layer.quad
    && (!currentDocument.selection || selectionClipTexelShift({ ...target.layer, offset: target.offset }, target.width, target.height) !== null)
    && Boolean(useEditorStore.getState().resourceBridge?.applyGpuBrushDabs);
}

function isGpuConvolveActive(session: ConvolveSession): boolean {
  const gpu = gpuConvolveSessions.get(session);
  return Boolean(gpu && !gpu.retired);
}

function convolveBrushOptions(options: BrushOptions, deferCpuRaster: boolean): BrushOptions {
  return deferCpuRaster ? { ...options, deferCpuRaster: true } : options;
}

function attachGpuConvolveSession(
  session: ConvolveSession,
  strokeKey: string,
  mode: ConvolveSession['mode'],
  kernel: ConvolveSession['kernel'],
  readWholeFallback?: () => ExportPixelBuffer | null,
): void {
  gpuConvolveSessions.set(session, {
    strokeKey,
    effect: { type: 'convolve', mode, ...kernel },
    flushedOnce: false,
    usedGpu: false,
    retired: false,
    needsCumulativeFallback: false,
    readWholeFallback,
  });
}

function convolveFallbackRect(session: ConvolveSession, padBleed: boolean): PixelRegionRect | null {
  const dirty = strokeDirtyRect(session.stroke);
  if (!dirty) return null;
  if (!padBleed) return dirty;
  const x0 = Math.max(0, dirty.x - GPU_COVERAGE_BLEED_PX);
  const y0 = Math.max(0, dirty.y - GPU_COVERAGE_BLEED_PX);
  const x1 = Math.min(session.width, dirty.x + dirty.w + GPU_COVERAGE_BLEED_PX);
  const y1 = Math.min(session.height, dirty.y + dirty.h + GPU_COVERAGE_BLEED_PX);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/**
 * Uploads one Blur/Sharpen frame: GPU dabs via `applyGpuBrushDabs` when eligible,
 * otherwise the pixels whose coverage changed since the previous frame convolved
 * on the CPU from the stroke-start source and written in replace mode. A pixel's
 * result depends only on that source and its own coverage, and coverage changes
 * only inside the stroke's pending rect, so every pixel outside it still holds a
 * correct earlier frame. Samples inside one display frame coalesce through
 * `frameFlush`, as Smudge's do; `forceSync` settles them now.
 */
function flushConvolveSession(
  session: ConvolveSession,
  target: DrawableTarget,
  applyImageReplaceScoped: ApplyImageReplaceScopedPort,
  opacity: number,
  forceSync = false,
  presentAfter = forceSync,
  compositorRef?: MutableRefObject<Compositor | null>,
  steadyHost?: SteadyStrokeHost,
): void {
  if (isDisplayLost(compositorRef)) return;
  if (steadyHost?.isConvolveSteadyPending(session)) return;
  const clampedOpacity = Math.min(1, Math.max(0, opacity));
  const flush = session.frameFlush;
  if (flush && !forceSync && flush.flushedOnce && flush.scheduleFrameFlush) {
    if (!flush.pendingFrameFlush) {
      flush.pendingFrameFlush = true;
      const queuedIn = useEditorStore.getState().document;
      flush.scheduleFrameFlush(() => {
        flush.pendingFrameFlush = false;
        if (!flush.isActive() || drawableBecameHidden(queuedIn, session.layerId)) return;
        flushConvolveSession(session, target, applyImageReplaceScoped, clampedOpacity, true, false, compositorRef, steadyHost);
      });
    }
    return;
  }
  if (flush) flush.pendingFrameFlush = false;
  if (isDisplayLost(compositorRef)) return;
  const wasFlushedOnce = flush?.flushedOnce ?? false;
  const gpu = gpuConvolveSessions.get(session);
  if (gpu && !gpu.retired) {
    const rect = combinedPendingStrokeDirtyRect([session.stroke]);
    const dabs = consumePendingStrokeDabs([session.stroke]);
    if (!rect) {
      completeRasterFrameFlush(flush, wasFlushedOnce, presentAfter);
      return;
    }
    const bridge = useEditorStore.getState().resourceBridge;
    const applied = dabs.length > 0 && Boolean(bridge?.applyGpuBrushDabs?.(
      target.layer.id,
      'layer',
      session.backupId,
      gpu.strokeKey,
      target.width,
      target.height,
      rect,
      dabs,
      !gpu.flushedOnce,
      [0, 0, 0, 1],
      clampedOpacity,
      false,
      'normal',
      gpu.effect,
      strokeSelectionClip([session.stroke]),
    ));
    if (applied) {
      gpu.flushedOnce = true;
      gpu.usedGpu = true;
      clearPendingStrokeBounds([session.stroke]);
      if (flush) flush.dirtyRef.current = true;
      completeRasterFrameFlush(flush, wasFlushedOnce, presentAfter);
      return;
    }
    // GPU refused (evaluator not loaded yet, context lost, or selection upload refused):
    // retire GPU for the rest of this gesture and re-evaluate the cumulative stroke on CPU.
    gpu.retired = true;
    gpu.needsCumulativeFallback = true;
    if (!session.sourceSnapshot && session.sourcePixels.data.length === 0 && gpu.readWholeFallback) {
      const pixels = gpu.readWholeFallback();
      if (pixels && pixels.width === target.width && pixels.height === target.height) {
        session.sourcePixels = pixels;
      }
    }
  }
  if (steadyHost?.ensureConvolveEdgeKeepCovered(session)) {
    completeRasterFrameFlush(flush, wasFlushedOnce, presentAfter);
    return;
  }
  const rect = gpu?.needsCumulativeFallback
    ? convolveFallbackRect(session, gpu.usedGpu)
    : strokePendingDirtyRect(session.stroke);
  if (gpu) gpu.needsCumulativeFallback = false;
  clearPendingStrokeBounds([session.stroke]);
  if (!rect) return;
  if (!session.sourceSnapshot && session.sourcePixels.data.length === 0) return;
  uploadConvolveCpuRect(session, target, rect, applyImageReplaceScoped, clampedOpacity, recordWrittenTiles);
  completeRasterFrameFlush(flush, wasFlushedOnce, presentAfter);
}

function recordWrittenTiles(writtenTiles: Set<number>, width: number, rect: PixelRegionRect): void {
  const size = RASTER_HISTORY_TILE_SIZE;
  const tilesX = Math.ceil(width / size);
  const tx1 = Math.floor((rect.x + rect.w - 1) / size);
  const ty1 = Math.floor((rect.y + rect.h - 1) / size);
  for (let ty = Math.floor(rect.y / size); ty <= ty1; ty += 1) {
    for (let tx = Math.floor(rect.x / size); tx <= tx1; tx += 1) writtenTiles.add(ty * tilesX + tx);
  }
}

/** The recorded tiles in grid order, or null when a gesture wrote none. */
function writtenTileRects(writtenTiles: ReadonlySet<number>, width: number, height: number): TileCaptureRect[] | null {
  if (writtenTiles.size === 0) return null;
  const size = RASTER_HISTORY_TILE_SIZE;
  const tilesX = Math.ceil(width / size);
  return [...writtenTiles].sort((a, b) => a - b).map((key) => {
    const x = (key % tilesX) * size;
    const y = Math.floor(key / tilesX) * size;
    return { x, y, width: Math.min(size, width - x), height: Math.min(size, height - y) };
  });
}

/** The history tiles a Blur/Sharpen gesture wrote, in grid order, or null when it wrote none. */
function convolveWrittenTileRects(session: ConvolveSession): TileCaptureRect[] | null {
  const gpu = gpuConvolveSessions.get(session);
  if (gpu?.usedGpu && !gpu.retired) {
    const tight = combinedStrokeTightTileRects([session.stroke]);
    if (tight) return tight.length > 0 ? tight : null;
    const dirty = strokeDirtyRect(session.stroke);
    if (!dirty) return null;
    const near = tileRectsNearCoverage(
      tileRectsForDirtyRect(dirty, session.width, session.height),
      strokeCoverageSource(session.stroke),
      session.width,
      session.height,
    );
    return near.length > 0 ? near : null;
  }
  return writtenTileRects(session.writtenTiles, session.width, session.height);
}

function tryScheduleConvolveAsyncCommit(
  ports: ConvolveFinishPorts,
  session: ConvolveSession,
  target: DrawableTarget,
  rects: readonly TileCaptureRect[],
  label: string,
): boolean {
  const pendingRef = session.frameFlush?.pendingAsyncCommitRef;
  if (!pendingRef) return false;
  return tryScheduleAsyncLayerTileCommit(
    pendingRef as MutableRefObject<PendingAsyncTileCommit | null>,
    target,
    session.backupId,
    rects,
    label,
    ports.commitRegionTileCommand,
    { consumesFreshCanvas: true },
  );
}

export function brushOptionsForRasterEffect(toolOptions: EditorState['toolOptions']): BrushOptions {
  return {
    size: toolOptions.brushSize,
    hardness: toolOptions.brushHardness,
    opacity: toolOptions.brushOpacity,
    flow: toolOptions.brushFlow,
    spacing: toolOptions.brushSpacing,
    kind: 'brush',
  };
}

// ── 2. Raster session lifecycle ──────────────────────────────────────────────

interface LayerSessionIdentity {
  readonly pointerId: number;
  readonly layerId: string;
  readonly backupId: string;
  readonly width: number;
  readonly height: number;
  readonly sourceSnapshot?: { dispose(): void } | null;
  smoother?: StrokeSmoother;
  lastRaw?: BrushSample;
  axisLock?: StrokeAxisLock | null;
  straightSegment?: boolean;
}

/**
 * Shift's level-or-upright lock for the samples of one pointer event, for every stroke tool.
 * A Shift-click line runs straight to the clicked point, so it is never locked to an axis.
 */
export function strokeAxisLocker(
  session: { axisLock?: StrokeAxisLock | null; readonly straightSegment?: boolean },
  shiftKey: boolean,
  from: () => LocalPoint,
) {
  const { zoom } = useEditorStore.getState().viewport;
  const held = shiftKey && !session.straightSegment;
  return (point: LocalPoint): LocalPoint => strokeAxisPoint(session, point, held, zoom, from);
}

type LayerSessionFinishPlan =
  | Readonly<{ kind: 'discard' }>
  /** A late read holds the backup and lists the stroke. */
  | Readonly<{ kind: 'scheduled' }>
  | Readonly<{
      kind: 'history';
      label: string;
      finalIdPrefix: string;
      plan: RegionTileHistoryPlan;
      options: CompletedResourceCommandOptions | undefined;
    }>;

type LayerSessionBeginPlan<Session extends LayerSessionIdentity> =
  | null
  | Readonly<{ kind: 'handled'; result: boolean }>
  | Readonly<{
      kind: 'session';
      session: Session;
      target: DrawableTarget;
      apply: () => void;
      afterApply?: () => void;
    }>;

interface LayerSessionSettlementPorts {
  readonly copyTarget: (target: DrawableTarget, backupId: string) => void;
  readonly restoreTarget: (target: DrawableTarget, backupId: string) => void;
  readonly commitRegionTileCommand?: (label: string, target: DrawableTarget, diff: RegionTileDiff, options?: CompletedResourceCommandOptions) => void;
  readonly commitCompletedResourceCommand: EditorState['commitCompletedResourceCommand'];
}

type LayerSessionMotion<
  Session extends LayerSessionIdentity,
  FramePorts,
  ContinuePorts extends FramePorts,
> =
  | Readonly<{
      kind: 'smoothed';
      smoothing: (ports: ContinuePorts) => number;
      applySample: (ports: FramePorts, session: Session, target: DrawableTarget, sample: BrushSample) => void;
    }>
  | Readonly<{
      kind: 'direct';
      advance: (ports: ContinuePorts, session: Session, target: DrawableTarget, layerPoint: LocalPoint) => void;
    }>;

interface LayerSessionMachineDefinition<
  Session extends LayerSessionIdentity,
  BeginArguments extends readonly unknown[],
  BeginPorts,
  FramePorts,
  ContinuePorts extends FramePorts,
  FinishPorts extends FramePorts & LayerSessionSettlementPorts,
> {
  readonly publishPoint: 'before-initial-apply' | 'after-initial-apply';
  readonly continueExtent: 'identity' | 'identity-and-size';
  readonly prepareBegin: (
    ports: BeginPorts,
    sessionRef: MutableRefObject<Session | null>,
    getTarget: () => DrawableTarget | null,
    event: PointerEvent<HTMLElement>,
    docPoint: LocalPoint,
    ...args: BeginArguments
  ) => LayerSessionBeginPlan<Session>;
  readonly motion: LayerSessionMotion<Session, FramePorts, ContinuePorts>;
  readonly planFinish: (
    ports: FinishPorts,
    session: Session,
    target: DrawableTarget,
  ) => LayerSessionFinishPlan;
}

export function discardUnchangedFullDrawable(
  target: DrawableTarget,
  backupId: string,
  within?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null,
): boolean {
  const bridge = useEditorStore.getState().resourceBridge;
  if (!bridge?.captureDrawableTiles) return false;
  const options = target.kind === 'layer' ? { preferHalfFloat: true } : undefined;
  // A locked cut-out may stay clear for a hundred tiles before its first change, too many to read back one by one:
  // the graphics card compares them all at once.
  const area = target.layer.transparencyLocked && rectOnImage(within ?? { x: 0, y: 0, w: target.width, h: target.height }, target);
  const differs = area ? bridge.beginSelectionEditDifference?.(target.layer.id, target.kind, backupId, area)?.finishSync() ?? null : null;
  const unchanged = differs === null ? drawableMatchesBackup({
    captureTiles: (sourceId, rects) => bridge.captureDrawableTiles!(target.layer.id, target.kind, sourceId, rects, options),
    captureTilePair: bridge.captureDrawableTilePair
      ? (beforeId, afterId, rects) => bridge.captureDrawableTilePair!(target.layer.id, target.kind, beforeId, afterId, rects, options)
      : undefined,
  }, backupId, target.layer.id, target.width, target.height, within) : !differs;
  if (unchanged) bridge.disposeBackup(backupId);
  return unchanged;
}

/**
 * The shared synchronous lifecycle for the four layer-backed raster gesture
 * machines. Tool-specific readback, preview, footprint, and labels stay in
 * explicit parameters; ref publication and history settlement live here so a
 * lifecycle fix lands once instead of being copied into four handlers.
 */
function createLayerSessionMachine<
  Session extends LayerSessionIdentity,
  BeginArguments extends readonly unknown[],
  BeginPorts,
  FramePorts,
  ContinuePorts extends FramePorts,
  FinishPorts extends FramePorts & LayerSessionSettlementPorts,
>(definition: LayerSessionMachineDefinition<Session, BeginArguments, BeginPorts, FramePorts, ContinuePorts, FinishPorts>) {
  const matchesIdentity = (session: Session, target: DrawableTarget, pointerId: number): boolean => (
    target.kind === 'layer'
    && session.pointerId === pointerId
    && session.layerId === target.layer.id
  );

  const settle = (
    sessionRef: MutableRefObject<Session | null>,
    ports: FinishPorts,
    session: Session,
    target: DrawableTarget,
    plan: LayerSessionFinishPlan,
  ): void => {
    if (plan.kind === 'scheduled') {
      sessionRef.current = null;
      return;
    }
    if (plan.kind === 'discard' || plan.plan.status === 'no-op') {
      if (plan.kind === 'discard' && (session as { wholeDrawableRewrite?: boolean }).wholeDrawableRewrite) {
        ports.restoreTarget(target, session.backupId);
      }
      useEditorStore.getState().resourceBridge?.disposeBackup(session.backupId);
      sessionRef.current = null;
      return;
    }

    if (plan.plan.status === 'tiles') {
      if (!ports.commitRegionTileCommand) throw new Error('Tile history settlement requires a tile commit port.');
      sessionRef.current = null;
      ports.commitRegionTileCommand(plan.label, target, plan.plan.diff, plan.options);
      useEditorStore.getState().resourceBridge?.disposeBackup(session.backupId);
      return;
    }

    if (discardUnchangedFullDrawable(target, session.backupId)) {
      sessionRef.current = null;
      return;
    }
    const finalId = createId(plan.finalIdPrefix);
    const restoreTarget = ports.restoreTarget;
    const redo = redoFromCopy(() => ports.copyTarget(target, finalId), () => restoreTarget(target, finalId));
    const backupId = session.backupId;
    ports.commitCompletedResourceCommand(
      plan.label,
      redo,
      () => restoreTarget(target, backupId),
      [finalId, backupId],
      fullLayerHistoryBytes(target.width, target.height),
      plan.options,
    );
    sessionRef.current = null;
  };

  const begin = (
    sessionRef: MutableRefObject<Session | null>,
    getTarget: () => DrawableTarget | null,
    ports: BeginPorts,
    event: PointerEvent<HTMLElement>,
    docPoint: LocalPoint,
    ...args: BeginArguments
  ): boolean => {
    const plan = definition.prepareBegin(ports, sessionRef, getTarget, event, docPoint, ...args);
    if (!plan) return false;
    if (plan.kind === 'handled') return plan.result;

    if (definition.publishPoint === 'before-initial-apply') {
      sessionRef.current = plan.session;
    }
    plan.apply();
    if (definition.publishPoint === 'after-initial-apply') {
      sessionRef.current = plan.session;
    }
    plan.afterApply?.();
    return true;
  };

  const continueSession = (
    sessionRef: MutableRefObject<Session | null>,
    getTarget: () => DrawableTarget | null,
    ports: ContinuePorts,
    event: PointerEvent<HTMLElement>,
    docPoint: LocalPoint,
  ): boolean => {
    const session = sessionRef.current;
    const target = getTarget();
    if (!session || !target || !matchesIdentity(session, target, event.pointerId)
      || (definition.continueExtent === 'identity-and-size'
        && (target.width !== session.width || target.height !== session.height))) return false;

    if (definition.motion.kind === 'direct') {
      definition.motion.advance(ports, session, target, documentToSourcePoint(target.layer, docPoint));
      return true;
    }

    const { lastRaw } = session;
    if (!session.smoother || !lastRaw) throw new Error('Smoothed session state is unavailable.');
    const lockedPoint = strokeAxisLocker(session, event.shiftKey, () => sourceToDocumentPoint(target.layer, lastRaw));
    const coalesced = coalescedDocSamples.get(event);
    if (coalesced && coalesced.length > 1) {
      const smoothing = definition.motion.smoothing(ports);
      let previousRaw = lastRaw;
      for (let i = 0; i < coalesced.length; i += 1) {
        const item = coalesced[i]!;
        const pt = documentToSourcePoint(target.layer, lockedPoint(item.docPoint));
        const itemRaw: BrushSample = { x: pt.x, y: pt.y, pressure: item.pressure };
        const smoothed = smoothPath(session.smoother, previousRaw, itemRaw, smoothing);
        previousRaw = itemRaw;
        session.lastRaw = itemRaw;
        for (const sample of smoothed) definition.motion.applySample(ports, session, target, sample);
      }
      return true;
    }
    const layerPoint = documentToSourcePoint(target.layer, lockedPoint(docPoint));
    const raw: BrushSample = { x: layerPoint.x, y: layerPoint.y, pressure: pointerPressure(event) };
    const smoothed = smoothPath(session.smoother, lastRaw, raw, definition.motion.smoothing(ports));
    session.lastRaw = raw;
    for (const sample of smoothed) definition.motion.applySample(ports, session, target, sample);
    return true;
  };

  const finish = (
    sessionRef: MutableRefObject<Session | null>,
    getTarget: () => DrawableTarget | null,
    ports: FinishPorts,
    pointerId: number,
  ): boolean => {
    const session = sessionRef.current;
    const target = getTarget();
    if (!session || session.pointerId !== pointerId) return false;
    if (!target || !matchesIdentity(session, target, pointerId)) {
      const bridge = useEditorStore.getState().resourceBridge;
      bridge?.restoreLayer(session.backupId, session.layerId);
      session.sourceSnapshot?.dispose();
      bridge?.disposeBackup(session.backupId);
      sessionRef.current = null;
      return true;
    }

    if (definition.motion.kind === 'smoothed') {
      if (!session.smoother || !session.lastRaw) throw new Error('Smoothed session state is unavailable.');
      const trailing = flushSmoother(session.smoother, session.lastRaw);
      if (trailing) definition.motion.applySample(ports, session, target, trailing);
    }
    const plan = definition.planFinish(ports, session, target);
    settle(sessionRef, ports, session, target, plan);
    return false;
  };

  return { begin, continue: continueSession, finish } as const;
}

type CopyTargetPort = (target: DrawableTarget, backupId: string) => void;
type RestoreTargetPort = (target: DrawableTarget, backupId: string) => void;
type ApplyImagePort = (
  target: DrawableTarget,
  pixels: Uint8Array,
  opacity: number,
  replace?: boolean,
  paintEncoding?: PaintImageEncoding,
) => void;
type ApplyImageReplaceScopedPort = (
  target: DrawableTarget,
  sourceId: string,
  rect: PixelRegionRect | null,
  pixels: Uint8Array,
) => boolean;
type PlanTileHistoryPort = (
  target: DrawableTarget,
  beforeSourceId: string,
  rects: readonly TileCaptureRect[],
) => RegionTileHistoryPlan;
type ApplyLiquifyPathPort = (session: LiquifySession, from: LocalPoint, to: LocalPoint) => LiquifyDirtyRegion | null;
/** Composites one rect-packed sub-image over `sourceId`; see `applyImageRegion`. */
type ApplyImageRegionPort = (
  target: DrawableTarget,
  sourceId: string,
  rect: PixelRegionRect,
  pixels: Uint8Array,
  opacity: number,
  replace?: boolean,
  paintEncoding?: PaintImageEncoding,
) => boolean;

/**
 * One Clone frame, scoped to `strokePendingDirtyRect` when the seam allows it.
 * Pixels inside the pending rect are recomposited with their full accumulated
 * coverage over pristine `session.backupId`, while pixels outside it had
 * unchanged coverage and already hold the exact earlier composite over the
 * backup — so pending-only flushes stay byte-identical to cumulative ones.
 * Cumulative `strokeDirtyRect` is used only on mid-gesture GPU retirement or
 * opacity change; whole-drawable fallback still recomputes the entire stroke
 * when the region seam refuses.
 */
export function applyCloneFrame(
  ports: Pick<CloneContinuePorts, 'applyImage' | 'applyImageRegion' | 'compositorRef' | 'restoreTarget' | 'toolOptions'>,
  session: CloneSession,
  target: DrawableTarget,
  forceSync = false,
  presentAfter = forceSync,
): void {
  if (isDisplayLost(ports.compositorRef)) return;
  const opacity = ports.toolOptions.brushOpacity / 100;
  if (tryGpuCloneFrame(session, target, opacity, forceSync)) return;
  const flush = session.mode === 'heal' ? null : session.frameFlush;
  if (scheduleRasterFrame(flush, session.layerId, forceSync, () => applyCloneFrame(ports, session, target, true, false))) return;
  if (flush) flush.pendingFrameFlush = false;
  const wasFlushedOnce = flush?.flushedOnce ?? false;
  const needCumulative = Boolean(session.needsCumulativeFlush)
    || (session.lastAppliedOpacity !== undefined && session.lastAppliedOpacity !== opacity);
  const rect = session.mode === 'heal'
    ? null
    : needCumulative ? strokeDirtyRect(session.stroke) : strokePendingDirtyRect(session.stroke);
  if (session.mode !== 'heal') {
    clearPendingStrokeBounds([session.stroke]);
    if (!rect) {
      if (presentAfter && wasFlushedOnce) flush?.presentNow?.();
      return;
    }
  }

  if (rect && session.fade) {
    const { from, writtenTiles } = session.fade;
    session.hasVisiblePaint = strokeHasCoverage(session.stroke);
    session.lastAppliedOpacity = opacity;
    if (!session.wholeDrawableRewrite && ports.applyImageRegion(target, session.backupId, rect, fadedStrokePixels(session, from, rect, opacity), 1, true)) {
      recordWrittenTiles(writtenTiles, target.width, rect);
    } else {
      session.wholeDrawableRewrite = true;
      ports.applyImage(target, fadedStrokePixels(session, from, { x: 0, y: 0, w: target.width, h: target.height }, opacity), 1, true);
    }
    completeRasterFrameFlush(flush, wasFlushedOnce, presentAfter);
    return;
  }

  if (rect && !session.wholeDrawableRewrite) {
    const scoped = cloneFramePixels(session, rect);

    // Clone builds its paint from sRGB readbacks, so the shader decodes it before compositing.
    if (ports.applyImageRegion(target, session.backupId, rect, scoped, opacity, false, 'srgb')) {
      session.outputPixels = scoped;
      session.hasVisiblePaint = Boolean(session.hasVisiblePaint) || hasVisibleAlpha(scoped);
      session.needsCumulativeFlush = false;
      session.lastAppliedOpacity = opacity;
      completeRasterFrameFlush(flush, wasFlushedOnce, presentAfter);
      return;
    }
  }

  session.wholeDrawableRewrite = true;
  session.needsCumulativeFlush = false;
  session.lastAppliedOpacity = opacity;
  if (session.sourceSnapshot) {
    const source = session.sourceSnapshot.readRegion({ x: 0, y: 0, w: session.sourceSnapshot.width, h: session.sourceSnapshot.height });
    if (!source) throw new Error('Could not read the Clone source.');
    session.sourcePixels = source;
  }
  session.outputPixels = session.mode === 'heal' && session.destPixels
    ? healPixelsFromStroke(session.stroke, session.sourcePixels, session.destPixels, session.sampleOffset, session.sampleSpace, session.layerGeometry)
    : clonePixelsFromStroke(session.stroke, session.sourcePixels, session.sampleOffset, session.sampleSpace, session.layerGeometry);
  session.hasVisiblePaint = Boolean(session.hasVisiblePaint) || hasVisibleAlpha(session.outputPixels);
  ports.restoreTarget(target, session.backupId);
  ports.applyImage(target, session.outputPixels, opacity, false, 'srgb');
  completeRasterFrameFlush(flush, wasFlushedOnce, presentAfter);
}

interface CloneBeginPorts {
  readonly applyImage: ApplyImagePort;
  readonly applyImageRegion: ApplyImageRegionPort;
  readonly cloneAlignedOffsetRef: MutableRefObject<LocalPoint | null>;
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly copyTarget: CopyTargetPort;
  readonly paintFrameFlushPortRef?: MutableRefObject<PaintFrameFlushPort>;
  readonly restoreTarget: RestoreTargetPort;
  readonly showToast: ShowNotification;
  readonly toolOptions: EditorState['toolOptions'];
}

interface CloneContinuePorts {
  readonly applyImage: ApplyImagePort;
  readonly applyImageRegion: ApplyImageRegionPort;
  readonly compositorRef?: MutableRefObject<Compositor | null>;
  readonly document: EditorDocument | null;
  readonly restoreTarget: RestoreTargetPort;
  readonly toolOptions: EditorState['toolOptions'];
}

interface CloneFinishPorts extends CloneContinuePorts, LayerSessionSettlementPorts {
  readonly commitRegionTileCommand: NonNullable<LayerSessionSettlementPorts['commitRegionTileCommand']>;
  readonly planTileHistory: PlanTileHistoryPort;
  readonly showToast?: ShowNotification;
}

interface ConvolveBeginPorts {
  readonly applyImageReplaceScoped: ApplyImageReplaceScopedPort;
  readonly brushOptions: () => BrushOptions;
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly copyTarget: CopyTargetPort;
  readonly mode: EditorState['toolOptions']['blurSharpenMode'];
  readonly paintFrameFlushPortRef?: MutableRefObject<PaintFrameFlushPort>;
  readonly rate: number;
  readonly restoreTarget?: RestoreTargetPort;
  readonly showToast?: ShowNotification;
  readonly steadyHost?: SteadyStrokeHost;
  readonly toolOptions?: EditorState['toolOptions'];
  readonly zoom?: number;
}

interface ConvolveFramePorts {
  readonly applyImageReplaceScoped: ApplyImageReplaceScopedPort;
  readonly brushOptions: () => BrushOptions;
  readonly compositorRef?: MutableRefObject<Compositor | null>;
  readonly document: EditorDocument | null;
  readonly steadyHost?: SteadyStrokeHost;
}

interface ConvolveContinuePorts extends ConvolveFramePorts {
  readonly smoothing: number;
}

export interface ConvolveFinishPorts extends ConvolveFramePorts, LayerSessionSettlementPorts {
  readonly beginBusyOverlay?: (onCancel: () => void, label?: string) => () => void;
  readonly commitRegionTileCommand: NonNullable<LayerSessionSettlementPorts['commitRegionTileCommand']>;
  readonly planTileHistory: PlanTileHistoryPort;
  readonly showToast: ShowNotification;
}

interface SmudgeBeginPorts {
  readonly applyImageReplaceScoped: ApplyImageReplaceScopedPort;
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly copyTarget: CopyTargetPort;
  readonly options: () => SmudgeOptions;
  readonly paintFrameFlushPortRef?: MutableRefObject<PaintFrameFlushPort>;
  readonly showToast?: ShowNotification;
}

interface SmudgeFramePorts {
  readonly applyImageReplaceScoped: ApplyImageReplaceScopedPort;
  readonly compositorRef?: MutableRefObject<Compositor | null>;
  readonly options: () => SmudgeOptions;
  readonly showToast?: ShowNotification;
}

interface SmudgeContinuePorts extends SmudgeFramePorts {
  readonly smoothing: number;
}

interface SmudgeFinishPorts extends SmudgeFramePorts, LayerSessionSettlementPorts {
  readonly commitRegionTileCommand: NonNullable<LayerSessionSettlementPorts['commitRegionTileCommand']>;
  readonly planTileHistory: PlanTileHistoryPort;
}

interface LiquifyBeginPorts {
  readonly applyPath: ApplyLiquifyPathPort;
  readonly dirtyRef: MutableRefObject<boolean>;
}

interface LiquifyContinuePorts {
  readonly applyPath: ApplyLiquifyPathPort;
  readonly dirtyRef: MutableRefObject<boolean>;
}

interface LiquifyFinishPorts extends LayerSessionSettlementPorts {
  readonly commitRegionTileCommand: NonNullable<LayerSessionSettlementPorts['commitRegionTileCommand']>;
  readonly planTileHistory: PlanTileHistoryPort;
}

// ── 3. Concrete raster machines ──────────────────────────────────────────────

const CLONE_HISTORY_LABELS: Readonly<Record<CloneSession['mode'], string>> = {
  clone: 'Clone stroke', heal: 'Healing brush', history: 'History brush',
};

export const cloneSessionMachine = createLayerSessionMachine<
  CloneSession,
  [mode?: CloneSession['mode']],
  CloneBeginPorts,
  CloneContinuePorts,
  CloneContinuePorts,
  CloneFinishPorts
>({
  publishPoint: 'before-initial-apply',
  continueExtent: 'identity',
  prepareBegin: (ports, _sessionRef, getTarget, event, docPoint, mode = 'clone') => {
    const compositor = ports.compositorRef.current;
    const { document: currentDocument, cloneSource } = useEditorStore.getState();
    const target = getTarget();

    if (!compositor || !currentDocument || !target || target.kind !== 'layer') return null;
    if (compositor.isContextLost?.() === true) {
      ports.showToast(paintStrokeCopy.displayUnavailable, 'info');
      return null;
    }
    // The History Brush copies this layer's own earlier pixels to the place they had: no source to set, and no offset.
    const history = mode === 'history';
    const earlier = history ? historyBrushPixelsFor(compositor, target.layer.id) : null;
    if (history && !earlier) {
      const { refusal } = useHistoryBrushStore.getState();
      if (refusal === toolPressBlockCopy['transparency-locked']) {
        const lock = transparentPixelsRefusal(currentDocument, target.layer);
        ports.showToast(lock.message, 'refused', lock.action);
      } else if (refusal) {
        ports.showToast(refusal, 'info');
      }
      return null;
    }
    const sourcePoint = history ? docPoint : cloneSourcePoint(cloneSource, currentDocument.id);
    if (!sourcePoint) {
      showCloneSourceToast(ports.showToast, currentDocument.id, cloneSourceRefusalCopy);
      return null;
    }

    const layerPoint = strokeStartPoint(target, docPoint);
    if (!layerPoint) return null;
    // To the shader the earlier pixels are the picture of a document that has the layer's own pixel grid.
    const sampleMerged = history || ports.toolOptions.cloneSampleMerged;
    const sourceBufferPoint = history ? layerPoint : cloneSourceBufferPoint(sourcePoint, currentDocument, target.layer, sampleMerged);
    if (!sourceBufferPoint) {
      showCloneSourceToast(ports.showToast, currentDocument.id, paintStrokeCopy.cloneSourceOutside(sampleMerged));
      return null;
    }
    const fades = earlier !== null && earlier.seeThrough && !target.layer.transparencyLocked;
    const merged = earlier ? earlier.document : sampleMerged ? currentDocument : null;
    const gpuSource = mode === 'heal' || fades ? null : tryPrepareGpuCloneSource(currentDocument, target, merged);
    const backupId = createId('clone-backup');
    ports.copyTarget(target, backupId);
    const earlierId = earlier?.document?.layers[0]?.id;
    const openedSource = createStrokeSourceGuarded(compositor, backupId, ports.showToast, () => (earlier
      ? earlierId ? compositor.createRasterStrokeSource(currentDocument, target.layer, false, earlierId) : undefined
      : compositor.createRasterStrokeSource?.(currentDocument, target.layer, sampleMerged, backupId, gpuSource !== null)));
    if (!openedSource.ok) return null;
    const sourceSnapshot = openedSource.value;
    const readLater = sourceSnapshot ?? (earlier && target);
    const sourcePixels = readLater
      ? { width: readLater.width, height: readLater.height, data: new Uint8Array(0) }
      : sampleMerged ? compositor.readCompositePixelsSrgb(currentDocument) : compositor.readLayerPixelsSrgb(target.layer);
    if (!sourcePixels || compositor.isContextLost?.() === true) {
      sourceSnapshot?.dispose();
      useEditorStore.getState().resourceBridge?.disposeBackup(backupId);
      if (compositor.isContextLost?.() === true) ports.showToast(paintStrokeCopy.displayUnavailable, 'info');
      return null;
    }
    let fadeSource: ReturnType<NonNullable<Compositor['createRasterStrokeSource']>> | undefined;
    if (fades) {
      const openedFade = createStrokeSourceGuarded(compositor, backupId, ports.showToast,
        () => compositor.createRasterStrokeSource(currentDocument, target.layer, false, backupId));
      if (!openedFade.ok) { sourceSnapshot?.dispose(); return null; }
      fadeSource = openedFade.value;
    }
    const stroke = beginBrushStroke(
      target.width,
      target.height,
      target.offset,
      { x: layerPoint.x, y: layerPoint.y, pressure: pointerPressure(event) },
      { ...brushOptionsForRasterEffect(ports.toolOptions), deferCpuRaster: gpuSource !== null },
      currentDocument.selection,
      target.layer,
    );
    let sampleOffset: LocalPoint = { x: 0, y: 0 };
    if (!history) {
      const next = cloneSampleOffset(
        sourceBufferPoint,
        sampleMerged ? docPoint : layerPoint,
        ports.cloneAlignedOffsetRef.current,
        ports.toolOptions.cloneAligned,
      );
      sampleOffset = next.offset;
      ports.cloneAlignedOffsetRef.current = next.nextAlignedOffset;
    }
    const sampleSpace = sampleMerged && !history ? 'document' as const : 'layer' as const;
    const ownGrid = { w: target.width, h: target.height };
    const layerGeometry = history ? { offset: { x: 0, y: 0 }, rotation: 0, size: ownGrid, sourceSize: ownGrid } : {
      offset: { ...target.layer.offset },
      rotation: target.layer.rotation,
      size: { ...target.layer.size },
      sourceSize: { ...target.layer.sourceSize },
      ...(target.layer.quad ? { quad: target.layer.quad } : {}),
    };
    const initialSample: BrushSample = { x: layerPoint.x, y: layerPoint.y, pressure: pointerPressure(event) };
    const session: CloneSession = {
      pointerId: event.pointerId,
      layerId: target.layer.id,
      mode,
      width: target.width,
      height: target.height,
      backupId,
      stroke,
      sourceSnapshot,
      sourcePixels,
      destPixels: null,
      outputPixels: new Uint8Array(0),
      sampleOffset,
      sampleSpace,
      layerGeometry,
      smoother: createSmoother(initialSample),
      lastRaw: initialSample,
      fade: fadeSource ? {
        from: createCloneSourceTileCache(fadeSource),
        writtenTiles: new Set(),
      } : undefined,
      gpuClone: gpuSource && ports.paintFrameFlushPortRef ? { strokeKey: backupId, sampleMerged, flushedOnce: false, pendingFrameFlush: false, dirtyRef: ports.paintFrameFlushPortRef.current.dirtyRef, scheduleFrameFlush: ports.paintFrameFlushPortRef.current.schedulePaintFrameFlush, presentNow: ports.paintFrameFlushPortRef.current.presentPaintFrameNow, pendingAsyncCommitRef: ports.paintFrameFlushPortRef.current.pendingAsyncCommitRef, isActive: () => _sessionRef.current === session } : null,
      frameFlush: rasterFrameFlush(ports.paintFrameFlushPortRef, () => _sessionRef.current === session),
    };
    return {
      kind: 'session',
      target,
      session,
      apply: () => applyCloneFrame(ports, session, target),
    };
  },
  motion: {
    kind: 'smoothed',
    smoothing: (ports) => ports.toolOptions.brushSmoothing,
    applySample: (ports, session, target, sample) => {
      if (isDisplayLost(ports.compositorRef)) return;
      extendBrushStroke(
        session.stroke,
        sample,
        { ...brushOptionsForRasterEffect(ports.toolOptions), deferCpuRaster: Boolean(session.gpuClone) },
        ports.document?.selection ?? null,
      );
      applyCloneFrame(ports, session, target);
    },
  },
  planFinish: (ports, session, target) => {
    if (isDisplayLost(ports.compositorRef)) {
      session.sourceSnapshot?.dispose();
      session.wholeDrawableRewrite = false;
      ports.showToast?.(paintStrokeCopy.displayUnavailable, 'info');
      return { kind: 'discard' };
    }
    if (session.gpuClone ? !tryGpuCloneFrame(session, target, ports.toolOptions.brushOpacity / 100, true) : session.mode !== 'heal') applyCloneFrame(ports, session, target, true);
    session.sourceSnapshot?.dispose();
    if (ports.toolOptions.brushOpacity <= 0 || !(session.hasVisiblePaint || hasVisibleAlpha(session.outputPixels))) return { kind: 'discard' };
    const label = CLONE_HISTORY_LABELS[session.mode];
    const strokeTiles = session.fade ? writtenTileRects(session.fade.writtenTiles, target.width, target.height) : combinedStrokeTightTileRects([session.stroke]);
    if ((session.gpuClone || session.fade) && !session.wholeDrawableRewrite && tryScheduleCloneAsyncCommit(ports, session, target, strokeTiles, label)) return { kind: 'scheduled' };
    const dirtyRect = session.wholeDrawableRewrite ? null : strokeDirtyRect(session.stroke);
    const plan = dirtyRect
      ? ports.planTileHistory(
          target,
          session.backupId,
          strokeTiles ?? (session.gpuClone
            ? tileRectsNearCoverage(tileRectsForDirtyRect(dirtyRect, target.width, target.height), strokeCoverageSource(session.stroke), target.width, target.height)
            : filterTileRectsByCoverage(tileRectsForDirtyRect(dirtyRect, target.width, target.height), strokeCoverageSource(session.stroke), target.width)),
        )
      : ({ status: 'unavailable' } as const);
    return { kind: 'history', label, finalIdPrefix: 'clone-final', plan, options: { consumesFreshCanvas: true } };
  },
});

export const convolveSessionMachine = createLayerSessionMachine<
  ConvolveSession,
  [],
  ConvolveBeginPorts,
  ConvolveFramePorts,
  ConvolveContinuePorts,
  ConvolveFinishPorts
>({
  publishPoint: 'before-initial-apply',
  continueExtent: 'identity',
  prepareBegin: (ports, _sessionRef, getTarget, event, docPoint) => {
    const compositor = ports.compositorRef.current;
    const currentDocument = useEditorStore.getState().document;
    const target = getTarget();
    if (!compositor || !currentDocument || !target || target.kind !== 'layer') return null;
    if (compositor.isContextLost?.() === true) {
      ports.showToast?.(paintStrokeCopy.displayUnavailable, 'info');
      return null;
    }
    const point = strokeStartPoint(target, docPoint);
    if (!point) return null;
    const steadyEdgeKeep = Boolean(ports.rate > 0 && ports.steadyHost && ports.toolOptions && steadyEdgeKeepActive('blurSharpen', ports.toolOptions, false, false));
    const useGpu = !steadyEdgeKeep && canUseGpuConvolve(currentDocument, target);
    const mode = event.altKey ? (ports.mode === 'blur' ? 'sharpen' : 'blur') : ports.mode;
    const backupId = createId('convolve-backup');
    ports.copyTarget(target, backupId);
    // The stroke-start pixels come from the backup a frame's footprint at a time;
    // a whole-layer readback here froze a 16 MP press for hundreds of milliseconds.
    const openedSource = createStrokeSourceGuarded(compositor, backupId, ports.showToast,
      () => compositor.createRasterStrokeSource?.(currentDocument, target.layer, false, backupId));
    if (!openedSource.ok) return null;
    const sourceSnapshot = openedSource.value;
    const sourcePixels = sourceSnapshot || useGpu
      ? { width: target.width, height: target.height, data: new Uint8Array(0) }
      : compositor.readLayerPixelsSrgb(target.layer);
    if (!sourcePixels || sourcePixels.width !== target.width || sourcePixels.height !== target.height || compositor.isContextLost?.() === true) {
      sourceSnapshot?.dispose();
      useEditorStore.getState().resourceBridge?.disposeBackup(backupId);
      if (compositor.isContextLost?.() === true) ports.showToast?.(paintStrokeCopy.displayUnavailable, 'info');
      return null;
    }
    const initial: BrushSample = { x: point.x, y: point.y, pressure: pointerPressure(event) };
    const stroke = beginBrushStroke(target.width, target.height, target.offset, initial, convolveBrushOptions(ports.brushOptions(), useGpu), currentDocument.selection, target.layer);
    const session: ConvolveSession = {
      pointerId: event.pointerId,
      layerId: target.layer.id,
      width: target.width,
      height: target.height,
      backupId,
      stroke,
      mode,
      kernel: convolveKernel(mode, ports.rate, target.width, target.height),
      sourceSnapshot,
      sourcePixels,
      writtenTiles: new Set(),
      smoother: createSmoother(initial),
      lastRaw: initial,
      frameFlush: rasterFrameFlush(ports.paintFrameFlushPortRef, () => _sessionRef.current === session),
    };
    if (useGpu) attachGpuConvolveSession(session, backupId, mode, session.kernel, sourceSnapshot ? undefined : () => compositor.readLayerPixelsSrgb(target.layer));
    return {
      kind: 'session',
      target,
      session,
      apply: () => {
        if (steadyEdgeKeep && ports.steadyHost && ports.toolOptions && ports.restoreTarget) {
          ports.steadyHost.beginConvolveStroke({
            options: ports.toolOptions,
            compositor,
            document: currentDocument,
            target,
            session,
            startDocPoint: docPoint,
            zoom: ports.zoom ?? 1,
            callbacks: {
              getSession: () => _sessionRef.current,
              getTarget,
              restoreBackup: ports.restoreTarget,
              flushStroke: (liveTarget, liveSession, opacity, presentAfter) => flushConvolveCumulative(liveSession, liveTarget, ports.applyImageReplaceScoped, opacity ?? (useEditorStore.getState().toolOptions.brushOpacity / 100), recordWrittenTiles, isDisplayLost, ports.compositorRef, presentAfter),
            },
          });
        }
        if (!ports.steadyHost?.isConvolveSteadyPending(session)) {
          flushConvolveSession(session, target, ports.applyImageReplaceScoped, ports.brushOptions().opacity / 100, true, true, ports.compositorRef, ports.steadyHost);
        }
      },
    };
  },
  motion: {
    kind: 'smoothed',
    smoothing: (ports) => ports.smoothing,
    applySample: (ports, session, target, sample) => {
      if (isDisplayLost(ports.compositorRef)) return;
      extendBrushStroke(session.stroke, sample, convolveBrushOptions(ports.brushOptions(), isGpuConvolveActive(session)), ports.document?.selection ?? null);
      flushConvolveSession(session, target, ports.applyImageReplaceScoped, ports.brushOptions().opacity / 100, false, false, ports.compositorRef, ports.steadyHost);
    },
  },
  planFinish: (ports, session, target) => {
    if (isDisplayLost(ports.compositorRef)) {
      ports.steadyHost?.disposeConvolve();
      session.sourceSnapshot?.dispose();
      session.wholeDrawableRewrite = false;
      ports.showToast(paintStrokeCopy.displayUnavailable, 'info');
      return { kind: 'discard' };
    }
    const opacityPercent = ports.brushOptions().opacity;
    if (opacityPercent <= 0) {
      ports.steadyHost?.disposeConvolve();
      session.sourceSnapshot?.dispose();
      ports.restoreTarget(target, session.backupId);
      ports.showToast(paintStrokeCopy.zeroOpacityNoPaint, 'info');
      return { kind: 'discard' };
    }
    const steadyTask = ports.steadyHost?.takeConvolveFinishTask(session) ?? null;
    if (steadyTask) {
      if (session.frameFlush) session.frameFlush.pendingFrameFlush = false;
      scheduleSteadyConvolveFinish(ports, session, target, opacityPercent / 100, steadyTask, {
        isDisplayLost,
        recordWrittenTiles,
        convolveWrittenTileRects,
        tryScheduleConvolveAsyncCommit,
        discardUnchangedFullDrawable,
      });
      return { kind: 'scheduled' };
    }
    flushConvolveSession(session, target, ports.applyImageReplaceScoped, opacityPercent / 100, true, true, ports.compositorRef, ports.steadyHost);
    ports.steadyHost?.disposeConvolve();
    session.sourceSnapshot?.dispose();
    if (!strokeHasCoverage(session.stroke)) return { kind: 'discard' };
    const label = session.mode === 'blur' ? 'Blur stroke' : 'Sharpen stroke';
    // Every frame replaced its whole rect from 8-bit pixels, zero-coverage texels
    // included, so the history tiles are every tile a frame wrote — never fewer.
    const tileRects = session.wholeDrawableRewrite ? null : convolveWrittenTileRects(session);
    if (tileRects && tryScheduleConvolveAsyncCommit(ports, session, target, tileRects, label)) return { kind: 'scheduled' };
    const plan = tileRects
      ? ports.planTileHistory(target, session.backupId, tileRects)
      : ({ status: 'unavailable' } as const);
    return { kind: 'history', label, finalIdPrefix: 'convolve-final', plan, options: { consumesFreshCanvas: true } };
  },
});

export const smudgeSessionMachine = createLayerSessionMachine<
  SmudgeSession,
  [],
  SmudgeBeginPorts,
  SmudgeFramePorts,
  SmudgeContinuePorts,
  SmudgeFinishPorts
>({
  publishPoint: 'before-initial-apply',
  continueExtent: 'identity',
  prepareBegin: (ports, _sessionRef, getTarget, event, docPoint) => {
    const compositor = ports.compositorRef.current;
    const currentDocument = useEditorStore.getState().document;
    const target = getTarget();
    if (!compositor || !currentDocument || !target || target.kind !== 'layer') return null;
    if (compositor.isContextLost?.() === true) {
      ports.showToast?.(paintStrokeCopy.displayUnavailable, 'info');
      return null;
    }
    const point = strokeStartPoint(target, docPoint);
    if (!point) return null;
    const backupId = createId('smudge-backup');
    ports.copyTarget(target, backupId);
    const openedSource = createStrokeSourceGuarded(compositor, backupId, ports.showToast,
      () => compositor.createRasterStrokeSource?.(currentDocument, target.layer, false, backupId));
    if (!openedSource.ok) return null;
    const sourceSnapshot = openedSource.value;
    const sourcePixels = sourceSnapshot
      ? { width: target.width, height: target.height, data: new Uint8Array(0) }
      : compositor.readLayerPixelsSrgb(target.layer);
    if (!sourcePixels || sourcePixels.width !== target.width || sourcePixels.height !== target.height || compositor.isContextLost?.() === true) {
      sourceSnapshot?.dispose();
      useEditorStore.getState().resourceBridge?.disposeBackup(backupId);
      if (compositor.isContextLost?.() === true) ports.showToast?.(paintStrokeCopy.displayUnavailable, 'info');
      return null;
    }
    const initial: BrushSample = { x: point.x, y: point.y, pressure: pointerPressure(event) };
    const stroke = beginSmudgeStroke(
      sourcePixels.data, target.width, target.height, target.layer, initial,
      { ...ports.options(), transparencyLocked: target.layer.transparencyLocked === true }, currentDocument.selection,
      sourceSnapshot ? (rect) => (compositor.isContextLost?.() === true ? null : sourceSnapshot.readRegion(rect)?.data ?? null) : undefined,
    );
    const session: SmudgeSession = {
      pointerId: event.pointerId,
      layerId: target.layer.id,
      width: target.width,
      height: target.height,
      backupId,
      stroke,
      sourceSnapshot,
      smoother: createSmoother(initial),
      lastRaw: initial,
      frameFlush: rasterFrameFlush(ports.paintFrameFlushPortRef, () => _sessionRef.current === session),
    };
    return {
      kind: 'session',
      target,
      session,
      apply: () => flushSmudgeSession(session, target, ports.applyImageReplaceScoped, true, true, ports.compositorRef),
    };
  },
  motion: {
    kind: 'smoothed',
    smoothing: (ports) => ports.smoothing,
    applySample: (ports, session, target, sample) => {
      if (isDisplayLost(ports.compositorRef)) return;
      extendSmudgeStroke(session.stroke, sample, { ...ports.options(), transparencyLocked: target.layer.transparencyLocked === true });
      flushSmudgeSession(session, target, ports.applyImageReplaceScoped, false, false, ports.compositorRef);
    },
  },
  planFinish: (ports, session, target) => {
    if (isDisplayLost(ports.compositorRef)) {
      session.sourceSnapshot?.dispose();
      session.wholeDrawableRewrite = false;
      ports.showToast?.(paintStrokeCopy.displayUnavailable, 'info');
      return { kind: 'discard' };
    }
    flushSmudgeSession(session, target, ports.applyImageReplaceScoped, true, true, ports.compositorRef);
    session.sourceSnapshot?.dispose();
    if (!session.wholeDrawableRewrite && !smudgeStrokeDirtyRect(session.stroke)) return { kind: 'discard' };
    const dirtyRect = session.wholeDrawableRewrite ? null : smudgeStrokeDirtyRect(session.stroke);
    if (dirtyRect && tryScheduleSmudgeAsyncCommit(ports, session, target, dirtyRect, 'Smudge stroke')) return { kind: 'scheduled' };
    const plan = ports.planTileHistory(
      target,
      session.backupId,
      dirtyRect ? smudgeStrokeTouchedTileRects(session.stroke) ?? regionTileRects(dirtyRect, target.width, target.height) : [],
    );
    return { kind: 'history', label: 'Smudge stroke', finalIdPrefix: 'smudge-final', plan, options: { consumesFreshCanvas: true } };
  },
});

export const liquifySessionMachine = createLayerSessionMachine<
  LiquifySession,
  [],
  LiquifyBeginPorts,
  unknown,
  LiquifyContinuePorts,
  LiquifyFinishPorts
>({
  publishPoint: 'after-initial-apply',
  continueExtent: 'identity-and-size',
  prepareBegin: (ports, sessionRef, getTarget, event, docPoint) => {
    const target = getTarget();
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge || !target || target.kind !== 'layer') return null;
    const layerPoint = documentToSourcePoint(target.layer, docPoint);
    if (layerPoint.x < 0 || layerPoint.y < 0 || layerPoint.x >= target.width || layerPoint.y >= target.height) return null;

    if (sessionRef.current?.backupId) {
      bridge.disposeBackup(sessionRef.current.backupId);
      sessionRef.current = null;
    }

    const grid = liquifyGridSize(target.width, target.height);
    const field = createLiquifyField(grid.width, grid.height);
    const backupId = createId('liquify-backup');
    copyDrawableTarget(bridge, target, backupId);
    const session: LiquifySession = {
      pointerId: event.pointerId,
      layerId: target.layer.id,
      width: target.width,
      height: target.height,
      backupId,
      field,
      gridScale: grid.width / target.width,
      lastLayerPoint: layerPoint,
      holdPoint: layerPoint,
      ...liquifyStrokeOptions(target, grid, event.altKey),
    };
    const initialDirty = ports.applyPath(session, layerPoint, layerPoint);
    return {
      kind: 'session',
      target,
      session,
      apply: () => bridge.applyDisplacementWarp(
        target.layer.id, backupId, field.width, field.height, field.data, initialDirty,
      ),
      afterApply: () => {
        ports.dirtyRef.current = true;
        holdLiquify(session, sessionRef, getTarget, ports.dirtyRef);
      },
    };
  },
  motion: {
    kind: 'direct',
    advance: (ports, session, _target, layerPoint) => {
      session.holdPoint = layerPoint;
      if (isLiquifyHoldStep(session)) return;
      const dirty = ports.applyPath(session, session.lastLayerPoint, layerPoint);
      session.lastLayerPoint = layerPoint;
      if (!dirty) return;
      useEditorStore.getState().resourceBridge?.applyDisplacementWarp(session.layerId, session.backupId, session.field.width, session.field.height, session.field.data, dirty);
      ports.dirtyRef.current = true;
    },
  },
  // The warp copies every texel outside the field's footprint exactly, so the
  // footprint's tiles are the whole change; an empty field changed nothing.
  planFinish: (ports, session, target) => {
    const footprint = liquifyFieldPixelBounds(session.field, target.width, target.height);
    if (!footprint) return { kind: 'discard' };
    const plan = ports.planTileHistory(target, session.backupId, regionTileRects(footprint, target.width, target.height));
    return { kind: 'history', label: 'Liquify', finalIdPrefix: 'liquify-final', plan, options: undefined };
  },
});

/**
 * The per-stroke Liquify inputs read at the press: the brush scale that makes
 * the warp cover the document-pixel ring on a resized layer, the selection
 * weight, and Alt's flip of the mode.
 */
function liquifyStrokeOptions(
  target: DrawableTarget,
  grid: { width: number; height: number },
  invertMode: boolean,
): Pick<LiquifySession, 'brushScale' | 'selectionWeight' | 'invertMode'> {
  const selection = useEditorStore.getState().document?.selection ?? null;
  return {
    brushScale: target.width / Math.max(1, target.layer.size.w),
    selectionWeight: liquifySelectionWeight(selection, target.layer, target.width, target.height, grid),
    invertMode,
  };
}

/**
 * The selection value of each Liquify grid cell, or `undefined` with no selection.
 * The warp reads the grid bilinearly, so a cell's offset reaches every source
 * pixel within one cell of its centre; a cell takes the least selection value
 * over that span (centre and corners), so no unselected pixel moves on a grid
 * coarser than the layer. Each cell is read once per stroke.
 */
function liquifySelectionWeight(
  selection: Selection | null,
  layer: Layer,
  width: number,
  height: number,
  grid: { width: number; height: number },
): ((gx: number, gy: number) => number) | undefined {
  if (!selection) return undefined;
  const toDocument = prepareSourceToDocumentPoint(snapshotRasterLayerGeometry(layer));
  const cellW = width / grid.width;
  const cellH = height / grid.height;
  const reachX = Math.max(0, cellW - 0.501);
  const reachY = Math.max(0, cellH - 0.501);
  const cache = new Float32Array(grid.width * grid.height).fill(-1);
  const point = { x: 0, y: 0 };
  const valueAt = (x: number, y: number) => (
    toDocument(Math.min(width - 0.5, Math.max(0.5, x)), Math.min(height - 0.5, Math.max(0.5, y)), point)
      ? selectionValueAt(selection, point.x, point.y)
      : 0
  );
  return (gx, gy) => {
    const index = gy * grid.width + gx;
    let value = cache[index]!;
    if (value < 0) {
      const cx = (gx + 0.5) * cellW;
      const cy = (gy + 0.5) * cellH;
      value = valueAt(cx, cy);
      if (reachX > 0 || reachY > 0) {
        value = Math.min(value, valueAt(cx - reachX, cy - reachY), valueAt(cx + reachX, cy - reachY), valueAt(cx - reachX, cy + reachY), valueAt(cx + reachX, cy + reachY));
      }
      cache[index] = value;
    }
    return value;
  };
}
