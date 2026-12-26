import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Contrast, RotateCcw } from 'lucide-react';
import { useStore } from 'zustand';

import { APP_NAME } from '@/lib/brand';
import { formatExportBytes } from '@/lib/export/exportByteText';
import { AI_MARK_COPY, aiMadeInExport, aiMarkChoice, chooseAiMark } from '@/lib/layer/aiMark';
import {
  BEFORE_AFTER_DEFAULT_FILM_DURATION_SEC,
  BEFORE_AFTER_DEFAULT_LINE_DURATION_SEC,
  BEFORE_AFTER_DEFAULT_SPLIT,
  BEFORE_AFTER_DURATION_STEP_SEC,
  BEFORE_AFTER_MAX_DURATION_SEC,
  BEFORE_AFTER_MIN_DURATION_SEC,
  beforeAfterFileName,
  beforeAfterFrameCount,
  computeBeforeAfterDimensions,
  computeBeforeAfterSourceLongEdge,
  defaultBeforeAfterShape,
  estimateBeforeAfterBytes,
  type BeforeAfterFormat,
  type BeforeAfterKind,
  type BeforeAfterLabels,
  type BeforeAfterMotionFormat,
  type BeforeAfterShape,
  type BeforeAfterStillFormat,
  type BeforeAfterStillLayout,
} from '@/lib/movingPicture/beforeAfterPlan';
import {
  createBeforeAfterRenderer,
  type BeforeAfterFrameRenderer,
} from '@/lib/movingPicture/beforeAfterRenderer';
import {
  encodeBeforeAfterMotion,
  encodeBeforeAfterStill,
} from '@/lib/movingPicture/movingPictureEncode';
import {
  clampFocus,
  computeCropRect,
  type CropRect,
  type FocalPoint,
} from '@/lib/movingPicture/movingPicturePlan';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Slider, Switch, ToggleGroup } from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

import { BEFORE_AFTER_COPY as COPY } from './beforeAfterCopy';
import {
  beforeAfterSourcesSatisfy,
  captureBeforeAfterSources,
  type CapturedBeforeAfterSources,
} from './beforeAfterSources';
import {
  MotionExportDialogFrame,
  type MotionExportBodyBridge,
} from './MotionExportDialogFrame';
import {
  MotionPlaybackBar,
  type MotionPlaybackBarHandle,
} from './MotionPlaybackBar';
import {
  computePreviewStageDisplay,
  hasFocusMoved,
  prefersReducedMotion,
  useMotionExportJob,
  useMotionPlaybackLoop,
  useMp4Support,
} from './useMotionExportJob';

const WIDTH_CLASS = 'w-[min(880px,calc(100vw-24px))]';
const STAGE_W = 520;
const STAGE_H = 396;
const STAGE_PAD = 16;
const PREVIEW_MAX_SOURCE_EDGE = 960;
const AUTO_MEASURE_GIF_PIXEL_LIMIT = 40_000_000;
const LOAD_RETRIES = 20;
const LOAD_RETRY_MS = 180;
const MAX_LABEL_CHARS = 24;
const SPLIT_GRAB_HALF_PX = 18;

