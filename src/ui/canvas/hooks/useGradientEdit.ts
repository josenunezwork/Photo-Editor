import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';

import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import { selectionClipTexelShift } from '@/tools/paint/strokeSelectionClip';
import { createGradientPixels, type GradientLine } from '@/tools/paint/gradient';
import { gradientFillSpec } from '@/tools/paint/gradientRamp';
import type { GradientStop } from '@/model/ToolValueTypes';
import { documentToSourcePoint } from '@/lib/layer/layerTransform';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { hasVisibleAlpha, type DrawableTarget } from '@/ui/canvas/pixelOps/coverage';
import { keepCoverageFromBackup } from '@/ui/canvas/pixelOps/keepCoverage';
import { fullLayerHistoryBytes } from '@/ui/canvas/lazyCanvasEditing';
import { paintStrokeCopy } from '@/ui/layout/paintStrokeCopy';

import { copyForRedo, redoWithoutCopy } from './useDrawableTarget';

type EditorState = ReturnType<typeof useEditorStore.getState>;

/** How long changes from the options bar or a color picker gather before they redraw the gradient. */
const GRADIENT_RESTYLE_DELAY_MS = 60;
/** Max unclipped target area for live transparency-locked gradient preview; larger layers restore on release. */
const LIVE_LOCKED_GRADIENT_MAX_PIXELS = 4_000_000;

/** The layer-space rect a translated selection clips the gradient to, or null for the whole drawable. */
function gradientWrittenRect(target: DrawableTarget): { x: number; y: number; w: number; h: number } | null {
  const { selection } = useEditorStore.getState().document ?? {};
  const clipShift = selection ? selectionClipTexelShift(target.layer, target.width, target.height) : null;
  return selection?.bounds && clipShift
    ? { x: selection.bounds.x - clipShift.shiftX, y: selection.bounds.y - clipShift.shiftY, w: selection.bounds.w, h: selection.bounds.h }
    : null;
}

/** Keeps locked layer coverage and removes `srcOver`'s soft-edge rim after a gradient write or interactive preview. */
function keepLockedGradientCoverage(
  target: DrawableTarget,
  backupId: string,
  written: { x: number; y: number; w: number; h: number } | null,
  livePreview: boolean,
): void {
  if (target.kind !== 'layer' || !target.layer.transparencyLocked) return;
  if (livePreview) {
    const area = written ? written.w * written.h : target.width * target.height;
    if (area > LIVE_LOCKED_GRADIENT_MAX_PIXELS) return;
  }
  keepCoverageFromBackup(target, backupId, written, { undoSrcOver: true });
}

/** What the press that drew the line was aimed at; a release onto anything else paints nothing. */
export interface GradientLineOwner {
  readonly expectedDocument: Document;
  readonly layerId: string;
  readonly targetKind: 'layer' | 'mask';
}

/** The gradient on the canvas that can still be changed. It is already in History: changes replace that one step. */
interface GradientSession {
  line: GradientLine;
  document: Document;
  bridge: LayerResourceBridge;
  layerId: string;
  kind: 'layer' | 'mask';
  /** The History step's coalesce key; the session is over once another step is on top. */
  key: string;
  /** Pixels under the gradient, and with it. Both belong to the History step, which frees them. */
  backupId: string;
  finalId: string;
  paintKey: string;
  startContext: EditorState['documentStartContext'];
}

/** Gradient pixels on the layer that no History step owns yet. */
interface GradientPreview {
  readonly pointerId: number;
  readonly target: DrawableTarget;
  readonly backupId: string;
  /** What a cancel puts back: the layer before the press. */
  readonly cancelId: string;
}

interface GradientDrag {
  readonly pointerId: number;
  readonly startLine: GradientLine;
  readonly startStops: readonly GradientStop[];
}

/** The on-canvas handles' way in. A drag previews; only its end writes History. */
export interface GradientEditControls {
  readonly beginDrag: (pointerId: number) => boolean;
  /** False once Escape, Undo or another edit ended the drag under a pointer that is still down. */
  readonly isDragging: () => boolean;
  readonly dragLine: (line: GradientLine) => void;
  readonly dragStops: (stops: GradientStop[]) => void;
  readonly endDrag: () => void;
  readonly cancelDrag: () => boolean;
  /** A keyboard step: moves the line and redraws at once. */
  readonly setLine: (line: GradientLine) => void;
  readonly finish: () => boolean;
}

