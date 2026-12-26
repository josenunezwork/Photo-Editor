import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Film, RotateCcw } from 'lucide-react';
import { useStore } from 'zustand';

import { effectComparisonSummary } from '@/lib/effect/effectComparison';
import { formatExportBytes } from '@/lib/export/exportByteText';
import { AI_MARK_COPY, aiMadeInExport, aiMarkChoice, chooseAiMark } from '@/lib/layer/aiMark';
import { createMovingPictureRenderer, type MovingPictureFrameRenderer } from '@/lib/movingPicture/frameRenderer';
import { encodeMovingPicture } from '@/lib/movingPicture/movingPictureEncode';
import {
  clampFocus,
  computeCropRect,
  computeNeededSourceLongEdge,
  computeOutputDimensions,
  DEFAULT_DURATION_SEC,
  DURATION_STEP_SEC,
  estimateMovingPictureBytes,
  evaluateMotionPhase,
  frameCountFor,
  MAX_DURATION_SEC,
  MIN_DURATION_SEC,
  movingPictureFileName,
  type CropRect,
  type FocalPoint,
  type MovingPictureFormat,
  type MovingPictureKind,
  type MovingPictureSize,
} from '@/lib/movingPicture/movingPicturePlan';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Slider, Switch, ToggleGroup } from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

import {
  MotionExportDialogFrame,
  type MotionExportBodyBridge,
} from './MotionExportDialogFrame';
import {
  MotionPlaybackBar,
  type MotionPlaybackBarHandle,
} from './MotionPlaybackBar';
import { MOVING_PICTURE_COPY as COPY } from './movingPictureCopy';
import {
  buildLayerStageDocuments,
  captureMovingPictureSources,
  type CapturedMovingPictureSources,
} from './movingPictureSources';
import {
  computePreviewStageDisplay,
  hasFocusMoved,
  prefersReducedMotion,
  useMotionExportJob,
  useMotionPlaybackLoop,
  useMp4Support,
} from './useMotionExportJob';

const WIDTH_CLASS = 'w-[min(860px,calc(100vw-24px))]';
const STAGE_W = 516;
const STAGE_H = 384;
const STAGE_PAD = 16;
const PREVIEW_MAX_SOURCE_EDGE = 960;
const FOCUS_FLASH_MS = 900;
/** Skip automatic background GIF measurement above ~40M frame-pixels so heavy GIFs stay on "About …" until Save. */
const AUTO_MEASURE_GIF_PIXEL_LIMIT = 40_000_000;
const LOAD_RETRIES = 20;
const LOAD_RETRY_MS = 180;