function BeforeAfterBody({ cancelWorkRef, formId, onClose, onFooterState, onSubtitle }: MotionExportBodyBridge<BeforeAfterFormat>) {
  const actions = useCanvasActions();
  const doc = useEditorStore((state) => state.document);
  const undoStack = useEditorStore((state) => state.history.undoStack);
  const aiMarkOn = useStore(aiMarkChoice, (state) => state.on);
  const aiMade = useMemo(() => (doc ? aiMadeInExport(doc) : undefined), [doc]);

  const reducedMotion = useMemo(() => prefersReducedMotion(), []);
  const initialPhase = reducedMotion ? 0.25 : 0;

  const [sources, setSources] = useState<CapturedBeforeAfterSources | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [kind, setKind] = useState<BeforeAfterKind>('film');
  const kindInitializedRef = useRef(false);
  const [durationSec, setDurationSec] = useState<number>(BEFORE_AFTER_DEFAULT_FILM_DURATION_SEC);
  const [shape, setShape] = useState<BeforeAfterShape>(() => defaultBeforeAfterShape(doc?.width ?? 1, doc?.height ?? 1));
  const [stillLayout, setStillLayout] = useState<BeforeAfterStillLayout>('split');
  const [stillSplit, setStillSplit] = useState<number>(BEFORE_AFTER_DEFAULT_SPLIT);
  const [motionFormat, setMotionFormat] = useState<BeforeAfterMotionFormat>('mp4');
  const [stillFormat, setStillFormat] = useState<BeforeAfterStillFormat>('png');
  const [labelsOn, setLabelsOn] = useState(true);
  const [beforeText, setBeforeText] = useState<string>(COPY.beforeDefault);
  const [afterText, setAfterText] = useState<string>(COPY.afterDefault);
  const [showAppMark, setShowAppMark] = useState(false);

  const [focus, setFocus] = useState<FocalPoint>({ x: 0.5, y: 0.5 });
  const [playing, setPlaying] = useState(() => !reducedMotion);
  const [draggingMode, setDraggingMode] = useState<'split' | 'pan' | null>(null);
  const [hoveringDivider, setHoveringDivider] = useState(false);
  const [editingLabels, setEditingLabels] = useState(false);

  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const playbackBarRef = useRef<MotionPlaybackBarHandle>(null);
  const rendererRef = useRef<BeforeAfterFrameRenderer | null>(null);
  const phaseRef = useRef(initialPhase);
  const focusRef = useRef(focus);
  const stillSplitRef = useRef(stillSplit);
  const highResCacheRef = useRef<CapturedBeforeAfterSources | null>(null);
  const pointerDragRef = useRef<{
    readonly mode: 'split' | 'pan';
    readonly startCrop: CropRect;
    readonly startFocus: FocalPoint;
    readonly startClientX: number;
    readonly startClientY: number;
  } | null>(null);

  focusRef.current = focus;
  stillSplitRef.current = stillSplit;

  const labels: BeforeAfterLabels = useMemo(
    () => ({
      enabled: labelsOn,
      beforeText,
      afterText,
      appMarkText: showAppMark ? APP_NAME : null,
    }),
    [afterText, beforeText, labelsOn, showAppMark],
  );
  const labelsRef = useRef(labels);
  labelsRef.current = labels;

  const sourceW = doc?.width ?? sources?.after.width ?? 1;
  const sourceH = doc?.height ?? sources?.after.height ?? 1;
  const mp4TargetDims = useMemo(
    () => computeBeforeAfterDimensions(sourceW, sourceH, shape, 'mp4'),
    [shape, sourceH, sourceW],
  );

  const mp4Supported = useMp4Support(mp4TargetDims, () => setMotionFormat('gif'));

  // Capture read-only Before, After, and step-by-step sources on open without touching the open photo or History.
  useEffect(() => {
    if (!doc) return undefined;
    const controller = new AbortController();
    highResCacheRef.current = null;
    kindInitializedRef.current = false;
    setSources(null);
    setLoadError(null);
    void (async () => {
      for (let attempt = 0; attempt < LOAD_RETRIES && !controller.signal.aborted; attempt += 1) {
        const compositor = shopReadyPort()?.renderer();
        if (compositor) {
          const captured = await captureBeforeAfterSources({
            compositor,
            document: doc,
            undoStack,
            maxEdge: PREVIEW_MAX_SOURCE_EDGE,
            includeSteps: true,
            signal: controller.signal,
          }).catch(() => null);
          if (controller.signal.aborted) return;
          if (captured) {
            setSources(captured);
            setFocus(captured.autoFocus);
            if (!kindInitializedRef.current) {
              if (captured.hasSteps) {
                setKind('film');
                setDurationSec(BEFORE_AFTER_DEFAULT_FILM_DURATION_SEC);
              } else {
                setKind('sliding-line');
                setDurationSec(BEFORE_AFTER_DEFAULT_LINE_DURATION_SEC);
                phaseRef.current = reducedMotion ? 0.26 : 0.22;
                playbackBarRef.current?.setPhase(phaseRef.current);
              }
              kindInitializedRef.current = true;
            }
            return;
          }
        }
        await new Promise((resolve) => setTimeout(resolve, LOAD_RETRY_MS));
      }
      if (!controller.signal.aborted) setLoadError(COPY.loadFailed);
    })();
    return () => { controller.abort(); };
  }, [doc, reducedMotion, undoStack]);

  const effectiveFormat: BeforeAfterFormat = kind === 'still'
    ? stillFormat
    : mp4Supported === false
      ? 'gif'
      : motionFormat;

  const outputDims = useMemo(
    () => computeBeforeAfterDimensions(sourceW, sourceH, shape, effectiveFormat),
    [effectiveFormat, shape, sourceH, sourceW],
  );

  const stageDisplay = useMemo(
    () => computePreviewStageDisplay(outputDims, STAGE_W, STAGE_H, STAGE_PAD),
    [outputDims],
  );

  const aiMadeInFile = effectiveFormat !== 'gif' && aiMarkOn ? aiMade : undefined;
  const previewReady = sources !== null && sources.hasBeforeAfter;

  const settingsKey = useMemo(
    () => [
      doc?.id ?? '',
      doc?.revision ?? 0,
      kind,
      shape,
      effectiveFormat,
      kind === 'still' ? stillLayout : durationSec.toFixed(1),
      kind === 'still' && stillLayout === 'split' ? stillSplit.toFixed(3) : '-',
      focus.x.toFixed(3),
      focus.y.toFixed(3),
      labelsOn ? `${beforeText}|${afterText}` : 'off',
      showAppMark ? APP_NAME : 'no-mark',
      aiMadeInFile ?? 'none',
    ].join('|'),
    [
      afterText, aiMadeInFile, beforeText, doc?.id, doc?.revision, durationSec,
      effectiveFormat, focus.x, focus.y, kind, labelsOn, shape, showAppMark,
      stillLayout, stillSplit,
    ],
  );

  const estimatedBytes = useMemo(
    () => estimateBeforeAfterBytes(outputDims, kind, durationSec, effectiveFormat),
    [durationSec, effectiveFormat, kind, outputDims],
  );

  const ensureExportSources = useCallback(async (signal: AbortSignal): Promise<CapturedBeforeAfterSources> => {
    if (!sources || !doc) throw new Error(COPY.loadFailed);
    const needed = computeBeforeAfterSourceLongEdge(sourceW, sourceH, outputDims);
    const needSteps = kind === 'film' && sources.hasSteps;

    if (beforeAfterSourcesSatisfy(sources, needed, needSteps)) return sources;
    if (beforeAfterSourcesSatisfy(highResCacheRef.current, needed, needSteps)) return highResCacheRef.current!;

    const compositor = shopReadyPort()?.renderer();
    if (!compositor) return sources;

    const reusableExisting = highResCacheRef.current && highResCacheRef.current.sourceLongEdge >= needed - 2
      ? highResCacheRef.current
      : sources.sourceLongEdge >= needed - 2
        ? sources
        : null;

    const fresh = await captureBeforeAfterSources({
      compositor,
      document: doc,
      undoStack,
      maxEdge: needed,
      includeSteps: needSteps,
      existing: reusableExisting,
      stepPlan: sources.stepPlan,
      signal,
    });
    if (!fresh) {
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      return sources;
    }
    highResCacheRef.current = fresh;
    return fresh;
  }, [doc, kind, outputDims, sourceH, sourceW, sources, undoStack]);

  const encodeCurrent = useCallback(async (onProgress: (fraction: number) => void, signal: AbortSignal) => {
    const exportSources = await ensureExportSources(signal);
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

    if (kind === 'still') {
      return encodeBeforeAfterStill(
        {
          format: stillFormat,
          width: outputDims.width,
          height: outputDims.height,
          focus,
          stillLayout,
          stillSplit,
          labels,
          sources: exportSources,
          ...(aiMadeInFile ? { aiMade: aiMadeInFile } : {}),
        },
        onProgress,
        signal,
      );
    }

    const jobMotionFormat: BeforeAfterMotionFormat = mp4Supported === false ? 'gif' : motionFormat;
    return encodeBeforeAfterMotion(
      {
        format: jobMotionFormat,
        kind,
        width: outputDims.width,
        height: outputDims.height,
        durationSec,
        focus,
        labels,
        sources: exportSources,
        ...(aiMadeInFile && jobMotionFormat === 'mp4' ? { aiMade: aiMadeInFile } : {}),
      },
      onProgress,
      signal,
    );
  }, [
    aiMadeInFile, durationSec, ensureExportSources, focus, kind, labels, motionFormat,
    mp4Supported, outputDims.height, outputDims.width, stillFormat, stillLayout, stillSplit,
  ]);

  const shouldAutoMeasure = useMemo(() => {
    if (kind === 'still') return true;
    if (effectiveFormat !== 'gif') return true;
    return beforeAfterFrameCount(durationSec, 'gif') * outputDims.width * outputDims.height <= AUTO_MEASURE_GIF_PIXEL_LIMIT;
  }, [durationSec, effectiveFormat, kind, outputDims.height, outputDims.width]);

  const { activeMeasured, encodeError, handleSave, saveJob, saving } = useMotionExportJob<BeforeAfterFormat>({
    settingsKey,
    effectiveFormat,
    canSave: Boolean(doc && previewReady),
    autoMeasureReady: previewReady && (kind === 'still' || mp4Supported !== null) && draggingMode === null && !editingLabels && shouldAutoMeasure,
    encode: encodeCurrent,
    fileName: () => beforeAfterFileName(doc?.name ?? 'photo', kind, effectiveFormat),
    encodeFailedMessage: COPY.encodeFailed,
    savedNotice: COPY.savedNotice,
    showToast: actions?.showToast,
    onBeforeSave: () => {
      pointerDragRef.current = null;
      setDraggingMode(null);
    },
    onClose,
    cancelWorkRef,
  });

  const sizeReadout = activeMeasured
    ? formatExportBytes(activeMeasured.size)
    : COPY.aboutSize(formatExportBytes(estimatedBytes));

  useEffect(() => {
    const middle = kind === 'still' ? COPY.layouts[stillLayout] : COPY.seconds(durationSec);
    onSubtitle(`${outputDims.width.toString()} × ${outputDims.height.toString()} · ${middle} · ${COPY.formats[effectiveFormat]}`);
  }, [durationSec, effectiveFormat, kind, onSubtitle, outputDims.height, outputDims.width, stillLayout]);

  useEffect(() => {
    onFooterState({
      busy: saving,
      showProgress: saveJob?.showProgress ?? false,
      progressPercent: saveJob?.percent ?? null,
      canSave: previewReady && loadError === null && (kind === 'still' || mp4Supported !== null),
      saveLabel: COPY.saveLabel(effectiveFormat, sizeReadout),
      sizeState: activeMeasured ? 'measured' : 'estimate',
      workingFormat: saveJob?.format ?? effectiveFormat,
    });
  }, [activeMeasured, effectiveFormat, kind, loadError, mp4Supported, onFooterState, previewReady, saveJob, saving, sizeReadout]);

  const drawPreviewAt = useCallback((currentPhase: number) => {
    const canvas = previewCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (ctx && rendererRef.current) {
      rendererRef.current.renderToContext(currentPhase, ctx);
    }
  }, []);

  // Build shared live preview renderer when sources, kind, layout, duration, or preview size change.
  useEffect(() => {
    if (!sources || !sources.hasBeforeAfter) return undefined;
    rendererRef.current?.dispose();
    const renderer = createBeforeAfterRenderer({
      sources,
      kind,
      width: stageDisplay.pixelW,
      height: stageDisplay.pixelH,
      durationSec,
      focus: focusRef.current,
      stillLayout,
      stillSplit: stillSplitRef.current,
      labels: labelsRef.current,
    });
    rendererRef.current = renderer;

    const canvas = previewCanvasRef.current;
    if (canvas) {
      if (canvas.width !== stageDisplay.pixelW || canvas.height !== stageDisplay.pixelH) {
        canvas.width = stageDisplay.pixelW;
        canvas.height = stageDisplay.pixelH;
      }
      const ctx = canvas.getContext('2d');
      if (ctx) renderer.renderToContext(phaseRef.current, ctx);
    }

    return () => {
      renderer.dispose();
      if (rendererRef.current === renderer) rendererRef.current = null;
    };
  }, [durationSec, kind, sources, stageDisplay.pixelH, stageDisplay.pixelW, stillLayout]);

  // Keep focus, split position, and labels in separate effects so slider drags and typing never re-crop steps.
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.setFocus(focus);
    drawPreviewAt(phaseRef.current);
  }, [drawPreviewAt, focus]);

  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.setStillSplit(stillSplit);
    drawPreviewAt(phaseRef.current);
  }, [drawPreviewAt, stillSplit]);

  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.setLabels(labels);
    drawPreviewAt(phaseRef.current);
  }, [drawPreviewAt, labels]);

  useMotionPlaybackLoop({
    enabled: previewReady && kind !== 'still',
    playing,
    durationSec,
    phaseRef,
    playbackBarRef,
    drawPreviewAt,
  });

  const handleTogglePlay = useCallback(() => {
    setPlaying((prev) => {
      if (prev) playbackBarRef.current?.setPhase(phaseRef.current);
      return !prev;
    });
  }, []);

  const handleScrub = useCallback((nextPhase: number) => {
    setPlaying(false);
    phaseRef.current = nextPhase;
    drawPreviewAt(nextPhase);
  }, [drawPreviewAt]);

  const handleSelectKind = useCallback((next: BeforeAfterKind) => {
    setKind(next);
    if (next === 'film') {
      phaseRef.current = reducedMotion ? 0.45 : 0;
      playbackBarRef.current?.setPhase(phaseRef.current);
      if (!reducedMotion) setPlaying(true);
    } else if (next === 'sliding-line') {
      phaseRef.current = reducedMotion ? 0.26 : 0.2;
      playbackBarRef.current?.setPhase(phaseRef.current);
      if (!reducedMotion) setPlaying(true);
    }
  }, [reducedMotion]);

  const isSplitStill = kind === 'still' && stillLayout === 'split';
  const isSideBySideStill = kind === 'still' && stillLayout === 'side-by-side';
  const canPanFrame = !isSideBySideStill
    && Math.abs(sourceW / Math.max(1, sourceH) - outputDims.width / Math.max(1, outputDims.height)) > 0.01;
  const canDragPreview = previewReady && !saving && (isSplitStill || canPanFrame);

  const isNearSplitDivider = useCallback((clientX: number, rect: DOMRect): boolean => {
    const dividerX = rect.left + stillSplitRef.current * rect.width;
    return Math.abs(clientX - dividerX) <= SPLIT_GRAB_HALF_PX;
  }, []);

  const applyPointerDrag = useCallback((
    event: ReactPointerEvent<HTMLCanvasElement>,
    drag: {
      readonly mode: 'split' | 'pan';
      readonly startCrop: CropRect;
      readonly startFocus: FocalPoint;
      readonly startClientX: number;
      readonly startClientY: number;
    },
  ) => {
    const canvas = previewCanvasRef.current;
    if (!canvas || !sources) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    if (drag.mode === 'split') {
      const fraction = (event.clientX - rect.left) / rect.width;
      setStillSplit(Math.min(0.92, Math.max(0.08, fraction)));
      return;
    }

    const dx = (event.clientX - drag.startClientX) / rect.width;
    const dy = (event.clientY - drag.startClientY) / rect.height;
    const nextX = drag.startFocus.x - (dx * drag.startCrop.width) / sources.after.width;
    const nextY = drag.startFocus.y - (dy * drag.startCrop.height) / sources.after.height;
    setFocus(clampFocus({ x: nextX, y: nextY }));
  }, [sources]);

  const isFocusMoved = sources !== null && hasFocusMoved(focus, sources.autoFocus);
  const canReset = (canPanFrame && isFocusMoved) || (isSplitStill && Math.abs(stillSplit - BEFORE_AFTER_DEFAULT_SPLIT) > 0.015);

  const kindUnavailable: Readonly<Record<BeforeAfterKind, boolean>> = {
    film: sources !== null && (!sources.hasBeforeAfter || !sources.hasSteps),
    'sliding-line': sources !== null && !sources.hasBeforeAfter,
    still: sources !== null && !sources.hasBeforeAfter,
  };

  const filmDisabledReason = sources !== null && !sources.hasBeforeAfter
    ? COPY.kinds.film.noEditsReason
    : COPY.kinds.film.noHistoryReason;

  const quietStatusNote = useMemo(() => {
    if (!sources || !sources.hasBeforeAfter) return null;
    if (sources.noStepsReason === 'history-gone') return COPY.historyGoneNotice;
    if (sources.noStepsReason === 'history-gone-using-layers') return COPY.historyGoneLayersNotice;
    if (kind === 'film' && sources.stepCount > 0) {
      return COPY.stepsSummary(sources.stepCount, sources.joinedStepCount);
    }
    return null;
  }, [kind, sources]);

  const previewCursorClass = !canDragPreview
    ? 'block h-full w-full'
    : draggingMode === 'split' || (draggingMode === null && isSplitStill && (!canPanFrame || hoveringDivider))
      ? 'block h-full w-full cursor-ew-resize touch-none'
      : draggingMode === 'pan'
        ? 'block h-full w-full cursor-grabbing touch-none'
        : 'block h-full w-full cursor-grab touch-none';

  const dragHint = !canDragPreview
    ? ''
    : isSplitStill
      ? (canPanFrame ? COPY.splitPanHint : COPY.splitHint)
      : COPY.cropHint;

  return (
    <form
      className="grid grid-cols-[minmax(0,1fr)_288px] gap-5"
      id={formId}
      onSubmit={(event) => {
        event.preventDefault();
        void handleSave();
      }}
    >
      {/* Left column: live preview, playback/split bar, and quiet status note */}
      <div className="flex min-w-0 flex-col gap-2.5">
        <div
          aria-label={COPY.previewLabel}
          className="relative grid w-full place-items-center overflow-hidden rounded-floating bg-canvas"
          data-before-after-stage=""
          role="group"
          style={{ height: STAGE_H }}
        >
          {sources && sources.hasBeforeAfter ? (
            <div
              className="relative overflow-hidden rounded-[2px] shadow-floating"
              style={{ width: stageDisplay.cssW, height: stageDisplay.cssH }}
            >
              <canvas
                className={previewCursorClass}
                data-before-after-preview=""
                height={stageDisplay.pixelH}
                onPointerCancel={() => {
                  pointerDragRef.current = null;
                  setDraggingMode(null);
                }}
                onPointerDown={(event) => {
                  if (!canDragPreview || !sources) return;
                  const rect = event.currentTarget.getBoundingClientRect();
                  const mode: 'split' | 'pan' = isSplitStill && (!canPanFrame || isNearSplitDivider(event.clientX, rect))
                    ? 'split'
                    : 'pan';
                  event.currentTarget.setPointerCapture(event.pointerId);
                  const startCrop = computeCropRect(
                    sources.after.width,
                    sources.after.height,
                    outputDims.width / outputDims.height,
                    focus,
                    0,
                    1,
                  );
                  const drag = {
                    mode,
                    startCrop,
                    startFocus: focus,
                    startClientX: event.clientX,
                    startClientY: event.clientY,
                  };
                  pointerDragRef.current = drag;
                  setDraggingMode(mode);
                  if (mode === 'split') applyPointerDrag(event, drag);
                }}
                onPointerLeave={() => {
                  if (!pointerDragRef.current) setHoveringDivider(false);
                }}
                onPointerMove={(event) => {
                  const drag = pointerDragRef.current;
                  if (drag && canDragPreview) {
                    applyPointerDrag(event, drag);
                    return;
                  }
                  if (isSplitStill && canPanFrame && canDragPreview) {
                    const near = isNearSplitDivider(event.clientX, event.currentTarget.getBoundingClientRect());
                    if (near !== hoveringDivider) setHoveringDivider(near);
                  }
                }}
                onPointerUp={(event) => {
                  if (!pointerDragRef.current) return;
                  pointerDragRef.current = null;
                  setDraggingMode(null);
                  if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                    event.currentTarget.releasePointerCapture(event.pointerId);
                  }
                }}
                ref={previewCanvasRef}
                width={stageDisplay.pixelW}
              />
            </div>
          ) : (
            <div className="max-w-[320px] px-4 text-center text-[12px] leading-5 text-secondary" data-before-after-empty="">
              {loadError ?? (sources && !sources.hasBeforeAfter ? COPY.noEditsNotice : COPY.preparing)}
            </div>
          )}
        </div>

        {kind === 'still' ? (
          <div className="flex min-h-7 items-center gap-2.5 px-0.5">
            {isSplitStill ? (
              <>
                <span className="shrink-0 text-[11px] text-secondary">{COPY.splitLabel}</span>
                <div className="min-w-0 flex-1">
                  <Slider
                    defaultValue={BEFORE_AFTER_DEFAULT_SPLIT}
                    disabled={!previewReady || saving}
                    label={COPY.splitLabel}
                    max={0.92}
                    min={0.08}
                    onChange={(next) => setStillSplit(next)}
                    step={0.01}
                    value={stillSplit}
                    valueText={`${Math.round(stillSplit * 100).toString()}%`}
                  />
                </div>
                <span className="numeric min-w-[38px] shrink-0 text-right text-[11px] text-secondary">
                  {Math.round(stillSplit * 100).toString()}%
                </span>
              </>
            ) : (
              <span aria-hidden="true" className="block h-1" />
            )}
          </div>
        ) : (
          <MotionPlaybackBar
            dataNamespace="before-after"
            disabled={!previewReady || saving}
            durationSec={durationSec}
            durationText={COPY.seconds(durationSec)}
            initialPhase={initialPhase}
            onScrub={handleScrub}
            onTogglePlay={handleTogglePlay}
            pauseLabel={COPY.pause}
            playLabel={COPY.play}
            playing={playing}
            ref={playbackBarRef}
            scrubLabel={COPY.scrubLabel}
          />
        )}

        <div className="flex min-h-5 items-center justify-between gap-2 px-0.5 text-[11px] text-secondary">
          <span className="truncate" data-before-after-note="">
            {quietStatusNote ?? dragHint}
          </span>
          {canReset && sources ? (
            <button
              className="focus-ring inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-primary transition-colors duration-[var(--motion-fast)] hover:bg-control-fill-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-dim"
              data-before-after-reset=""
              type="button"
              {...busyRefusal(saving, () => {
                setFocus(sources.autoFocus);
                if (isSplitStill) setStillSplit(BEFORE_AFTER_DEFAULT_SPLIT);
              })}
            >
              <RotateCcw size={11} />
              {COPY.resetFraming}
            </button>
          ) : null}
        </div>

        {encodeError ? (
          <p className="px-0.5 text-[12px] leading-4 text-ask" role="alert">{encodeError}</p>
        ) : null}
      </div>

      {/* Right column: kind, length/layout, shape, format, labels, and app mark */}
      <div className="flex min-w-0 flex-col gap-3.5">
        <div className="space-y-1.5">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.kind}</div>
          <div aria-label={COPY.kind} className="flex flex-col gap-1.5" role="radiogroup">
            {(['film', 'sliding-line', 'still'] as const).map((value) => {
              const unavailable = kindUnavailable[value];
              const disabled = saving || unavailable;
              const selected = kind === value && !unavailable;
              const copy = COPY.kinds[value];
              const reason = value === 'film' ? filmDisabledReason : copy.noEditsReason;
              return (
                <button
                  aria-checked={selected}
                  className={
                    'flex min-w-0 flex-col items-start gap-0.5 rounded-floating px-3 py-2 text-left '
                    + choiceCard(selected)
                    + (disabled ? ' cursor-not-allowed opacity-dim active:scale-100' : '')
                  }
                  data-before-after-kind={value}
                  key={value}
                  role="radio"
                  type="button"
                  {...busyRefusal(disabled, () => handleSelectKind(value), unavailable ? reason : undefined)}
                >
                  <span className="text-[12px] font-medium leading-4 text-primary">{copy.label}</span>
                  <span className="text-[11px] leading-4 text-secondary">
                    {unavailable ? reason : copy.hint}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {kind === 'still' ? (
          <div className="space-y-1.5">
            <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.layout}</div>
            <ToggleGroup
              coarse="floor"
              items={[
                { disabled: saving, label: COPY.layouts.split, value: 'split' },
                { disabled: saving, label: COPY.layouts['side-by-side'], value: 'side-by-side' },
              ]}
              label={COPY.layout}
              onValueChange={(next) => {
                if (!saving && (next === 'split' || next === 'side-by-side')) setStillLayout(next);
              }}
              value={stillLayout}
            />
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.length}</span>
              <span className="numeric text-[12px] text-primary" data-before-after-duration="">
                {COPY.seconds(durationSec)}
              </span>
            </div>
            <Slider
              defaultValue={kind === 'film' ? BEFORE_AFTER_DEFAULT_FILM_DURATION_SEC : BEFORE_AFTER_DEFAULT_LINE_DURATION_SEC}
              disabled={saving}
              label={COPY.length}
              max={BEFORE_AFTER_MAX_DURATION_SEC}
              min={BEFORE_AFTER_MIN_DURATION_SEC}
              onChange={(next) => {
                if (!saving) {
                  setDurationSec(Math.round(next / BEFORE_AFTER_DURATION_STEP_SEC) * BEFORE_AFTER_DURATION_STEP_SEC);
                }
              }}
              step={BEFORE_AFTER_DURATION_STEP_SEC}
              value={durationSec}
              valueText={COPY.seconds(durationSec)}
            />
          </div>
        )}

        <div className="space-y-1.5">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.shape}</div>
          <ToggleGroup
            coarse="floor"
            items={[
              { disabled: saving, label: COPY.shapes.square, value: 'square' },
              { disabled: saving, label: COPY.shapes.tall, value: 'tall' },
              { disabled: saving, label: COPY.shapes.wide, value: 'wide' },
            ]}
            label={COPY.shape}
            onValueChange={(next) => {
              if (!saving && (next === 'square' || next === 'tall' || next === 'wide')) setShape(next);
            }}
            value={shape}
          />
        </div>

        <div className="space-y-1.5">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.format}</div>
          {kind === 'still' ? (
            <ToggleGroup
              coarse="floor"
              items={[
                { disabled: saving, label: COPY.formats.png, value: 'png' },
                { disabled: saving, label: COPY.formats.jpeg, value: 'jpeg' },
              ]}
              label={COPY.format}
              onValueChange={(next) => {
                if (!saving && (next === 'png' || next === 'jpeg')) setStillFormat(next);
              }}
              value={stillFormat}
            />
          ) : mp4Supported === false ? (
            <p className="text-[12px] leading-4 text-secondary" data-before-after-mp4-unavailable="">
              {COPY.mp4Unavailable}
            </p>
          ) : (
            <ToggleGroup
              coarse="floor"
              items={[
                { disabled: saving, label: COPY.formats.mp4, value: 'mp4' },
                { disabled: saving, label: COPY.formats.gif, value: 'gif' },
              ]}
              label={COPY.format}
              onValueChange={(next) => {
                if (!saving && (next === 'mp4' || next === 'gif')) setMotionFormat(next);
              }}
              value={effectiveFormat}
            />
          )}
        </div>

        <div className="space-y-2 border-t border-hairline pt-2.5">
          <Switch
            checked={labelsOn}
            className="w-full"
            data-before-after-labels-toggle=""
            disabled={saving}
            label={<span className="text-secondary">{COPY.labelsToggle}</span>}
            onChange={(event) => setLabelsOn(event.target.checked)}
            rowClassName="min-h-6"
          />
          {labelsOn ? (
            <div className="grid grid-cols-2 gap-2">
              <input
                aria-label={COPY.beforeFieldLabel}
                className="focus-ring h-7 min-w-0 rounded border border-hairline bg-control-fill px-2 text-[12px] text-primary placeholder:text-muted disabled:opacity-dim"
                data-before-after-label-before=""
                disabled={saving}
                maxLength={MAX_LABEL_CHARS}
                onBlur={() => setEditingLabels(false)}
                onChange={(event) => setBeforeText(event.target.value)}
                onFocus={() => setEditingLabels(true)}
                placeholder={COPY.beforeDefault}
                type="text"
                value={beforeText}
              />
              <input
                aria-label={COPY.afterFieldLabel}
                className="focus-ring h-7 min-w-0 rounded border border-hairline bg-control-fill px-2 text-[12px] text-primary placeholder:text-muted disabled:opacity-dim"
                data-before-after-label-after=""
                disabled={saving}
                maxLength={MAX_LABEL_CHARS}
                onBlur={() => setEditingLabels(false)}
                onChange={(event) => setAfterText(event.target.value)}
                onFocus={() => setEditingLabels(true)}
                placeholder={COPY.afterDefault}
                type="text"
                value={afterText}
              />
            </div>
          ) : null}

          <Switch
            checked={showAppMark}
            className="w-full"
            data-before-after-app-mark=""
            disabled={saving}
            label={<span className="text-secondary">{COPY.appMarkToggle}</span>}
            onChange={(event) => setShowAppMark(event.target.checked)}
            rowClassName="min-h-6"
          />

          {aiMade ? (
            effectiveFormat !== 'gif' ? (
              <Switch
                checked={aiMarkOn}
                className="w-full"
                data-before-after-ai-mark={aiMade}
                disabled={saving}
                label={<span className="text-secondary">{AI_MARK_COPY[aiMade]}</span>}
                onChange={(event) => { chooseAiMark(event.target.checked); }}
                rowClassName="min-h-6"
              />
            ) : (
              <p className="text-[11px] leading-4 text-secondary" data-before-after-ai-mark="none">
                {COPY.gifNoAiNote}
              </p>
            )
          ) : null}
        </div>
      </div>
    </form>
  );
}

/** File ▸ Export Before and After…: step-by-step film, sliding line, or still comparison. */
export function BeforeAfterDialog({ onOpenChange, open }: { readonly onOpenChange: (open: boolean) => void; readonly open: boolean }) {
  return (
    <MotionExportDialogFrame<BeforeAfterFormat>
      Body={BeforeAfterBody}
      cancelLabel={COPY.cancel}
      dataNamespace="before-after"
      icon={Contrast}
      initialFormat="mp4"
      initialSaveLabel="Save MP4"
      onOpenChange={onOpenChange}
      open={open}
      title={COPY.title}
      widthClass={WIDTH_CLASS}
      workingLabel={COPY.workingLabel}
    />
  );
}