export interface GradientEditPorts {
  readonly activeTool: EditorState['activeTool'];
  readonly document: Document | null;
  readonly toolOptions: EditorState['toolOptions'];
  readonly foregroundColor: string;
  readonly backgroundColor: string;
  readonly dirtyRef: MutableRefObject<boolean>;
  readonly blocked: boolean;
  readonly getDrawableTarget: () => DrawableTarget | null;
  readonly copyTarget: (target: DrawableTarget, backupId: string) => void;
  readonly restoreTarget: (target: DrawableTarget, backupId: string) => void;
  readonly applyImage: (target: DrawableTarget, pixels: Uint8Array, opacity: number) => void;
  /** True, with the backup already freed, when the fill changed no pixel. */
  readonly discardUnchanged: (
    target: DrawableTarget, backupId: string, within: { x: number; y: number; w: number; h: number } | null,
  ) => boolean;
  readonly commitCompletedResourceCommand: EditorState['commitCompletedResourceCommand'];
  readonly showToast: (message: string, tone: 'info') => void;
}

const GRADIENT_HISTORY_LABELS = {
  linear: 'Linear gradient',
  radial: 'Radial gradient',
  conical: 'Conical gradient',
  reflected: 'Reflected gradient',
} as const satisfies Record<EditorState['toolOptions']['gradientShape'], string>;

type GradientLook = Pick<GradientEditPorts, 'toolOptions' | 'foregroundColor' | 'backgroundColor'>;

/** Everything that decides the painted pixels besides the line, so an unrelated option never redraws it. */
function gradientPaintKey({ toolOptions: options, foregroundColor, backgroundColor }: GradientLook): string {
  return JSON.stringify([
    options.gradientShape, options.gradientColorMode, options.gradientBlendSpace, options.gradientReverse,
    options.gradientDither, options.fillOpacity,
    options.gradientColorMode === 'custom'
      ? options.gradientStops.map((stop) => [stop.offset, stop.color, stop.opacity])
      : [foregroundColor, options.gradientColorMode === 'fg-bg' ? backgroundColor : null],
  ]);
}

/**
 * The Gradient tool's paint, from the first drag to the last tweak.
 *
 * A drag shows the real pixels, restored from a backup when it is cancelled. The release writes one
 * History step, and the line then stays on the canvas: moving an end or a color stop, or changing an
 * option, repaints from the same backup and replaces that step, so one Undo always removes the
 * gradient. Any other edit, Undo, or tool ends the session with the pixels as they are.
 */
