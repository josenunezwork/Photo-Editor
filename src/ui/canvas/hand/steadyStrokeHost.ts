/** Coordinates Steady hand sessions for `useCanvasInteraction`. Loads with the renderer (`lazyCanvasEditing.ts`); fetches `steadyRuntime` itself. */
import type { Compositor } from '@/engine/Compositor';
import { sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { Document as EditorDocument } from '@/model/Document';
import type { ToolId, ToolOptionsState } from '@/model/EditorValueTypes';
import type { PointShape, Selection, SelectionCombineMode } from '@/model/Selection';
import type { BrushOptions, BrushSample } from '@/tools/paint/brush';
import type { QuickMaskStrokeSession } from '@/tools/paint/quickMaskStroke';
import { mirrorBrushOptions, mirrorSourceSamples } from '@/tools/paint/symmetry';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import type { ConvolveSession, StrokeSession } from '@/ui/canvas/hooks/interactionTypes';
import { beginBrushStroke, combinedPendingStrokeDirtyRect, combinedStrokeDirtyRect, extendBrushStroke, forkBrushStroke, strokeDirtyRect, strokePendingDirtyRect } from '@/ui/canvas/lazyCanvasEditing';
import type { DrawableTarget } from '@/ui/canvas/pixelOps/coverage';
import type { SteadyEdgeKeepSession } from './steadyEdgeKeep';
import { loadSteadyRuntime, steadyRuntimeIfLoaded, type SteadyRuntime } from './steadyLoad';
import { isSteadyEnabled, steadyEdgeKeepActive, steadyHoldShapeActive } from './steadyOptions';
import { clearSteadyLassoMorph, clearSteadyShapeGuide, setSteadyShapeGuide } from './steadyOverlay';
import type { SteadyFittedShape, SteadyRawPoint } from './steadyShape';

export interface SteadyLassoScheduleParams {
  readonly compositor: Compositor; readonly documentBeforeCommit: EditorDocument; readonly documentAfterDrawn: EditorDocument;
  readonly drawnPoints: readonly PointShape[]; readonly zoom: number; readonly featherRadius: number; readonly combineMode: SelectionCombineMode;
  readonly applySelection: (selection: Selection, mode: SelectionCombineMode, label: string) => void;
  readonly beginBusyOverlay?: (onCancel: () => void, label: string) => () => void;
}
interface PaintCb {
  readonly getSession: () => StrokeSession | null; readonly getTarget: () => DrawableTarget | null; readonly getDocument: () => EditorDocument | null;
  readonly getZoom: () => number; readonly getPaintOptions: (defer: boolean) => BrushOptions;
  readonly restoreBackup: (target: DrawableTarget, backupId: string) => void; readonly flushStroke: (target: DrawableTarget, session: StrokeSession, clear: boolean) => void;
}
interface QmCb {
  readonly getSession: () => QuickMaskStrokeSession | null; readonly setSession: (next: QuickMaskStrokeSession) => void;
  readonly getDocument: () => EditorDocument | null; readonly getZoom: () => number; readonly getPaintOptions: (kind: QuickMaskStrokeSession['kind']) => BrushOptions;
}
interface ConvolveCb {
  readonly getSession: () => ConvolveSession | null; readonly getTarget: () => DrawableTarget | null;
  readonly restoreBackup: (target: DrawableTarget, backupId: string) => void;
  readonly flushStroke: (target: DrawableTarget, session: ConvolveSession, opacity?: number, presentAfter?: boolean) => void;
}
export interface ConvolveSteadyMeta {
  readonly compositor: Compositor; readonly document: EditorDocument;
  readonly startDocPoint: LocalPoint; readonly brushSize: number; readonly zoom: number;
}
export interface ConvolveSteadyFinishTask {
  readonly needsColdStart: boolean;
  readonly getEdgeKeep: () => SteadyEdgeKeepSession | null;
  readonly setEdgeKeep: (next: SteadyEdgeKeepSession) => void;
  readonly meta: ConvolveSteadyMeta;
  readonly dispose: () => void;
}
interface ActiveStroke {
  readonly kind: 'paint' | 'qm' | 'convolve'; readonly pointerId: number; edgeKeep: SteadyEdgeKeepSession | null;
  holdTimer: ReturnType<typeof setTimeout> | null; holdAnchor: LocalPoint | null; rawPoints: SteadyRawPoint[]; lockedShape: SteadyFittedShape | null;
  readonly getZoom: () => number; readonly applyShape: (rt: SteadyRuntime, shape: SteadyFittedShape, handle: LocalPoint, shiftKey: boolean) => void;
  readonly finishHooks?: Pick<PaintCb, 'restoreBackup' | 'flushStroke'>;
  readonly convolveHooks?: Pick<ConvolveCb, 'restoreBackup' | 'flushStroke'>;
  readonly convolveMeta?: ConvolveSteadyMeta;
  runtimePending?: boolean;
  convolveReflushed?: boolean;
}

export class SteadyStrokeHost {
  private lassoAbort: AbortController | null = null;
  private convolveRefineCancel: (() => void) | null = null;
  private active: ActiveStroke | null = null;

  scheduleLassoSnap(params: SteadyLassoScheduleParams): void {
    this.cancelLassoSnap();
    const c = new AbortController(); this.lassoAbort = c;
    const cancel = () => { if (this.lassoAbort === c) this.lassoAbort = null; c.abort(); clearSteadyLassoMorph(); };
    void loadSteadyRuntime().then((rt) => (c.signal.aborted ? false : rt.runSteadyLassoSnap({ ...params, signal: c.signal, cancel }))).catch(() => undefined).finally(() => { if (this.lassoAbort === c) this.lassoAbort = null; });
  }
  cancelLassoSnap(): boolean { const a = this.lassoAbort; if (!a) return false; this.lassoAbort = null; a.abort(); clearSteadyLassoMorph(); return true; }
  registerConvolveRefineCancel(cancel: (() => void) | null): void { this.convolveRefineCancel = cancel; }
  cancelConvolveRefine(): boolean { const c = this.convolveRefineCancel; if (!c) return false; this.convolveRefineCancel = null; c(); return true; }
  private clearActive(kind?: 'paint' | 'qm' | 'convolve'): void {
    if (!this.active || (kind && this.active.kind !== kind)) return;
    if (this.active.holdTimer !== null) clearTimeout(this.active.holdTimer);
    this.active.edgeKeep?.dispose(); this.active = null; clearSteadyShapeGuide();
  }
  disposePaint(): void { this.clearActive('paint'); }
  disposeQuickMask(): void { this.clearActive('qm'); }
  disposeConvolve(): void { this.clearActive('convolve'); }
  disposeAll(): void { this.cancelLassoSnap(); this.cancelConvolveRefine(); this.clearActive(); }
  isPaintShapeLocked(id: number): boolean { return this.active?.kind === 'paint' && this.active.pointerId === id && this.active.lockedShape !== null; }
  isQuickMaskShapeLocked(id: number): boolean { return this.active?.kind === 'qm' && this.active.pointerId === id && this.active.lockedShape !== null; }

  private startActive(state: ActiveStroke, hold: boolean, initial: BrushSample | null, client: LocalPoint | null, attach: ((rt: SteadyRuntime, isAsync: boolean) => void) | null): void {
    this.cancelLassoSnap(); this.clearActive(); this.active = state;
    if (attach) { const rt = steadyRuntimeIfLoaded(); if (rt) attach(rt, false); else void loadSteadyRuntime().then((loaded) => attach(loaded, true)).catch(() => undefined); }
    if (hold && initial && client) { void loadSteadyRuntime(); state.rawPoints = [{ x: initial.x, y: initial.y, pressure: initial.pressure }]; state.holdAnchor = { x: client.x, y: client.y }; this.armHold(state); }
  }
  private armHold(state: ActiveStroke): void {
    if (state.holdTimer !== null) clearTimeout(state.holdTimer);
    state.holdTimer = setTimeout(() => {
      state.holdTimer = null;
      const run = (rt: SteadyRuntime) => { if (this.active !== state || state.lockedShape) return; const fitted = rt.fitSteadyShape(state.rawPoints, state.getZoom()); if (fitted) { state.lockedShape = fitted; state.applyShape(rt, fitted, fitted.handle, false); } };
      const rt = steadyRuntimeIfLoaded(); if (rt) run(rt); else void loadSteadyRuntime().then(run).catch(() => undefined);
    }, 500);
  }
  private moveActive(kind: 'paint' | 'qm', id: number, client: LocalPoint, draw: LocalPoint, pressure: number, shiftKey: boolean): boolean {
    const s = this.active; if (!s || s.kind !== kind || s.pointerId !== id) return false;
    if (s.lockedShape) { const rt = steadyRuntimeIfLoaded(); if (rt) s.applyShape(rt, s.lockedShape, draw, shiftKey); return true; }
    if (s.holdAnchor) { s.rawPoints.push({ x: draw.x, y: draw.y, pressure }); if (Math.hypot(client.x - s.holdAnchor.x, client.y - s.holdAnchor.y) > 5) { s.holdAnchor = { x: client.x, y: client.y }; this.armHold(s); } }
    return false;
  }

  beginPaintStroke(p: { readonly tool: ToolId; readonly options: ToolOptionsState; readonly compositor: Compositor | null; readonly document: EditorDocument | null; readonly target: DrawableTarget; readonly session: StrokeSession; readonly startDocPoint: LocalPoint; readonly clientPoint: LocalPoint; readonly initialSample: BrushSample; readonly zoom: number; readonly callbacks: PaintCb }): void {
    if (p.session.straightSegment || !isSteadyEnabled(p.tool, p.options)) { this.cancelLassoSnap(); this.clearActive('paint'); return; }
    const state: ActiveStroke = {
      kind: 'paint', pointerId: p.session.pointerId, edgeKeep: null, holdTimer: null, holdAnchor: null, rawPoints: [], lockedShape: null, getZoom: p.callbacks.getZoom, finishHooks: p.callbacks,
      applyShape: (rt, shape, handle, shiftKey) => {
        const live = p.callbacks.getSession(), tgt = p.callbacks.getTarget(), doc = p.callbacks.getDocument(); if (!live || !tgt || !doc) return;
        const ev = rt.evaluateSteadyShape(shape, handle, shiftKey), first = ev.samples[0]; if (!first) return;
        p.callbacks.restoreBackup(tgt, live.backupId);
        const opts = p.callbacks.getPaintOptions(Boolean(live.gpuStrokeKey) && !state.edgeKeep), sel = doc.selection ?? null;
        const next = beginBrushStroke(tgt.width, tgt.height, tgt.offset, first, opts, sel, tgt.layer);
        const mOpts = mirrorBrushOptions(opts, live.symmetryMode, live.radialSymmetry, true), moveOpts = mirrorBrushOptions(opts, live.symmetryMode, live.radialSymmetry);
        const mirrors = mirrorSourceSamples(tgt.layer, doc.width, doc.height, first, live.symmetryMode, live.radialSymmetry).map((ms, i) => forkBrushStroke(next, ms, mOpts[i] ?? opts, sel));
        for (let i = 1, last = ev.samples.length - 1; i <= last; i += 1) {
          const sample = ev.samples[i]!, stampEnd = !ev.closed && i === last;
          extendBrushStroke(next, sample, opts, sel, stampEnd);
          const ms = mirrorSourceSamples(tgt.layer, doc.width, doc.height, sample, live.symmetryMode, live.radialSymmetry);
          mirrors.forEach((m, idx) => { if (ms[idx]) extendBrushStroke(m, ms[idx]!, moveOpts[idx] ?? opts, sel, stampEnd); });
        }
        if (state.edgeKeep) { rt.setStrokeCoverageMask(next, state.edgeKeep.alphaAt); state.edgeKeep.ensureCovered(combinedStrokeDirtyRect([next, ...mirrors])); }
        live.stroke = next; live.mirrorStrokes = mirrors; live.lastRaw = ev.samples.at(-1) ?? first; live.pendingFrameFlush = false; p.callbacks.flushStroke(tgt, live, true);
        setSteadyShapeGuide({ documentId: doc.id, kind: shape.kind, points: ev.samples.map((s) => sourceToDocumentPoint(tgt.layer, s)), anchor: sourceToDocumentPoint(tgt.layer, shape.anchor), handle: sourceToDocumentPoint(tgt.layer, ev.handle), closed: ev.closed });
      },
    };
    const attach = steadyEdgeKeepActive(p.tool, p.options, p.target.kind === 'mask', false) && p.compositor && p.document ? (rt: SteadyRuntime, isAsync: boolean) => {
      if (this.active !== state || p.callbacks.getSession() !== p.session) return;
      const ek = rt.createSteadyEdgeKeepSession({
        compositor: p.compositor!, document: p.document!, target: p.target, startDocPoints: [p.startDocPoint, ...p.session.mirrorStrokes.map((m) => sourceToDocumentPoint(p.target.layer, m.last))], brushSize: p.options.brushSize, zoom: p.zoom,
        withCleanComposite: (refresh) => { const live = p.callbacks.getSession(), tgt = p.callbacks.getTarget(); if (!live || !tgt) { refresh(); return; } p.callbacks.restoreBackup(tgt, live.backupId); refresh(); p.callbacks.flushStroke(tgt, live, true); },
      });
      if (!ek) return;
      state.edgeKeep = ek; rt.setStrokeCoverageMask(p.session.stroke, ek.alphaAt); ek.ensureCovered(combinedStrokeDirtyRect([p.session.stroke, ...p.session.mirrorStrokes]));
      if (isAsync) { const curTgt = p.callbacks.getTarget(), curSess = p.callbacks.getSession(); if (curTgt && curSess === p.session) p.callbacks.flushStroke(curTgt, curSess, true); }
    } : null;
    this.startActive(state, steadyHoldShapeActive(p.tool, p.options), p.initialSample, p.clientPoint, attach);
  }
  movePaintStroke(p: { readonly pointerId: number; readonly clientPoint: LocalPoint; readonly docPoint: LocalPoint; readonly layerPoint: LocalPoint; readonly pressure: number; readonly shiftKey: boolean }): boolean { return this.moveActive('paint', p.pointerId, p.clientPoint, p.layerPoint, p.pressure, p.shiftKey); }
  ensurePaintEdgeKeepCovered(session: StrokeSession, full = false): void { const s = this.active; if (s?.kind === 'paint' && s.pointerId === session.pointerId && s.edgeKeep) { const strokes = [session.stroke, ...session.mirrorStrokes]; s.edgeKeep.ensureCovered(full ? combinedStrokeDirtyRect(strokes) : combinedPendingStrokeDirtyRect(strokes)); } }
  preparePaintFinish(session: StrokeSession, target: DrawableTarget): void {
    const s = this.active; if (!s || s.kind !== 'paint' || s.pointerId !== session.pointerId) return;
    if (s.holdTimer !== null) { clearTimeout(s.holdTimer); s.holdTimer = null; } clearSteadyShapeGuide();
    const dirty = combinedStrokeDirtyRect([session.stroke, ...session.mirrorStrokes]);
    if (!s.edgeKeep?.needsFullSizeRefine(dirty)) return;
    s.finishHooks?.restoreBackup(target, session.backupId); s.edgeKeep.refineFullSize(dirty); s.finishHooks?.flushStroke(target, session, true);
  }
  beginQuickMaskStroke(p: { readonly tool: ToolId; readonly options: ToolOptionsState; readonly compositor: Compositor | null; readonly document: EditorDocument; readonly session: QuickMaskStrokeSession; readonly startDocPoint: LocalPoint; readonly clientPoint: LocalPoint; readonly initialSample: BrushSample; readonly zoom: number; readonly callbacks: QmCb }): void {
    if (!isSteadyEnabled(p.tool, p.options)) { this.cancelLassoSnap(); this.clearActive('qm'); return; }
    const state: ActiveStroke = {
      kind: 'qm', pointerId: p.session.pointerId, edgeKeep: null, holdTimer: null, holdAnchor: null, rawPoints: [], lockedShape: null, getZoom: p.callbacks.getZoom,
      applyShape: (rt, shape, handle, shiftKey) => {
        const live = p.callbacks.getSession(), doc = p.callbacks.getDocument(); if (!live || !doc) return;
        const ev = rt.evaluateSteadyShape(shape, handle, shiftKey), first = ev.samples[0]; if (!first) return;
        const opts = p.callbacks.getPaintOptions(live.kind), next = beginBrushStroke(doc.width, doc.height, { x: 0, y: 0 }, first, opts, null, 0);
        for (let i = 1, last = ev.samples.length - 1; i <= last; i += 1) extendBrushStroke(next, ev.samples[i]!, opts, null, !ev.closed && i === last);
        if (state.edgeKeep) { rt.setStrokeCoverageMask(next, state.edgeKeep.alphaAt); state.edgeKeep.ensureCovered(strokeDirtyRect(next)); }
        p.callbacks.setSession({ ...live, stroke: next, lastRaw: ev.samples.at(-1) ?? first, revision: live.revision + 1 });
        setSteadyShapeGuide({ documentId: doc.id, kind: shape.kind, points: ev.samples, anchor: shape.anchor, handle: ev.handle, closed: ev.closed });
      },
    };
    const attach = steadyEdgeKeepActive(p.tool, p.options, false, true) && p.compositor ? (rt: SteadyRuntime) => {
      if (this.active !== state) return;
      const live = p.callbacks.getSession(); if (!live || live.pointerId !== p.session.pointerId) return;
      const ek = rt.createSteadyEdgeKeepSession({ compositor: p.compositor!, document: p.document, target: null, startDocPoints: [p.startDocPoint], brushSize: p.options.brushSize, zoom: p.zoom });
      if (!ek) return;
      state.edgeKeep = ek; rt.setStrokeCoverageMask(live.stroke, ek.alphaAt); ek.ensureCovered(strokeDirtyRect(live.stroke));
      p.callbacks.setSession({ ...live, revision: live.revision + 1 });
    } : null;
    this.startActive(state, steadyHoldShapeActive(p.tool, p.options), p.initialSample, p.clientPoint, attach);
  }
  moveQuickMaskStroke(p: { readonly pointerId: number; readonly clientPoint: LocalPoint; readonly docPoint: LocalPoint; readonly pressure: number; readonly shiftKey: boolean }): boolean { return this.moveActive('qm', p.pointerId, p.clientPoint, p.docPoint, p.pressure, p.shiftKey); }
  ensureQuickMaskEdgeKeepCovered(session: QuickMaskStrokeSession, full = false): void { const s = this.active; if (s?.kind === 'qm' && s.pointerId === session.pointerId && s.edgeKeep) s.edgeKeep.ensureCovered(full ? strokeDirtyRect(session.stroke) : strokePendingDirtyRect(session.stroke)); }
  prepareQuickMaskFinish(session: QuickMaskStrokeSession, cancelled: boolean): void {
    const s = this.active; if (!s || s.kind !== 'qm' || s.pointerId !== session.pointerId) return;
    if (s.holdTimer !== null) { clearTimeout(s.holdTimer); s.holdTimer = null; } clearSteadyShapeGuide();
    if (!cancelled && s.edgeKeep) { const dirty = strokeDirtyRect(session.stroke); if (s.edgeKeep.needsFullSizeRefine(dirty)) s.edgeKeep.refineFullSize(dirty); }
  }
  beginConvolveStroke(p: { readonly options: ToolOptionsState; readonly compositor: Compositor | null; readonly document: EditorDocument | null; readonly target: DrawableTarget; readonly session: ConvolveSession; readonly startDocPoint: LocalPoint; readonly zoom: number; readonly callbacks: ConvolveCb }): void {
    if (!steadyEdgeKeepActive('blurSharpen', p.options, false, false)) { this.cancelLassoSnap(); this.clearActive('convolve'); return; }
    const convolveMeta: ConvolveSteadyMeta | undefined = p.compositor && p.document
      ? { compositor: p.compositor, document: p.document, startDocPoint: p.startDocPoint, brushSize: p.options.brushSize, zoom: p.zoom }
      : undefined;
    const state: ActiveStroke = {
      kind: 'convolve', pointerId: p.session.pointerId, edgeKeep: null, holdTimer: null, holdAnchor: null, rawPoints: [], lockedShape: null,
      getZoom: () => p.zoom, applyShape: () => undefined, convolveHooks: p.callbacks, convolveMeta,
      runtimePending: Boolean(convolveMeta && !steadyRuntimeIfLoaded()),
    };
    const attach = convolveMeta ? (rt: SteadyRuntime, isAsync: boolean) => {
      if (this.active !== state || p.callbacks.getSession() !== p.session) return;
      state.runtimePending = false;
      const curTgt = p.callbacks.getTarget(); if (!curTgt) return;
      const ek = rt.createSteadyEdgeKeepSession({
        compositor: convolveMeta.compositor, document: convolveMeta.document, target: curTgt, startDocPoints: [convolveMeta.startDocPoint], brushSize: convolveMeta.brushSize, zoom: convolveMeta.zoom,
        withCleanComposite: (refresh) => {
          const live = p.callbacks.getSession(), tgt = p.callbacks.getTarget();
          if (!live || !tgt) { refresh(); return; }
          p.callbacks.restoreBackup(tgt, live.backupId); refresh(); state.convolveReflushed = true; p.callbacks.flushStroke(tgt, live);
        },
      });
      if (!ek) { if (isAsync) p.callbacks.flushStroke(curTgt, p.session, undefined, true); return; }
      state.edgeKeep = ek; rt.setStrokeCoverageMask(p.session.stroke, ek.alphaAt);
      state.convolveReflushed = false; ek.ensureCovered(strokeDirtyRect(p.session.stroke));
      if (isAsync && !state.convolveReflushed) { const liveTgt = p.callbacks.getTarget(), liveSess = p.callbacks.getSession(); if (liveTgt && liveSess === p.session) p.callbacks.flushStroke(liveTgt, liveSess, undefined, true); }
    } : null;
    this.startActive(state, false, null, null, attach);
  }
  isConvolveSteadyPending(session: ConvolveSession): boolean {
    const s = this.active;
    return Boolean(s && s.kind === 'convolve' && s.pointerId === session.pointerId && s.runtimePending);
  }
  ensureConvolveEdgeKeepCovered(session: ConvolveSession, full = false): boolean {
    const s = this.active; if (s?.kind !== 'convolve' || s.pointerId !== session.pointerId || !s.edgeKeep) return false;
    s.convolveReflushed = false; s.edgeKeep.ensureCovered(full ? strokeDirtyRect(session.stroke) : strokePendingDirtyRect(session.stroke));
    return Boolean(s.convolveReflushed);
  }
  takeConvolveFinishTask(session: ConvolveSession): ConvolveSteadyFinishTask | null {
    const s = this.active; if (!s || s.kind !== 'convolve' || s.pointerId !== session.pointerId || !s.convolveMeta) return null;
    const dirty = strokeDirtyRect(session.stroke);
    const needsColdStart = Boolean(s.runtimePending);
    const needsRefine = Boolean(!needsColdStart && s.edgeKeep?.needsFullSizeRefine(dirty));
    if (!needsColdStart && !needsRefine) return null;
    let ek = s.edgeKeep;
    this.active = null;
    return {
      needsColdStart,
      getEdgeKeep: () => ek,
      setEdgeKeep: (next) => { ek?.dispose(); ek = next; },
      meta: s.convolveMeta,
      dispose: () => { ek?.dispose(); ek = null; },
    };
  }
}