function MovingPictureBody({ cancelWorkRef, formId, onClose, onFooterState, onSubtitle }: MotionExportBodyBridge<MovingPictureFormat>) {
  const actions = useCanvasActions();
  const doc = useEditorStore((state) => state.document);
  const undoStack = useEditorStore((state) => state.history.undoStack);
  const aiMarkOn = useStore(aiMarkChoice, (state) => state.on);
  const aiMade = useMemo(() => (doc ? aiMadeInExport(doc) : undefined), [doc]);

  const initialPhase = useMemo(() => (prefersReducedMotion() ? 0.35 : 0), []);

  const [sources, setSources] = useState<CapturedMovingPictureSources | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [kind, setKind] = useState<MovingPictureKind>('slow-zoom');
  const kindInitializedRef = useRef(false);
  const [durationSec, setDurationSec] = useState<number>(DEFAULT_DURATION_SEC);
  const [size, setSize] = useState<MovingPictureSize>('photo');
  const [format, setFormat] = useState<MovingPictureFormat>('mp4');
  const [focus, setFocus] = useState<FocalPoint>({ x: 0.5, y: 0.5 });
  const [playing, setPlaying] = useState(() => !prefersReducedMotion());
  const [draggingFocus, setDraggingFocus] = useState(false);
  const [hoveringPreview, setHoveringPreview] = useState(false);
  const [focusFlash, setFocusFlash] = useState(false);

  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const reticleRef = useRef<HTMLSpanElement>(null);
  const playbackBarRef = useRef<MotionPlaybackBarHandle>(null);
  const rendererRef = useRef<MovingPictureFrameRenderer | null>(null);
  const phaseRef = useRef(initialPhase);
  const focusRef = useRef(focus);
  const focusFlashTimerRef = useRef<number | null>(null);
  const highResCacheRef = useRef<CapturedMovingPictureSources | null>(null);
  const pointerDragRef = useRef<{
    readonly mode: 'point' | 'pan';
    readonly startCrop: CropRect;
    readonly startFocus: FocalPoint;
    readonly startClientX: number;
    readonly startClientY: number;
  } | null>(null);

  focusRef.current = focus;

  const pulseFocusReticle = useCallback(() => {
    setFocusFlash(true);
    if (focusFlashTimerRef.current !== null) window.clearTimeout(focusFlashTimerRef.current);
    focusFlashTimerRef.current = window.setTimeout(() => {
      focusFlashTimerRef.current = null;
      setFocusFlash(false);
    }, FOCUS_FLASH_MS);
  }, []);

  useEffect(() => () => {
    if (focusFlashTimerRef.current !== null) window.clearTimeout(focusFlashTimerRef.current);
  }, []);

  const sourceW = doc?.width ?? sources?.after.width ?? 1;
  const sourceH = doc?.height ?? sources?.after.height ?? 1;
  const mp4TargetDims = useMemo(
    () => computeOutputDimensions(sourceW, sourceH, size, 'mp4'),
    [size, sourceH, sourceW],
  );

  const mp4Supported = useMp4Support(mp4TargetDims, () => setFormat('gif'));

  // Capture ONLY the initial preview sources on open (`after`, plus `before` only if eligible — never `stages` upfront).
  useEffect(() => {
    if (!doc) return undefined;
    const controller = new AbortController();
    highResCacheRef.current = null;
    kindInitializedRef.current = false;
    setSources(null);
    setLoadError(null);
    const initialHasBefore = effectComparisonSummary(doc).available || buildLayerStageDocuments(doc).length >= 2;
    void (async () => {
      for (let attempt = 0; attempt < LOAD_RETRIES && !controller.signal.aborted; attempt += 1) {
        const compositor = shopReadyPort()?.renderer();
        if (compositor) {
          const captured = await captureMovingPictureSources({
            compositor,
            document: doc,
            undoStack,
            maxEdge: PREVIEW_MAX_SOURCE_EDGE,
            includeBefore: initialHasBefore,
            includeStages: false,
            signal: controller.signal,
          }).catch(() => null);
          if (controller.signal.aborted) return;
          if (captured) {
            setSources(captured);
            setFocus(captured.autoFocus);
            if (!kindInitializedRef.current) {
              setKind(captured.hasBefore ? 'before-after' : 'slow-zoom');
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
  }, [doc, undoStack]);

  // Lazily capture preview `stages` (or `before`) only when the person switches to a movement that needs them.
  const needsLazyPreviewBefore = sources !== null && kind === 'before-after' && sources.hasBefore && sources.before === null;
  const needsLazyPreviewStages = sources !== null && kind === 'built-up' && sources.hasBuiltUp && sources.stages.length < 2;

  useEffect(() => {
    if (!doc || !sources || (!needsLazyPreviewBefore && !needsLazyPreviewStages)) return undefined;
    const controller = new AbortController();
    const compositor = shopReadyPort()?.renderer();
    if (!compositor) return undefined;
    void captureMovingPictureSources({
      compositor,
      document: doc,
      undoStack,
      maxEdge: PREVIEW_MAX_SOURCE_EDGE,
      includeBefore: needsLazyPreviewBefore,
      includeStages: needsLazyPreviewStages,
      existing: sources,
      signal: controller.signal,
    }).then((updated) => {
      if (!controller.signal.aborted && updated) {
        setSources(updated);
      }
    }).catch(() => undefined);
    return () => { controller.abort(); };
  }, [doc, needsLazyPreviewBefore, needsLazyPreviewStages, sources, undoStack]);

  const previewReady = sources !== null && !needsLazyPreviewBefore && !needsLazyPreviewStages;
  const effectiveFormat: MovingPictureFormat = mp4Supported === false ? 'gif' : format;
  const outputDims = useMemo(
    () => computeOutputDimensions(sourceW, sourceH, size, effectiveFormat),
    [effectiveFormat, size, sourceH, sourceW],
  );

  const stageDisplay = useMemo(
    () => computePreviewStageDisplay(outputDims, STAGE_W, STAGE_H, STAGE_PAD),
    [outputDims],
  );

  const aiMadeInFile = effectiveFormat === 'mp4' && aiMarkOn ? aiMade : undefined;

  const settingsKey = useMemo(
    () => [
      doc?.id ?? '',
      doc?.revision ?? 0,
      kind,
      size,
      effectiveFormat,
      durationSec.toFixed(1),
      focus.x.toFixed(3),
      focus.y.toFixed(3),
      aiMadeInFile ?? 'none',
    ].join('|'),
    [aiMadeInFile, doc?.id, doc?.revision, durationSec, effectiveFormat, focus.x, focus.y, kind, size],
  );

  const estimatedBytes = useMemo(
    () => estimateMovingPictureBytes(outputDims, durationSec, effectiveFormat, kind),
    [durationSec, effectiveFormat, kind, outputDims],
  );

  // Obtain sources sharp enough for the target export resolution, reusing cached frames incrementally.
  const ensureExportSources = useCallback(async (signal: AbortSignal): Promise<CapturedMovingPictureSources> => {
    if (!sources || !doc) throw new Error(COPY.loadFailed);
    const needed = computeNeededSourceLongEdge(sourceW, sourceH, outputDims, kind);
    const needBefore = kind === 'before-after';
    const needStages = kind === 'built-up';

    const satisfies = (candidate: CapturedMovingPictureSources | null): boolean => (
      candidate !== null
      && candidate.sourceLongEdge >= needed - 2
      && (!needBefore || candidate.before !== null)
      && (!needStages || candidate.stages.length >= 2)
    );

    if (satisfies(sources)) return sources;
    if (highResCacheRef.current && satisfies(highResCacheRef.current)) return highResCacheRef.current;

    const compositor = shopReadyPort()?.renderer();
    if (!compositor) return sources;

    const reusableExisting = highResCacheRef.current && highResCacheRef.current.sourceLongEdge >= needed - 2
      ? highResCacheRef.current
      : sources.sourceLongEdge >= needed - 2
        ? sources
        : null;

    const fresh = await captureMovingPictureSources({
      compositor,
      document: doc,
      undoStack,
      maxEdge: needed,
      includeBefore: needBefore,
      includeStages: needStages,
      existing: reusableExisting,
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
    return encodeMovingPicture(
      {
        format: effectiveFormat,
        kind,
        width: outputDims.width,
        height: outputDims.height,
        durationSec,
        focus,
        sources: exportSources,
        ...(aiMadeInFile ? { aiMade: aiMadeInFile } : {}),
      },
      onProgress,
      signal,
    );
  }, [aiMadeInFile, durationSec, effectiveFormat, ensureExportSources, focus, kind, outputDims.height, outputDims.width]);

  const shouldAutoMeasure = useMemo(() => {
    if (effectiveFormat !== 'gif') return true;
    return frameCountFor(durationSec, 'gif') * outputDims.width * outputDims.height <= AUTO_MEASURE_GIF_PIXEL_LIMIT;
  }, [durationSec, effectiveFormat, outputDims.height, outputDims.width]);

  const { activeMeasured, encodeError, handleSave, saveJob, saving } = useMotionExportJob<MovingPictureFormat>({
    settingsKey,
    effectiveFormat,
    canSave: Boolean(doc && previewReady),
    autoMeasureReady: previewReady && mp4Supported !== null && !draggingFocus && shouldAutoMeasure,
    encode: encodeCurrent,
    fileName: () => movingPictureFileName(doc?.name ?? 'photo', effectiveFormat),
    encodeFailedMessage: COPY.encodeFailed,
    savedNotice: COPY.savedNotice,
    showToast: actions?.showToast,
    onBeforeSave: () => {
      pointerDragRef.current = null;
      setDraggingFocus(false);
    },
    onClose,
    cancelWorkRef,
  });

  const sizeReadout = activeMeasured
    ? formatExportBytes(activeMeasured.size)
    : COPY.aboutSize(formatExportBytes(estimatedBytes));

  useEffect(() => {
    onSubtitle(`${outputDims.width.toString()} × ${outputDims.height.toString()} · ${COPY.seconds(durationSec)} · ${COPY.formats[effectiveFormat]}`);
  }, [durationSec, effectiveFormat, onSubtitle, outputDims.height, outputDims.width]);

  useEffect(() => {
    onFooterState({
      busy: saving,
      showProgress: saveJob?.showProgress ?? false,
      progressPercent: saveJob?.percent ?? null,
      canSave: previewReady && loadError === null && mp4Supported !== null,
      saveLabel: COPY.saveLabel(effectiveFormat, sizeReadout),
      sizeState: activeMeasured ? 'measured' : 'estimate',
      workingFormat: saveJob?.format ?? effectiveFormat,
    });
  }, [activeMeasured, effectiveFormat, loadError, mp4Supported, onFooterState, previewReady, saveJob, saving, sizeReadout]);

  // Update focus reticle CSS coordinates imperatively (zero React re-renders during playback).
  const syncReticle = useCallback((currentPhase: number) => {
    const mark = reticleRef.current;
    if (!mark || !sources || kind !== 'slow-zoom') return;
    const motion = evaluateMotionPhase(kind, currentPhase, Math.max(2, sources.stageCount));
    const zoomProgress = motion.kind === 'slow-zoom' ? motion.zoomProgress : 0;
    const currentFocus = focusRef.current;
    const crop = computeCropRect(
      sources.after.width,
      sources.after.height,
      outputDims.width / outputDims.height,
      currentFocus,
      zoomProgress,
    );
    const u = (currentFocus.x * sources.after.width - crop.x) / Math.max(1, crop.width);
    const v = (currentFocus.y * sources.after.height - crop.y) / Math.max(1, crop.height);
    mark.style.left = `${Math.min(98, Math.max(2, u * 100)).toFixed(2)}%`;
    mark.style.top = `${Math.min(98, Math.max(2, v * 100)).toFixed(2)}%`;
  }, [kind, outputDims.height, outputDims.width, sources]);

  const drawPreviewAt = useCallback((currentPhase: number) => {
    const canvas = previewCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (ctx && rendererRef.current) {
      rendererRef.current.renderToContext(currentPhase, ctx);
    }
    syncReticle(currentPhase);
  }, [syncReticle]);

  // Build the shared live preview renderer whenever sources, kind, or display size changes (never on focus drag).
  useEffect(() => {
    if (!sources || !previewReady) return undefined;
    rendererRef.current?.dispose();
    const renderer = createMovingPictureRenderer({
      sources,
      kind,
      width: stageDisplay.pixelW,
      height: stageDisplay.pixelH,
      focus: focusRef.current,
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
    syncReticle(phaseRef.current);

    return () => {
      renderer.dispose();
      if (rendererRef.current === renderer) rendererRef.current = null;
    };
  }, [kind, previewReady, sources, stageDisplay.pixelH, stageDisplay.pixelW, syncReticle]);

  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.setFocus(focus);
    drawPreviewAt(phaseRef.current);
  }, [drawPreviewAt, focus]);

  useMotionPlaybackLoop({
    enabled: previewReady,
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

  const canPlaceFocus = previewReady && !saving && (kind === 'slow-zoom' || size !== 'photo');

  const applyFocusDrag = useCallback((
    event: ReactPointerEvent<HTMLCanvasElement>,
    drag: {
      readonly mode: 'point' | 'pan';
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

    if (drag.mode === 'pan') {
      const dx = (event.clientX - drag.startClientX) / rect.width;
      const dy = (event.clientY - drag.startClientY) / rect.height;
      const nextX = drag.startFocus.x - (dx * drag.startCrop.width) / sources.after.width;
      const nextY = drag.startFocus.y - (dy * drag.startCrop.height) / sources.after.height;
      setFocus(clampFocus({ x: nextX, y: nextY }));
      return;
    }

    const px = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const py = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    const nextX = (drag.startCrop.x + px * drag.startCrop.width) / sources.after.width;
    const nextY = (drag.startCrop.y + py * drag.startCrop.height) / sources.after.height;
    setFocus(clampFocus({ x: nextX, y: nextY }));
  }, [sources]);

  const kindUnavailable: Readonly<Record<MovingPictureKind, boolean>> = {
    'before-after': sources !== null && !sources.hasBefore,
    'slow-zoom': false,
    'built-up': sources !== null && !sources.hasBuiltUp,
  };

  const isFocusMoved = sources !== null && hasFocusMoved(focus, sources.autoFocus);
  const showReticle = kind === 'slow-zoom' && !saving && (hoveringPreview || draggingFocus || focusFlash);

  return (
    <form
      className="grid grid-cols-[minmax(0,1fr)_280px] gap-5"
      id={formId}
      onSubmit={(event) => {
        event.preventDefault();
        void handleSave();
      }}
    >
      {/* Left column: real animated preview, playback bar, and quiet focus/framing hint */}
      <div className="flex min-w-0 flex-col gap-2.5">
        <div
          aria-label={COPY.previewLabel}
          className="relative grid w-full place-items-center overflow-hidden rounded-floating bg-canvas"
          data-moving-picture-stage=""
          onPointerEnter={() => setHoveringPreview(true)}
          onPointerLeave={() => setHoveringPreview(false)}
          role="group"
          style={{ height: STAGE_H }}
        >
          {sources ? (
            <div className="relative overflow-hidden rounded-[2px] shadow-floating" style={{ width: stageDisplay.cssW, height: stageDisplay.cssH }}>
              <canvas
                className={
                  !canPlaceFocus
                    ? 'block h-full w-full'
                    : kind === 'slow-zoom'
                      ? 'block h-full w-full cursor-crosshair touch-none'
                      : draggingFocus
                        ? 'block h-full w-full cursor-grabbing touch-none'
                        : 'block h-full w-full cursor-grab touch-none'
                }
                data-moving-picture-preview=""
                height={stageDisplay.pixelH}
                onPointerDown={(event) => {
                  if (!canPlaceFocus || !sources) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  const motion = evaluateMotionPhase(kind, phaseRef.current, Math.max(2, sources.stageCount));
                  const zoomProgress = motion.kind === 'slow-zoom' ? motion.zoomProgress : 0;
                  const startCrop = computeCropRect(
                    sources.after.width,
                    sources.after.height,
                    outputDims.width / outputDims.height,
                    focus,
                    zoomProgress,
                  );
                  const drag = {
                    mode: kind === 'slow-zoom' ? ('point' as const) : ('pan' as const),
                    startCrop,
                    startFocus: focus,
                    startClientX: event.clientX,
                    startClientY: event.clientY,
                  };
                  pointerDragRef.current = drag;
                  setDraggingFocus(true);
                  if (drag.mode === 'point') {
                    applyFocusDrag(event, drag);
                    pulseFocusReticle();
                  }
                }}
                onPointerMove={(event) => {
                  const drag = pointerDragRef.current;
                  if (!drag || !canPlaceFocus) return;
                  applyFocusDrag(event, drag);
                }}
                onPointerUp={(event) => {
                  if (!pointerDragRef.current) return;
                  if (pointerDragRef.current.mode === 'point') pulseFocusReticle();
                  pointerDragRef.current = null;
                  setDraggingFocus(false);
                  if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                    event.currentTarget.releasePointerCapture(event.pointerId);
                  }
                }}
                onPointerCancel={() => {
                  pointerDragRef.current = null;
                  setDraggingFocus(false);
                }}
                ref={previewCanvasRef}
                width={stageDisplay.pixelW}
              />
              {kind === 'slow-zoom' ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 transition-opacity duration-[var(--motion-fast)]"
                  data-moving-picture-focus-mark=""
                  ref={reticleRef}
                  style={{
                    left: '50%',
                    top: '50%',
                    opacity: showReticle ? 1 : 0,
                  }}
                >
                  <span
                    className="block h-4 w-4 rounded-full border-[1.5px]"
                    style={{
                      borderColor: 'var(--canvas-ink)',
                      boxShadow: '0 0 0 1.5px var(--canvas-ink-casing), inset 0 0 0 1px var(--canvas-ink-casing)',
                    }}
                  />
                </span>
              ) : null}
            </div>
          ) : (
            <div className="px-4 text-center text-[12px] text-secondary">
              {loadError ?? COPY.preparing}
            </div>
          )}
        </div>

        <MotionPlaybackBar
          dataNamespace="moving-picture"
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

        {/* Fixed-height quiet line for focus/framing hint so switching movements never shifts dialog height. */}
        <div className="flex min-h-5 items-center justify-between gap-2 px-0.5 text-[11px] text-secondary">
          <span className="truncate">
            {canPlaceFocus ? (kind === 'slow-zoom' ? COPY.focusHint : COPY.cropHint) : ''}
          </span>
          {isFocusMoved && sources ? (
            <button
              className="focus-ring inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-primary transition-colors duration-[var(--motion-fast)] hover:bg-control-fill-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-dim"
              data-moving-picture-reset-focus=""
              type="button"
              {...busyRefusal(saving, () => {
                setFocus(sources.autoFocus);
                if (kind === 'slow-zoom') pulseFocusReticle();
              })}
            >
              <RotateCcw size={11} />
              {COPY.resetFocus}
            </button>
          ) : null}
        </div>

        {encodeError ? (
          <p className="px-0.5 text-[12px] leading-4 text-ask" role="alert">{encodeError}</p>
        ) : null}
      </div>

      {/* Right column: movement, length, size, format, and AI note */}
      <div className="flex min-w-0 flex-col gap-4">
        <div className="space-y-2">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.movement}</div>
          <div aria-label={COPY.movement} className="flex flex-col gap-1.5" role="radiogroup">
            {(['before-after', 'slow-zoom', 'built-up'] as const).map((value) => {
              const unavailable = kindUnavailable[value];
              const disabled = saving || unavailable;
              const selected = kind === value && !unavailable;
              const copy = COPY.kinds[value];
              const reason = 'disabledReason' in copy ? copy.disabledReason : undefined;
              return (
                <button
                  aria-checked={selected}
                  className={
                    'flex min-w-0 flex-col items-start gap-0.5 rounded-floating px-3 py-2 text-left '
                    + choiceCard(selected)
                    + (disabled ? ' cursor-not-allowed opacity-dim active:scale-100' : '')
                  }
                  data-moving-picture-kind={value}
                  key={value}
                  role="radio"
                  type="button"
                  {...busyRefusal(disabled, () => setKind(value), unavailable ? reason : undefined)}
                >
                  <span className="text-[12px] font-medium leading-4 text-primary">{copy.label}</span>
                  <span className="text-[11px] leading-4 text-secondary">
                    {unavailable && reason ? reason : copy.hint}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.length}</span>
            <span className="numeric text-[12px] text-primary" data-moving-picture-duration="">
              {COPY.seconds(durationSec)}
            </span>
          </div>
          <Slider
            defaultValue={DEFAULT_DURATION_SEC}
            disabled={saving}
            label={COPY.length}
            max={MAX_DURATION_SEC}
            min={MIN_DURATION_SEC}
            onChange={(next) => {
              if (!saving) setDurationSec(Math.round(next / DURATION_STEP_SEC) * DURATION_STEP_SEC);
            }}
            step={DURATION_STEP_SEC}
            value={durationSec}
            valueText={COPY.seconds(durationSec)}
          />
        </div>

        <div className="space-y-1.5">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.size}</div>
          <ToggleGroup
            coarse="floor"
            items={[
              { disabled: saving, label: COPY.sizes.photo, value: 'photo' },
              { disabled: saving, label: COPY.sizes.square, value: 'square' },
              { disabled: saving, label: COPY.sizes.upright, value: 'upright' },
            ]}
            label={COPY.size}
            onValueChange={(next) => {
              if (!saving && (next === 'photo' || next === 'square' || next === 'upright')) setSize(next);
            }}
            value={size}
          />
        </div>

        <div className="space-y-1.5">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.format}</div>
          {mp4Supported === false ? (
            <p className="text-[12px] leading-4 text-secondary" data-moving-picture-mp4-unavailable="">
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
                if (!saving && (next === 'mp4' || next === 'gif')) setFormat(next);
              }}
              value={effectiveFormat}
            />
          )}
        </div>

        {aiMade ? (
          <div className="border-t border-hairline pt-2.5">
            {effectiveFormat === 'mp4' ? (
              <Switch
                checked={aiMarkOn}
                className="w-full"
                data-moving-picture-ai-mark={aiMade}
                disabled={saving}
                label={<span className="text-secondary">{AI_MARK_COPY[aiMade]}</span>}
                onChange={(event) => { chooseAiMark(event.target.checked); }}
                rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11"
              />
            ) : (
              <p className="text-[12px] leading-4 text-secondary" data-moving-picture-ai-mark="none">
                {COPY.gifNoAiNote}
              </p>
            )}
          </div>
        ) : null}
      </div>
    </form>
  );
}

/** File ▸ Export Moving Picture…: loops the open photo as MP4 or GIF on this computer. */
export function MovingPictureDialog({ onOpenChange, open }: { readonly onOpenChange: (open: boolean) => void; readonly open: boolean }) {
  return (
    <MotionExportDialogFrame<MovingPictureFormat>
      Body={MovingPictureBody}
      cancelLabel={COPY.cancel}
      dataNamespace="moving-picture"
      icon={Film}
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