export function useGradientEdit(ports: GradientEditPorts) {
  const portsRef = useRef(ports);
  portsRef.current = ports;
  const sessionRef = useRef<GradientSession | null>(null);
  const previewRef = useRef<GradientPreview | null>(null);
  const dragRef = useRef<GradientDrag | null>(null);
  const frameRef = useRef(0);
  const restyleTimerRef = useRef(0);
  const [line, setLine] = useState<GradientLine | null>(null);

  /** Paints the ramp over what the target holds now. Null: this fill needs the CPU and `gpuOnly` was asked. */
  const paint = useCallback((
    target: DrawableTarget, source: GradientLine, gpuOnly: boolean, beforeWrite: () => void,
  ): 'painted' | 'empty' | null => {
    const { applyImage, backgroundColor, dirtyRef, foregroundColor, toolOptions } = portsRef.current;
    const { document, resourceBridge: bridge } = useEditorStore.getState();
    const layerLine = {
      start: documentToSourcePoint(target.layer, source.start),
      end: documentToSourcePoint(target.layer, source.end),
    };
    if (layerLine.start.x === layerLine.end.x && layerLine.start.y === layerLine.end.y) return 'empty';
    if (toolOptions.fillOpacity <= 0) return 'empty';
    const options = {
      shape: toolOptions.gradientShape,
      colorMode: toolOptions.gradientColorMode,
      blendSpace: toolOptions.gradientBlendSpace,
      reverse: toolOptions.gradientReverse,
      dither: toolOptions.gradientDither,
      stops: toolOptions.gradientStops,
      maskInverted: target.kind === 'mask' && target.layer.maskProperties?.inverted === true,
    };
    const selection = document?.selection ?? null;
    const clipShift = selection ? selectionClipTexelShift(target.layer, target.width, target.height) : null;
    // The shader draws the ramp in about a frame; the CPU fill blocks for most of a second at 12 MP.
    // It keeps the fill a shader cannot take: a selection under rotation, scale or a quad, or a ramp past the stop limit.
    const spec = bridge?.applyGradient && (!selection || clipShift)
      ? gradientFillSpec(layerLine, foregroundColor, backgroundColor, options)
      : null;
    if (!spec && gpuOnly) return null;
    const cpuPixels = () => createGradientPixels(target.width, target.height, target.offset, layerLine, foregroundColor, backgroundColor,
      options, selection, target.layer, target.kind);
    const pixels = spec ? null : cpuPixels();
    if (pixels && !hasVisibleAlpha(pixels)) return 'empty';
    beforeWrite();
    const opacity = toolOptions.fillOpacity / 100;
    if (spec && bridge?.applyGradient?.(target.layer.id, target.kind, target.width, target.height, spec, opacity,
      selection && clipShift ? { selection, ...clipShift } : null)) {
      dirtyRef.current = true;
      return 'painted';
    }
    if (gpuOnly) return null;
    applyImage(target, pixels ?? cpuPixels(), opacity);
    return 'painted';
  }, []);

  /** The session, or null once anything else changed the photo, the target or the tool. */
  const liveSession = useCallback((): GradientSession | null => {
    const session = sessionRef.current;
    if (!session) return null;
    const store = useEditorStore.getState();
    const target = portsRef.current.getDrawableTarget();
    return store.document === session.document
      && store.resourceBridge === session.bridge
      && !store.quickMaskActive
      && store.history.undoStack.at(-1)?.coalesceKey === session.key
      && target?.layer.id === session.layerId && target.kind === session.kind
      ? session : null;
  }, []);

  const endSession = useCallback((): boolean => {
    window.clearTimeout(restyleTimerRef.current);
    restyleTimerRef.current = 0;
    dragRef.current = null;
    const had = sessionRef.current !== null;
    sessionRef.current = null;
    setLine((current) => current === null ? current : null);
    return had;
  }, []);

  /** Puts the layer back as it was before the press. */
  const cancelPreview = useCallback((pointerId?: number): boolean => {
    const preview = previewRef.current;
    if (!preview || (pointerId !== undefined && preview.pointerId !== pointerId)) return false;
    previewRef.current = null;
    window.cancelAnimationFrame(frameRef.current);
    portsRef.current.restoreTarget(preview.target, preview.cancelId);
    useEditorStore.getState().resourceBridge?.disposeBackup(preview.backupId);
    portsRef.current.dirtyRef.current = true;
    return true;
  }, []);

  /** Copies the pixels under the gradient, which leaves the layer only once the copy's memory is certain. */
  const copyUnder = useCallback((target: DrawableTarget, session: GradientSession | null, backupId: string) => {
    const { copyTarget, restoreTarget } = portsRef.current;
    copyTarget(target, backupId);
    if (!session) return;
    restoreTarget(target, session.backupId);
    // Into the same memory, so this one cannot be refused.
    copyTarget(target, backupId);
  }, []);

  const previewLineRef = useRef<GradientLine | null>(null);
  /** Shows the gradient on the layer. The first call paints at once; later ones paint once per frame. */
  const previewLine = useCallback((next: GradientLine, pointerId: number) => {
    previewLineRef.current = next;
    // A new line: the last gradient is finished as it stands.
    if (!dragRef.current) endSession();
    const repaint = () => {
      const preview = previewRef.current;
      if (!preview || !previewLineRef.current) return;
      portsRef.current.restoreTarget(preview.target, preview.backupId);
      portsRef.current.dirtyRef.current = true;
      const outcome = paint(preview.target, previewLineRef.current, true, () => {});
      if (outcome === null) cancelPreview();
      else if (outcome === 'painted') keepLockedGradientCoverage(preview.target, preview.backupId, gradientWrittenRect(preview.target), true);
    };
    if (previewRef.current) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = window.requestAnimationFrame(repaint);
      return;
    }
    const { blocked, getDrawableTarget } = portsRef.current;
    const target = getDrawableTarget();
    if (!target || blocked) return;
    const session = dragRef.current ? liveSession() : null;
    if (dragRef.current && !session) return;
    const backupId = createId('gradient-backup');
    let staged = false;
    const outcome = paint(target, next, true, () => {
      copyUnder(target, session, backupId);
      staged = true;
    });
    if (!staged) return;
    previewRef.current = { pointerId, target, backupId, cancelId: session?.finalId ?? backupId };
    if (outcome === null) cancelPreview();
    else if (outcome === 'painted') keepLockedGradientCoverage(target, backupId, gradientWrittenRect(target), true);
  }, [cancelPreview, copyUnder, endSession, liveSession, paint]);

  /**
   * Writes the gradient as one History step, or replaces the session's step. The replaced step frees
   * its own backups, so the pixels under the gradient are copied to a fresh one first.
   */
  const write = useCallback((target: DrawableTarget, next: GradientLine, session: GradientSession | null) => {
    const { commitCompletedResourceCommand, copyTarget, discardUnchanged, restoreTarget } = portsRef.current;
    const preview = previewRef.current;
    previewRef.current = null;
    window.cancelAnimationFrame(frameRef.current);
    const backupId = preview?.backupId ?? createId('gradient-backup');
    let staged = false;
    const stage = () => {
      if (preview) restoreTarget(target, backupId);
      else copyUnder(target, session, backupId);
      staged = true;
    };
    const outcome = paint(target, next, false, stage);
    const written = gradientWrittenRect(target);
    // Lock Transparent Pixels: the ramp colors what is there, leaves coverage as it was, and removes srcOver's edge rim.
    if (outcome === 'painted') keepLockedGradientCoverage(target, backupId, written, false);
    if (outcome !== 'painted') {
      if (!session) {
        if (preview) {
          restoreTarget(target, backupId);
          useEditorStore.getState().resourceBridge?.disposeBackup(backupId);
        }
        return;
      }
      // At 0% the step stays, painting nothing, so raising the opacity brings the gradient back.
      if (!staged) stage();
    }
    portsRef.current.dirtyRef.current = true;
    if (!session) {
      if (discardUnchanged(target, backupId, written)) return;
    }
    const finalId = createId('gradient-final');
    const hasFinal = copyForRedo(() => copyTarget(target, finalId));
    const key = session?.key ?? createId('gradient-edit');
    const startContext = session?.startContext ?? useEditorStore.getState().documentStartContext;
    // The replaced step carried the blank canvas back on Undo; its replacement must too.
    if (session && startContext !== null) useEditorStore.setState({ documentStartContext: startContext });
    const { toolOptions } = portsRef.current;
    commitCompletedResourceCommand(
      paintStrokeCopy.historyLabel(GRADIENT_HISTORY_LABELS[toolOptions.gradientShape], target.kind),
      hasFinal ? () => portsRef.current.restoreTarget(target, finalId) : redoWithoutCopy,
      () => portsRef.current.restoreTarget(target, backupId),
      [finalId, backupId],
      fullLayerHistoryBytes(target.width, target.height),
      { coalesceKey: key, consumesFreshCanvas: target.kind === 'layer' },
    );
    const store = useEditorStore.getState();
    // Without the final copy a cancelled handle drag could not put this gradient back, so it is finished as it stands.
    if (!hasFinal || !store.document || !store.resourceBridge || store.history.undoStack.at(-1)?.coalesceKey !== key) {
      endSession();
      return;
    }
    window.clearTimeout(restyleTimerRef.current);
    restyleTimerRef.current = 0;
    sessionRef.current = {
      line: next, document: store.document, bridge: store.resourceBridge, layerId: target.layer.id, kind: target.kind,
      key, backupId, finalId, paintKey: gradientPaintKey(portsRef.current), startContext,
    };
    setLine(next);
  }, [copyUnder, endSession, paint]);

  const rewrite = useCallback((next: GradientLine) => {
    const session = liveSession();
    const target = portsRef.current.getDrawableTarget();
    if (!session || !target || portsRef.current.blocked) {
      cancelPreview();
      if (session) setLine(session.line);
      return;
    }
    try {
      write(target, next, session);
    } catch (error) {
      // Refused: the old gradient is still on the layer, so its handles go back to it.
      setLine(session.line);
      throw error;
    }
  }, [cancelPreview, liveSession, write]);

  /** The release of a new gradient's drag. */
  const commitLine = useCallback((next: GradientLine, expected: GradientLineOwner) => {
    const target = portsRef.current.getDrawableTarget();
    if (
      !target
      || useEditorStore.getState().document !== expected.expectedDocument
      || target.layer.id !== expected.layerId
      || target.kind !== expected.targetKind
    ) {
      cancelPreview();
      return;
    }
    if (portsRef.current.toolOptions.fillOpacity <= 0) {
      cancelPreview();
      portsRef.current.showToast(paintStrokeCopy.zeroOpacityNoPaint, 'info');
      return;
    }
    write(target, next, null);
  }, [cancelPreview, write]);

  const paintKey = ports.activeTool === 'gradient' ? gradientPaintKey(ports) : '';
  const settleRestyle = useCallback(() => {
    if (restyleTimerRef.current === 0) return;
    window.clearTimeout(restyleTimerRef.current);
    restyleTimerRef.current = 0;
    const session = liveSession();
    if (session && gradientPaintKey(portsRef.current) !== session.paintKey) rewrite(session.line);
  }, [liveSession, rewrite]);

  // A color, shape, opacity or stop change redraws the gradient that is still on the canvas.
  useEffect(() => {
    const session = sessionRef.current;
    if (!session || portsRef.current.activeTool !== 'gradient') return;
    const drag = dragRef.current;
    if (drag) {
      if (previewRef.current || paintKey !== session.paintKey) previewLine(previewLineRef.current ?? session.line, drag.pointerId);
      return;
    }
    if (paintKey !== session.paintKey && restyleTimerRef.current === 0) {
      restyleTimerRef.current = window.setTimeout(settleRestyle, GRADIENT_RESTYLE_DELAY_MS);
    }
  }, [paintKey, previewLine, settleRestyle]);

  const { activeTool, document, getDrawableTarget } = ports;
  useEffect(() => {
    if (!sessionRef.current) return;
    if (activeTool !== 'gradient') settleRestyle();
    if (activeTool === 'gradient' && liveSession()) return;
    cancelPreview();
    endSession();
  }, [activeTool, cancelPreview, document, endSession, getDrawableTarget, liveSession, settleRestyle]);

  useEffect(() => () => {
    window.clearTimeout(restyleTimerRef.current);
    window.cancelAnimationFrame(frameRef.current);
  }, []);

  const controls = useMemo((): GradientEditControls => {
    const cancelDrag = (): boolean => {
      const drag = dragRef.current;
      if (!drag) return false;
      dragRef.current = null;
      cancelPreview();
      setLine((current) => current === null ? current : drag.startLine);
      if (portsRef.current.toolOptions.gradientStops !== drag.startStops) {
        useEditorStore.getState().updateToolOptions({ gradientStops: [...drag.startStops] });
      }
      return true;
    };
    return {
      beginDrag: (pointerId) => {
        settleRestyle();
        const session = liveSession();
        if (!session || dragRef.current || portsRef.current.blocked) return false;
        previewLineRef.current = session.line;
        dragRef.current = { pointerId, startLine: session.line, startStops: portsRef.current.toolOptions.gradientStops };
        return true;
      },
      isDragging: () => dragRef.current !== null,
      dragLine: (next) => {
        const drag = dragRef.current;
        if (!drag) return;
        setLine(next);
        previewLine(next, drag.pointerId);
      },
      dragStops: (gradientStops) => {
        if (dragRef.current) useEditorStore.getState().updateToolOptions({ gradientStops });
      },
      endDrag: () => {
        const drag = dragRef.current;
        if (!drag) return;
        dragRef.current = null;
        const session = liveSession();
        const next = previewLineRef.current ?? drag.startLine;
        if (!session || (next === drag.startLine && gradientPaintKey(portsRef.current) === session.paintKey)) {
          cancelPreview();
          return;
        }
        rewrite(next);
      },
      cancelDrag,
      setLine: (next) => {
        if (!dragRef.current) rewrite(next);
      },
      finish: () => {
        settleRestyle();
        return cancelDrag() || endSession();
      },
    };
  }, [cancelPreview, endSession, liveSession, previewLine, rewrite, settleRestyle]);

  /** A roll-back from outside (Undo, a command, a photo opening): the drag is over, not paused. */
  const rollBack = useCallback((pointerId?: number): boolean => {
    if (dragRef.current && (pointerId === undefined || dragRef.current.pointerId === pointerId)) return controls.cancelDrag();
    return cancelPreview(pointerId);
  }, [cancelPreview, controls]);
  const livePointerId = useCallback((): number | null => previewRef.current?.pointerId ?? null, []);

  return { cancelPreview, commitLine, controls, line, livePointerId, previewLine, rollBack };
}
