/**
 * Coordinates Steady hand sessions for `useCanvasInteraction`:
 * - Lasso edge snap scheduling (lazy-loaded on first use)
 * - Brush/Eraser/mask hold-still (500 ms) smooth shape lock + live turn/stretch before release
 * - Dodge/Burn/Sponge/Tint/mask "Keep to the edge" mask lifecycle + 24 MP full-size refinement
 *
 * Start-up safe: imports only `steadyLoad`, `steadyOptions`, `steadyOverlay`, and types.
 */
import type { Compositor } from '@/engine/Compositor';
import type { Document as EditorDocument } from '@/model/Document';
import type { ToolId, ToolOptionsState } from '@/model/EditorValueTypes';
import type { PointShape, Selection, SelectionCombineMode } from '@/model/Selection';
import type { BrushOptions, BrushSample, StrokeDirtyRect } from '@/tools/paint/brush';
import type { QuickMaskStrokeSession } from '@/tools/paint/quickMaskStroke';
import { documentToSourcePoint, sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { mirrorBrushOptions, mirrorSourceSamples } from '@/tools/paint/symmetry';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import type { DrawableTarget } from '@/ui/canvas/pixelOps/coverage';
import type { StrokeSession } from '@/ui/canvas/hooks/interactionTypes';
import {
  beginBrushStroke,
  combinedPendingStrokeDirtyRect,
  combinedStrokeDirtyRect,
  extendBrushStroke,
  forkBrushStroke,
  strokeDirtyRect,
  strokePendingDirtyRect,
} from '@/ui/canvas/lazyCanvasEditing';
import { loadSteadyRuntime, steadyRuntimeIfLoaded, type SteadyRuntime } from './steadyLoad';
import { isSteadyEnabled, steadyEdgeKeepActive, steadyHoldShapeActive } from './steadyOptions';
import { clearSteadyShapeGuide, setSteadyShapeGuide } from './steadyOverlay';
import type { SteadyEdgeKeepSession } from './steadyEdgeKeep';
import type { SteadyFittedShape, SteadyRawPoint } from './steadyShape';

const HOLD_MS = 500;
const HOLD_SLOP_PX = 5;

export interface SteadyLassoScheduleParams {
  readonly compositor: Compositor;
  readonly documentBeforeCommit: EditorDocument;
  readonly documentAfterDrawn: EditorDocument;
  readonly drawnPoints: readonly PointShape[];
  readonly zoom: number;
  readonly featherRadius: number;
  readonly combineMode: SelectionCombineMode;
  readonly applySelection: (selection: Selection, mode: SelectionCombineMode, label: string) => void;
}

/** Schedules lazy-loaded Steady Lasso snapping right after the drawn outline commits as Undo step 1. */
export function scheduleSteadyLassoSnap(params: SteadyLassoScheduleParams): void {
  void loadSteadyRuntime().then((runtime) => runtime.runSteadyLassoSnap(params)).catch(() => undefined);
}

/** Preloads Steady runtime when a photo is open and the active tool has Steady enabled. */
export function preloadSteadyIfNeeded(hasDocument: boolean, tool: ToolId, options: ToolOptionsState): void {
  if (hasDocument && isSteadyEnabled(tool, options)) {
    void loadSteadyRuntime();
  }
}

interface PaintShapeCallbacks {
  readonly getSession: () => StrokeSession | null;
  readonly getTarget: () => DrawableTarget | null;
  readonly getDocument: () => EditorDocument | null;
  readonly getZoom: () => number;
  readonly getPaintOptions: (deferCpuRaster: boolean) => BrushOptions;
  readonly restoreBackup: (target: DrawableTarget, backupId: string) => void;
  readonly flushStroke: (target: DrawableTarget, session: StrokeSession, clearFlushCache: boolean) => void;
}

interface QuickMaskShapeCallbacks {
  readonly getSession: () => QuickMaskStrokeSession | null;
  readonly setSession: (next: QuickMaskStrokeSession) => void;
  readonly getDocument: () => EditorDocument | null;
  readonly getZoom: () => number;
  readonly getPaintOptions: (kind: QuickMaskStrokeSession['kind']) => BrushOptions;
}

export class SteadyStrokeHost {
  private paintEdgeKeep: SteadyEdgeKeepSession | null = null;
  private paintPointerId: number | null = null;
  private paintHoldTimer: ReturnType<typeof setTimeout> | null = null;
  private paintHoldAnchor: LocalPoint | null = null;
  private paintRawPoints: SteadyRawPoint[] = [];
  private paintLockedShape: SteadyFittedShape | null = null;
  private paintCallbacks: PaintShapeCallbacks | null = null;

  private qmEdgeKeep: SteadyEdgeKeepSession | null = null;
  private qmPointerId: number | null = null;
  private qmHoldTimer: ReturnType<typeof setTimeout> | null = null;
  private qmHoldAnchor: LocalPoint | null = null;
  private qmRawPoints: SteadyRawPoint[] = [];
  private qmLockedShape: SteadyFittedShape | null = null;
  private qmCallbacks: QuickMaskShapeCallbacks | null = null;

  private clearPaintTimer(): void {
    if (this.paintHoldTimer !== null) {
      clearTimeout(this.paintHoldTimer);
      this.paintHoldTimer = null;
    }
  }

  private clearQmTimer(): void {
    if (this.qmHoldTimer !== null) {
      clearTimeout(this.qmHoldTimer);
      this.qmHoldTimer = null;
    }
  }

  disposePaint(): void {
    this.clearPaintTimer();
    this.paintEdgeKeep?.dispose();
    this.paintEdgeKeep = null;
    this.paintPointerId = null;
    this.paintHoldAnchor = null;
    this.paintRawPoints = [];
    this.paintLockedShape = null;
    this.paintCallbacks = null;
    clearSteadyShapeGuide();
  }

  disposeQuickMask(): void {
    this.clearQmTimer();
    this.qmEdgeKeep?.dispose();
    this.qmEdgeKeep = null;
    this.qmPointerId = null;
    this.qmHoldAnchor = null;
    this.qmRawPoints = [];
    this.qmLockedShape = null;
    this.qmCallbacks = null;
    clearSteadyShapeGuide();
  }

  disposeAll(): void {
    this.disposePaint();
    this.disposeQuickMask();
  }

  isPaintShapeLocked(pointerId: number): boolean {
    return this.paintPointerId === pointerId && this.paintLockedShape !== null;
  }

  isQuickMaskShapeLocked(pointerId: number): boolean {
    return this.qmPointerId === pointerId && this.qmLockedShape !== null;
  }

  // ── Layer / Layer-Mask Paint Strokes ───────────────────────────────────────

  beginPaintStroke(params: {
    readonly tool: ToolId;
    readonly options: ToolOptionsState;
    readonly compositor: Compositor | null;
    readonly document: EditorDocument | null;
    readonly target: DrawableTarget;
    readonly session: StrokeSession;
    readonly startDocPoint: LocalPoint;
    readonly clientPoint: LocalPoint;
    readonly initialSample: BrushSample;
    readonly zoom: number;
    readonly callbacks: PaintShapeCallbacks;
  }): void {
    this.disposePaint();
    const { tool, options, compositor, document, target, session, startDocPoint, clientPoint, initialSample, zoom, callbacks } = params;
    if (session.straightSegment || !isSteadyEnabled(tool, options)) return;

    this.paintPointerId = session.pointerId;
    this.paintCallbacks = callbacks;

    if (steadyEdgeKeepActive(tool, options, target.kind === 'mask', false) && compositor && document) {
      const attachEdgeKeep = (runtime: SteadyRuntime) => {
        if (this.paintPointerId !== session.pointerId || callbacks.getSession() !== session) return;
        const edgeKeep = runtime.createSteadyEdgeKeepSession({
          compositor,
          document,
          target,
          backupId: session.backupId,
          startDocPoint,
          brushSize: options.brushSize,
          zoom,
        });
        if (!edgeKeep) return;
        this.paintEdgeKeep = edgeKeep;
        runtime.setStrokeCoverageMask(session.stroke, edgeKeep.alphaAt);
        edgeKeep.ensureCovered(combinedStrokeDirtyRect([session.stroke, ...session.mirrorStrokes]));
      };
      const syncRuntime = steadyRuntimeIfLoaded();
      if (syncRuntime) {
        attachEdgeKeep(syncRuntime);
      } else {
        void loadSteadyRuntime().then((runtime) => {
          attachEdgeKeep(runtime);
          const currentTarget = callbacks.getTarget();
          const currentSession = callbacks.getSession();
          if (this.paintEdgeKeep && currentTarget && currentSession === session) {
            callbacks.flushStroke(currentTarget, currentSession, true);
          }
        }).catch(() => undefined);
      }
    }

    if (steadyHoldShapeActive(tool, options)) {
      void loadSteadyRuntime();
      this.paintRawPoints = [{ x: initialSample.x, y: initialSample.y, pressure: initialSample.pressure }];
      this.paintHoldAnchor = { x: clientPoint.x, y: clientPoint.y };
      this.armPaintHoldTimer(session.pointerId);
    }
  }

  /**
   * Returns `true` when the stroke is in hold-still shape turn/stretch mode (caller skips normal freehand append).
   * Returns `false` for normal freehand continuation after updating hold tracking & edge-keep coverage.
   */
  movePaintStroke(params: {
    readonly pointerId: number;
    readonly clientPoint: LocalPoint;
    readonly docPoint: LocalPoint;
    readonly layerPoint: LocalPoint;
    readonly pressure: number;
    readonly shiftKey: boolean;
  }): boolean {
    if (this.paintPointerId !== params.pointerId) return false;

    if (this.paintLockedShape) {
      const runtime = steadyRuntimeIfLoaded();
      if (runtime) {
        this.applyPaintShape(runtime, this.paintLockedShape, params.layerPoint, params.shiftKey);
      }
      return true;
    }

    if (this.paintHoldAnchor) {
      this.paintRawPoints.push({ x: params.layerPoint.x, y: params.layerPoint.y, pressure: params.pressure });
      const movedScreen = Math.hypot(params.clientPoint.x - this.paintHoldAnchor.x, params.clientPoint.y - this.paintHoldAnchor.y);
      if (movedScreen > HOLD_SLOP_PX) {
        this.paintHoldAnchor = { x: params.clientPoint.x, y: params.clientPoint.y };
        this.armPaintHoldTimer(params.pointerId);
      }
    }
    return false;
  }

  ensurePaintEdgeKeepCovered(session: StrokeSession): void {
    if (!this.paintEdgeKeep || this.paintPointerId !== session.pointerId) return;
    this.paintEdgeKeep.ensureCovered(combinedPendingStrokeDirtyRect([session.stroke, ...session.mirrorStrokes]));
  }

  /**
   * Refines full-size boundary pixels before History captures tiles, re-flushing the stroke if refined.
   */
  preparePaintFinish(session: StrokeSession, target: DrawableTarget): void {
    this.clearPaintTimer();
    clearSteadyShapeGuide();
    if (!this.paintEdgeKeep || this.paintPointerId !== session.pointerId) return;
    const dirtyRect = combinedStrokeDirtyRect([session.stroke, ...session.mirrorStrokes]);
    if (this.paintEdgeKeep.refineFullSize(dirtyRect) && this.paintCallbacks) {
      this.paintCallbacks.restoreBackup(target, session.backupId);
      this.paintCallbacks.flushStroke(target, session, true);
    }
  }

  private armPaintHoldTimer(pointerId: number): void {
    this.clearPaintTimer();
    this.paintHoldTimer = setTimeout(() => {
      this.paintHoldTimer = null;
      if (this.paintPointerId !== pointerId || this.paintLockedShape) return;
      const run = (runtime: SteadyRuntime) => {
        if (this.paintPointerId !== pointerId || this.paintLockedShape) return;
        const cb = this.paintCallbacks;
        const session = cb?.getSession();
        const target = cb?.getTarget();
        if (!cb || !session || !target || session.pointerId !== pointerId) return;
        const fitted = runtime.fitSteadyShape(this.paintRawPoints, cb.getZoom());
        if (!fitted) return;
        this.paintLockedShape = fitted;
        this.applyPaintShape(runtime, fitted, fitted.handle, false);
      };
      const syncRuntime = steadyRuntimeIfLoaded();
      if (syncRuntime) run(syncRuntime);
      else void loadSteadyRuntime().then(run).catch(() => undefined);
    }, HOLD_MS);
  }

  private applyPaintShape(
    runtime: SteadyRuntime,
    shape: SteadyFittedShape,
    handleLayer: LocalPoint,
    shiftKey: boolean,
  ): void {
    const cb = this.paintCallbacks;
    const session = cb?.getSession();
    const target = cb?.getTarget();
    const document = cb?.getDocument();
    if (!cb || !session || !target || !document) return;

    const evaluated = runtime.evaluateSteadyShape(shape, handleLayer, shiftKey);
    const first = evaluated.samples[0];
    if (!first) return;

    cb.restoreBackup(target, session.backupId);
    const deferCpu = Boolean(session.gpuStrokeKey) && !this.paintEdgeKeep;
    const paintOptions = cb.getPaintOptions(deferCpu);
    const selection = document.selection ?? null;

    const nextStroke = beginBrushStroke(
      target.width,
      target.height,
      target.offset,
      first,
      paintOptions,
      selection,
      target.layer,
    );
    const mirrorOpts = mirrorBrushOptions(paintOptions, session.symmetryMode, session.radialSymmetry, true);
    const nextMirrors = mirrorSourceSamples(
      target.layer,
      document.width,
      document.height,
      first,
      session.symmetryMode,
      session.radialSymmetry,
    ).map((sample, idx) => forkBrushStroke(nextStroke, sample, mirrorOpts[idx] ?? paintOptions, selection));

    const moveMirrorOpts = mirrorBrushOptions(paintOptions, session.symmetryMode, session.radialSymmetry);
    for (let i = 1; i < evaluated.samples.length; i += 1) {
      const sample = evaluated.samples[i]!;
      extendBrushStroke(nextStroke, sample, paintOptions, selection, true);
      const mirrors = mirrorSourceSamples(
        target.layer,
        document.width,
        document.height,
        sample,
        session.symmetryMode,
        session.radialSymmetry,
      );
      for (let m = 0; m < nextMirrors.length; m += 1) {
        const ms = nextMirrors[m];
        const mSample = mirrors[m];
        if (ms && mSample) extendBrushStroke(ms, mSample, moveMirrorOpts[m] ?? paintOptions, selection, true);
      }
    }

    if (this.paintEdgeKeep) {
      runtime.setStrokeCoverageMask(nextStroke, this.paintEdgeKeep.alphaAt);
      this.paintEdgeKeep.ensureCovered(combinedStrokeDirtyRect([nextStroke, ...nextMirrors]));
    }

    session.stroke = nextStroke;
    session.mirrorStrokes = nextMirrors;
    session.lastRaw = evaluated.samples[evaluated.samples.length - 1] ?? first;
    session.pendingFrameFlush = false;

    cb.flushStroke(target, session, true);

    setSteadyShapeGuide({
      documentId: document.id,
      kind: shape.kind,
      points: evaluated.samples.map((s) => sourceToDocumentPoint(target.layer, s)),
      anchor: sourceToDocumentPoint(target.layer, shape.anchor),
      handle: sourceToDocumentPoint(target.layer, evaluated.handle),
      closed: evaluated.closed,
    });
  }

  // ── Quick Mask Paint Strokes ───────────────────────────────────────────────

  beginQuickMaskStroke(params: {
    readonly tool: ToolId;
    readonly options: ToolOptionsState;
    readonly compositor: Compositor | null;
    readonly document: EditorDocument;
    readonly session: QuickMaskStrokeSession;
    readonly startDocPoint: LocalPoint;
    readonly clientPoint: LocalPoint;
    readonly initialSample: BrushSample;
    readonly zoom: number;
    readonly callbacks: QuickMaskShapeCallbacks;
  }): void {
    this.disposeQuickMask();
    const { tool, options, compositor, document, session, startDocPoint, clientPoint, initialSample, zoom, callbacks } = params;
    if (!isSteadyEnabled(tool, options)) return;

    this.qmPointerId = session.pointerId;
    this.qmCallbacks = callbacks;

    if (steadyEdgeKeepActive(tool, options, false, true) && compositor) {
      const attachEdgeKeep = (runtime: SteadyRuntime) => {
        if (this.qmPointerId !== session.pointerId) return;
        const live = callbacks.getSession();
        if (!live || live.pointerId !== session.pointerId) return;
        const edgeKeep = runtime.createSteadyEdgeKeepSession({
          compositor,
          document,
          target: null,
          backupId: null,
          startDocPoint,
          brushSize: options.brushSize,
          zoom,
        });
        if (!edgeKeep) return;
        this.qmEdgeKeep = edgeKeep;
        runtime.setStrokeCoverageMask(live.stroke, edgeKeep.alphaAt);
        edgeKeep.ensureCovered(strokeDirtyRect(live.stroke));
      };
      const syncRuntime = steadyRuntimeIfLoaded();
      if (syncRuntime) {
        attachEdgeKeep(syncRuntime);
      } else {
        void loadSteadyRuntime().then((runtime) => {
          attachEdgeKeep(runtime);
          const live = callbacks.getSession();
          if (this.qmEdgeKeep && live && live.pointerId === session.pointerId) {
            callbacks.setSession({ ...live, revision: live.revision + 1 });
          }
        }).catch(() => undefined);
      }
    }

    if (steadyHoldShapeActive(tool, options)) {
      void loadSteadyRuntime();
      this.qmRawPoints = [{ x: initialSample.x, y: initialSample.y, pressure: initialSample.pressure }];
      this.qmHoldAnchor = { x: clientPoint.x, y: clientPoint.y };
      this.armQmHoldTimer(session.pointerId);
    }
  }

  moveQuickMaskStroke(params: {
    readonly pointerId: number;
    readonly clientPoint: LocalPoint;
    readonly docPoint: LocalPoint;
    readonly pressure: number;
    readonly shiftKey: boolean;
  }): boolean {
    if (this.qmPointerId !== params.pointerId) return false;

    if (this.qmLockedShape) {
      const runtime = steadyRuntimeIfLoaded();
      if (runtime) {
        this.applyQuickMaskShape(runtime, this.qmLockedShape, params.docPoint, params.shiftKey);
      }
      return true;
    }

    if (this.qmHoldAnchor) {
      this.qmRawPoints.push({ x: params.docPoint.x, y: params.docPoint.y, pressure: params.pressure });
      const movedScreen = Math.hypot(params.clientPoint.x - this.qmHoldAnchor.x, params.clientPoint.y - this.qmHoldAnchor.y);
      if (movedScreen > HOLD_SLOP_PX) {
        this.qmHoldAnchor = { x: params.clientPoint.x, y: params.clientPoint.y };
        this.armQmHoldTimer(params.pointerId);
      }
    }
    return false;
  }

  ensureQuickMaskEdgeKeepCovered(session: QuickMaskStrokeSession): void {
    if (!this.qmEdgeKeep || this.qmPointerId !== session.pointerId) return;
    this.qmEdgeKeep.ensureCovered(strokePendingDirtyRect(session.stroke));
  }

  prepareQuickMaskFinish(session: QuickMaskStrokeSession, cancelled: boolean): void {
    this.clearQmTimer();
    clearSteadyShapeGuide();
    if (cancelled || !this.qmEdgeKeep || this.qmPointerId !== session.pointerId) return;
    this.qmEdgeKeep.refineFullSize(strokeDirtyRect(session.stroke));
  }

  private armQmHoldTimer(pointerId: number): void {
    this.clearQmTimer();
    this.qmHoldTimer = setTimeout(() => {
      this.qmHoldTimer = null;
      if (this.qmPointerId !== pointerId || this.qmLockedShape) return;
      const run = (runtime: SteadyRuntime) => {
        if (this.qmPointerId !== pointerId || this.qmLockedShape) return;
        const cb = this.qmCallbacks;
        const session = cb?.getSession();
        if (!cb || !session || session.pointerId !== pointerId) return;
        const fitted = runtime.fitSteadyShape(this.qmRawPoints, cb.getZoom());
        if (!fitted) return;
        this.qmLockedShape = fitted;
        this.applyQuickMaskShape(runtime, fitted, fitted.handle, false);
      };
      const syncRuntime = steadyRuntimeIfLoaded();
      if (syncRuntime) run(syncRuntime);
      else void loadSteadyRuntime().then(run).catch(() => undefined);
    }, HOLD_MS);
  }

  private applyQuickMaskShape(
    runtime: SteadyRuntime,
    shape: SteadyFittedShape,
    handleDoc: LocalPoint,
    shiftKey: boolean,
  ): void {
    const cb = this.qmCallbacks;
    const session = cb?.getSession();
    const document = cb?.getDocument();
    if (!cb || !session || !document) return;

    const evaluated = runtime.evaluateSteadyShape(shape, handleDoc, shiftKey);
    const first = evaluated.samples[0];
    if (!first) return;

    const paintOptions = cb.getPaintOptions(session.kind);
    const nextStroke = beginBrushStroke(
      document.width,
      document.height,
      { x: 0, y: 0 },
      first,
      paintOptions,
      null,
      0,
    );
    for (let i = 1; i < evaluated.samples.length; i += 1) {
      extendBrushStroke(nextStroke, evaluated.samples[i]!, paintOptions, null, true);
    }
    if (this.qmEdgeKeep) {
      runtime.setStrokeCoverageMask(nextStroke, this.qmEdgeKeep.alphaAt);
      this.qmEdgeKeep.ensureCovered(strokeDirtyRect(nextStroke));
    }

    // Fresh session object forces CanvasView's quickMaskTintRef cache to rebuild cleanly over baseSelection.
    cb.setSession({
      ...session,
      stroke: nextStroke,
      lastRaw: evaluated.samples[evaluated.samples.length - 1] ?? first,
      revision: session.revision + 1,
    });

    setSteadyShapeGuide({
      documentId: document.id,
      kind: shape.kind,
      points: evaluated.samples,
      anchor: shape.anchor,
      handle: evaluated.handle,
      closed: evaluated.closed,
    });
  }
}

export function paintLayerPoint(target: DrawableTarget, docPoint: LocalPoint): LocalPoint {
  return documentToSourcePoint(target.layer, docPoint);
}

export function strokeDirtyUnion(a: StrokeDirtyRect | null, b: StrokeDirtyRect | null): StrokeDirtyRect | null {
  if (!a) return b;
  if (!b) return a;
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.w, b.x + b.w);
  const y1 = Math.max(a.y + a.h, b.y + b.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
