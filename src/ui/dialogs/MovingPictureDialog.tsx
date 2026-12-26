import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Film, Pause, Play, RotateCcw } from 'lucide-react';
import { useStore } from 'zustand';

import { effectComparisonSummary } from '@/lib/effect/effectComparison';
import { formatExportBytes } from '@/lib/export/exportByteText';
import { downloadBlob } from '@/lib/export/exportFormats';
import { createMovingPictureRenderer, type MovingPictureFrameRenderer } from '@/lib/export/movingPicture/frameRenderer';
import {
  encodeMovingPicture,
  isMp4EncodingSupported,
  type MovingPictureEncodeResult,
} from '@/lib/export/movingPicture/movingPictureEncode';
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
} from '@/lib/export/movingPicture/movingPicturePlan';
import { AI_MARK_COPY, aiMadeInExport, aiMarkChoice, chooseAiMark } from '@/lib/layer/aiMark';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog, Slider, Switch, ToggleGroup } from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

import { MOVING_PICTURE_COPY as COPY } from './movingPictureCopy';
import {
  buildLayerStageDocuments,
  captureMovingPictureSources,
  type CapturedMovingPictureSources,
} from './movingPictureSources';
import { useDialogVisit } from './useDialogVisit';

const WIDTH_CLASS = 'w-[min(860px,calc(100vw-24px))]';
const STAGE_W = 504;
const STAGE_H = 380;
const STAGE_PAD = 16;
const PREVIEW_MAX_SOURCE_EDGE = 960;
const PREVIEW_STAGE_MAX_EDGE = 760;
const MEASURE_DEBOUNCE_MS = 500;
const PROGRESS_DELAY_MS = 1000;
const PLAYBACK_UI_STEP_MS = 80;
/** Skip automatic background GIF measurement above ~40M frame-pixels so heavy GIFs stay on "About …" until Save. */
const AUTO_MEASURE_GIF_PIXEL_LIMIT = 40_000_000;
const LOAD_RETRIES = 20;
const LOAD_RETRY_MS = 180;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function focusChanged(a: FocalPoint, b: FocalPoint): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) > 0.015;
}

function formatClock(seconds: number): string {
  return `${seconds.toFixed(1)} s`;
}

interface PlaybackBarHandle {
  setPhase(next: number): void;
}

interface PlaybackBarProps {
  readonly initialPhase: number;
  readonly durationSec: number;
  readonly playing: boolean;
  readonly disabled: boolean;
  readonly onTogglePlay: () => void;
  readonly onScrub: (nextPhase: number) => void;
}

/** Isolated playback scrubber + clock updated at ~12 Hz so live playback never re-renders the dialog form. */
const PlaybackBar = memo(forwardRef<PlaybackBarHandle, PlaybackBarProps>(function PlaybackBar(
  { disabled, durationSec, initialPhase, onScrub, onTogglePlay, playing },
  ref,
) {
  const [phase, setPhase] = useState(initialPhase);

  useImperativeHandle(ref, () => ({ setPhase }), []);

  return (
    <div className="flex items-center gap-2.5 px-0.5">
      <button
        aria-label={playing ? COPY.pause : COPY.play}
        className="focus-ring flex h-7 w-7 shrink-0 items-center justify-center rounded bg-control-fill text-primary transition-colors duration-[var(--motion-fast)] hover:bg-control-fill-hover disabled:opacity-dim"
        data-moving-picture-play=""
        disabled={disabled}
        onClick={onTogglePlay}
        type="button"
      >
        {playing ? <Pause size={13} /> : <Play size={13} />}
      </button>
      <div className="min-w-0 flex-1">
        <Slider
          defaultValue={0}
          disabled={disabled}
          label={COPY.scrubLabel}
          max={1}
          min={0}
          onChange={(next) => {
            const clamped = Math.min(0.999, Math.max(0, next));
            setPhase(clamped);
            onScrub(clamped);
          }}
          step={0.005}
          value={phase}
          valueText={formatClock(phase * durationSec)}
        />
      </div>
      <span className="numeric shrink-0 text-[11px] text-secondary">
        {formatClock(phase * durationSec)} / {COPY.seconds(durationSec)}
      </span>
    </div>
  );
}));

interface FooterState {
  readonly busy: boolean;
  readonly showProgress: boolean;
  readonly progressPercent: number | null;
  readonly canSave: boolean;
  readonly saveLabel: string;
  readonly workingFormat: MovingPictureFormat;
}

interface MovingPictureBodyProps {
  readonly formId: string;
  readonly onSubtitle: (text: string) => void;
  readonly onFooterState: (state: FooterState) => void;
  readonly cancelWorkRef: { current: (() => void) | null };
  readonly onClose: () => void;
}

function MovingPictureBody({ cancelWorkRef, formId, onClose, onFooterState, onSubtitle }: MovingPictureBodyProps) {
  const actions = useCanvasActions();
  const doc = useEditorStore((state) => state.document);
  const undoStack = useEditorStore((state) => state.history.undoStack);
  const aiMarkOn = useStore(aiMarkChoice, (state) => state.on);
  const aiMade = useMemo(() => (doc ? aiMadeInExport(doc) : undefined), [doc]);

  const initialPhase = useMemo(() => (prefersReducedMotion() ? 0.35 : 0), []);

  const [mp4Supported, setMp4Supported] = useState<boolean | null>(null);
  const [sources, setSources] = useState<CapturedMovingPictureSources | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [encodeError, setEncodeError] = useState<string | null>(null);

  const [kind, setKind] = useState<MovingPictureKind>('slow-zoom');
  const kindInitializedRef = useRef(false);
  const [durationSec, setDurationSec] = useState<number>(DEFAULT_DURATION_SEC);
  const [size, setSize] = useState<MovingPictureSize>('photo');
  const [format, setFormat] = useState<MovingPictureFormat>('mp4');
  const [focus, setFocus] = useState<FocalPoint>({ x: 0.5, y: 0.5 });
  const [playing, setPlaying] = useState(() => !prefersReducedMotion());
  const [draggingFocus, setDraggingFocus] = useState(false);

  const [measured, setMeasured] = useState<{ readonly key: string; readonly result: MovingPictureEncodeResult } | null>(null);
  const [suppressedMeasureKey, setSuppressedMeasureKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savingFormat, setSavingFormat] = useState<MovingPictureFormat | null>(null);
  const [showProgress, setShowProgress] = useState(false);
  const [progressPercent, setProgressPercent] = useState<number | null>(null);

  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const reticleRef = useRef<HTMLSpanElement>(null);
  const playbackBarRef = useRef<PlaybackBarHandle>(null);
  const rendererRef = useRef<MovingPictureFrameRenderer | null>(null);
  const phaseRef = useRef(initialPhase);
  const focusRef = useRef(focus);
  const showProgressRef = useRef(false);
  const highResCacheRef = useRef<CapturedMovingPictureSources | null>(null);
  const inFlightRef = useRef<{
    readonly key: string;
    readonly controller: AbortController;
    readonly promise: Promise<MovingPictureEncodeResult>;
    readonly progressListeners: Set<(fraction: number) => void>;
    lastFraction: number;
  } | null>(null);
  const savingRef = useRef(false);
  const savingControllerRef = useRef<AbortController | null>(null);
  const pointerDragRef = useRef<{
    readonly mode: 'point' | 'pan';
    readonly startCrop: CropRect;
    readonly startFocus: FocalPoint;
    readonly startClientX: number;
    readonly startClientY: number;
  } | null>(null);

  focusRef.current = focus;
  showProgressRef.current = showProgress;

  const sourceW = doc?.width ?? sources?.after.width ?? 1;
  const sourceH = doc?.height ?? sources?.after.height ?? 1;
  const mp4TargetDims = useMemo(
    () => computeOutputDimensions(sourceW, sourceH, size, 'mp4'),
    [size, sourceH, sourceW],
  );

  // Probe MP4 (WebCodecs VideoEncoder H.264) availability at the actual target dimensions.
  useEffect(() => {
    let active = true;
    void isMp4EncodingSupported(mp4TargetDims.width, mp4TargetDims.height).then((supported) => {
      if (!active) return;
      setMp4Supported(supported);
      if (!supported) setFormat('gif');
    });
    return () => { active = false; };
  }, [mp4TargetDims.height, mp4TargetDims.width]);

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

  // Preview display rectangle fitted cleanly inside the stage.
  const stageDisplay = useMemo(() => {
    const availW = STAGE_W - STAGE_PAD * 2;
    const availH = STAGE_H - STAGE_PAD * 2;
    const scale = Math.min(availW / outputDims.width, availH / outputDims.height);
    const cssW = Math.max(48, Math.round(outputDims.width * scale));
    const cssH = Math.max(48, Math.round(outputDims.height * scale));
    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    const renderScale = Math.min(1, PREVIEW_STAGE_MAX_EDGE / Math.max(cssW * dpr, cssH * dpr));
    const pixelW = Math.max(2, Math.round(cssW * dpr * renderScale));
    const pixelH = Math.max(2, Math.round(cssH * dpr * renderScale));
    return { cssW, cssH, pixelW, pixelH };
  }, [outputDims.height, outputDims.width]);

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

  const activeMeasured = measured && measured.key === settingsKey ? measured.result : null;
  const sizeReadout = activeMeasured
    ? COPY.measuredSize(formatExportBytes(activeMeasured.bytes))
    : COPY.aboutSize(formatExportBytes(estimatedBytes));

  useEffect(() => {
    onSubtitle(`${outputDims.width.toString()} × ${outputDims.height.toString()} · ${COPY.seconds(durationSec)} · ${COPY.formats[effectiveFormat]}`);
  }, [durationSec, effectiveFormat, onSubtitle, outputDims.height, outputDims.width]);

  useEffect(() => {
    onFooterState({
      busy: saving,
      showProgress,
      progressPercent,
      canSave: previewReady && loadError === null && mp4Supported !== null,
      saveLabel: COPY.saveLabel(effectiveFormat, sizeReadout),
      workingFormat: savingFormat ?? effectiveFormat,
    });
  }, [effectiveFormat, loadError, mp4Supported, onFooterState, previewReady, progressPercent, saving, savingFormat, showProgress, sizeReadout]);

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
    rendererRef.current?.dispose();
    rendererRef.current = null;
    if (!sources || !previewReady) return undefined;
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

  // Update focus in place on the existing renderer without reallocating backing surfaces.
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.setFocus(focus);
    drawPreviewAt(phaseRef.current);
  }, [drawPreviewAt, focus]);

  // Drive live preview playback imperatively at display refresh rate; throttle PlaybackBar UI updates to ~12 Hz.
  useEffect(() => {
    if (!previewReady) return undefined;
    if (!playing) {
      drawPreviewAt(phaseRef.current);
      return undefined;
    }

    let rafId = 0;
    let lastTime = performance.now();
    let lastBarSync = lastTime;
    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;
      const nextPhase = (phaseRef.current + dt / durationSec) % 1;
      phaseRef.current = nextPhase;
      drawPreviewAt(nextPhase);
      if (now - lastBarSync >= PLAYBACK_UI_STEP_MS) {
        lastBarSync = now;
        playbackBarRef.current?.setPhase(nextPhase);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [drawPreviewAt, durationSec, playing, previewReady]);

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

  // Starts (or joins) the real file build for the current settings.
  const runEncodeForCurrentSettings = useCallback((
    key: string,
    onProgress?: (fraction: number) => void,
    externalSignal?: AbortSignal,
  ): Promise<MovingPictureEncodeResult> => {
    const existing = inFlightRef.current;
    if (existing && existing.key === key && !existing.controller.signal.aborted) {
      if (onProgress) {
        existing.progressListeners.add(onProgress);
        if (existing.lastFraction > 0) onProgress(existing.lastFraction);
      }
      const onExternalAbort = () => existing.controller.abort();
      externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
      return existing.promise.finally(() => {
        if (onProgress) existing.progressListeners.delete(onProgress);
        externalSignal?.removeEventListener('abort', onExternalAbort);
      });
    }
    if (existing) {
      existing.controller.abort();
      inFlightRef.current = null;
    }

    const controller = new AbortController();
    const progressListeners = new Set<(fraction: number) => void>();
    if (onProgress) progressListeners.add(onProgress);
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    const entry = {
      key,
      controller,
      progressListeners,
      lastFraction: 0,
      promise: null as unknown as Promise<MovingPictureEncodeResult>,
    };

    const promise = (async () => {
      const exportSources = await ensureExportSources(controller.signal);
      if (controller.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      const result = await encodeMovingPicture(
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
        (fraction) => {
          entry.lastFraction = fraction;
          for (const listener of entry.progressListeners) listener(fraction);
        },
        controller.signal,
      );
      setMeasured({ key, result });
      return result;
    })().finally(() => {
      externalSignal?.removeEventListener('abort', onExternalAbort);
      if (inFlightRef.current?.controller === controller) {
        inFlightRef.current = null;
      }
    });

    entry.promise = promise;
    inFlightRef.current = entry;
    return promise;
  }, [aiMadeInFile, durationSec, effectiveFormat, ensureExportSources, focus, kind, outputDims.height, outputDims.width]);

  const shouldAutoMeasure = useMemo(() => {
    if (effectiveFormat !== 'gif') return true;
    return frameCountFor(durationSec, 'gif') * outputDims.width * outputDims.height <= AUTO_MEASURE_GIF_PIXEL_LIMIT;
  }, [durationSec, effectiveFormat, outputDims.height, outputDims.width]);

  // Debounced background measurement: keeps "About …" honest until real encoding finishes,
  // skips heavy/slow GIFs and cancelled settings, and makes Save instant when measured.
  useEffect(() => {
    if (!previewReady || mp4Supported === null || draggingFocus || saving || !shouldAutoMeasure) return undefined;
    if (measured?.key === settingsKey || suppressedMeasureKey === settingsKey) return undefined;
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active || savingRef.current) return;
      void runEncodeForCurrentSettings(settingsKey).catch(() => undefined);
    }, MEASURE_DEBOUNCE_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
      // Never abort an encode that handleSave just started or joined (savingRef flips
      // synchronously before setSaving(true) triggers this cleanup).
      if (inFlightRef.current && !savingRef.current) {
        inFlightRef.current.controller.abort();
        inFlightRef.current = null;
      }
    };
  }, [draggingFocus, measured?.key, mp4Supported, previewReady, runEncodeForCurrentSettings, saving, settingsKey, shouldAutoMeasure, suppressedMeasureKey]);

  // Clean up any in-flight worker or encoder on unmount.
  useEffect(() => () => {
    inFlightRef.current?.controller.abort();
    inFlightRef.current = null;
    savingControllerRef.current?.abort();
    savingControllerRef.current = null;
    cancelWorkRef.current = null;
  }, [cancelWorkRef]);

  const handleSave = useCallback(async () => {
    if (!doc || !previewReady || savingRef.current) return;
    setEncodeError(null);
    pointerDragRef.current = null;
    setDraggingFocus(false);

    const jobFormat = effectiveFormat;
    const jobKey = settingsKey;

    if (activeMeasured) {
      const fileName = movingPictureFileName(doc.name, jobFormat);
      downloadBlob(activeMeasured.blob, fileName);
      actions?.showToast(COPY.savedNotice(fileName), 'success');
      onClose();
      return;
    }

    const controller = new AbortController();
    savingRef.current = true;
    savingControllerRef.current = controller;
    setSaving(true);
    setSavingFormat(jobFormat);
    setProgressPercent(null);
    setShowProgress(false);

    let progressTimer: number | null = window.setTimeout(() => {
      if (!controller.signal.aborted) setShowProgress(true);
    }, PROGRESS_DELAY_MS);

    const stopSaving = () => {
      if (progressTimer !== null) {
        window.clearTimeout(progressTimer);
        progressTimer = null;
      }
      savingRef.current = false;
      savingControllerRef.current = null;
      cancelWorkRef.current = null;
      setSaving(false);
      setSavingFormat(null);
      setShowProgress(false);
      setProgressPercent(null);
    };

    cancelWorkRef.current = () => {
      const hadVisibleProgress = showProgressRef.current;
      controller.abort();
      inFlightRef.current?.controller.abort();
      inFlightRef.current = null;
      // Suppress automatic background re-measurement for these cancelled settings until the person edits them.
      setSuppressedMeasureKey(jobKey);
      stopSaving();
      // If Cancel was clicked before progress appeared (< 1 s), close right away so Cancel never feels ignored.
      if (!hadVisibleProgress) {
        onClose();
      }
    };

    try {
      const result = await runEncodeForCurrentSettings(
        jobKey,
        (fraction) => {
          if (!controller.signal.aborted) {
            setProgressPercent(Math.round(fraction * 100));
          }
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const fileName = movingPictureFileName(doc.name, jobFormat);
      downloadBlob(result.blob, fileName);
      actions?.showToast(COPY.savedNotice(fileName), 'success');
      stopSaving();
      onClose();
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
        stopSaving();
        return;
      }
      const message = error instanceof Error && error.message.trim() ? error.message.trim() : COPY.encodeFailed;
      setEncodeError(message);
      stopSaving();
    }
  }, [actions, activeMeasured, cancelWorkRef, doc, effectiveFormat, onClose, previewReady, runEncodeForCurrentSettings, settingsKey]);

  // Interactive focus-point picking on Slow zoom, or smooth crop panning on Square/Upright framing.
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
      // Pulling the photo right reveals pixels to the left, moving the crop focus left.
      const nextX = drag.startFocus.x - (dx * drag.startCrop.width) / sources.after.width;
      const nextY = drag.startFocus.y - (dy * drag.startCrop.height) / sources.after.height;
      setFocus(clampFocus({ x: nextX, y: nextY }));
      return;
    }

    const px = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const py = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    // Map against the crop frozen at pointerDown so dragging never compounds a shifting frame.
    const nextX = (drag.startCrop.x + px * drag.startCrop.width) / sources.after.width;
    const nextY = (drag.startCrop.y + py * drag.startCrop.height) / sources.after.height;
    setFocus(clampFocus({ x: nextX, y: nextY }));
  }, [sources]);

  const kindOptions: readonly { readonly value: MovingPictureKind; readonly label: string; readonly hint: string; readonly unavailable: boolean; readonly disabledReason?: string }[] = [
    {
      value: 'before-after',
      label: COPY.kinds['before-after'].label,
      hint: COPY.kinds['before-after'].hint,
      unavailable: sources !== null && !sources.hasBefore,
      disabledReason: COPY.kinds['before-after'].disabledReason,
    },
    {
      value: 'slow-zoom',
      label: COPY.kinds['slow-zoom'].label,
      hint: COPY.kinds['slow-zoom'].hint,
      unavailable: false,
    },
    {
      value: 'built-up',
      label: COPY.kinds['built-up'].label,
      hint: COPY.kinds['built-up'].hint,
      unavailable: sources !== null && !sources.hasBuiltUp,
      disabledReason: COPY.kinds['built-up'].disabledReason,
    },
  ];

  const isFocusMoved = sources !== null && focusChanged(focus, sources.autoFocus);

  return (
    <form
      className="grid grid-cols-[minmax(0,1fr)_292px] gap-5"
      id={formId}
      onSubmit={(event) => {
        event.preventDefault();
        void handleSave();
      }}
    >
      {/* Left column: real animated preview, interactive focus point, playback bar, and honest size readout */}
      <div className="flex min-w-0 flex-col gap-2.5">
        <div
          aria-label={COPY.previewLabel}
          className="relative grid w-full place-items-center overflow-hidden rounded-floating bg-canvas"
          data-moving-picture-stage=""
          role="group"
          style={{ height: STAGE_H }}
        >
          {previewReady && sources ? (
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
                  if (drag.mode === 'point') applyFocusDrag(event, drag);
                }}
                onPointerMove={(event) => {
                  const drag = pointerDragRef.current;
                  if (!drag || !canPlaceFocus) return;
                  applyFocusDrag(event, drag);
                }}
                onPointerUp={(event) => {
                  if (!pointerDragRef.current) return;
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
                    opacity: draggingFocus ? 1 : 0.85,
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

        {/* Playback controls and scrubber */}
        <PlaybackBar
          disabled={!previewReady}
          durationSec={durationSec}
          initialPhase={initialPhase}
          onScrub={handleScrub}
          onTogglePlay={handleTogglePlay}
          playing={playing}
          ref={playbackBarRef}
        />

        {/* Quiet status line: focus hint + file size readout */}
        <div className="flex min-h-5 items-center justify-between gap-2 px-0.5 text-[12px]">
          <div className="flex min-w-0 items-center gap-2 text-secondary">
            {canPlaceFocus ? (
              <span className="truncate text-[11px]">
                {kind === 'slow-zoom' ? COPY.focusHint : COPY.cropHint}
              </span>
            ) : null}
            {isFocusMoved && sources ? (
              <button
                className="focus-ring inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-primary transition-colors duration-[var(--motion-fast)] hover:bg-control-fill-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-dim"
                data-moving-picture-reset-focus=""
                type="button"
                {...busyRefusal(saving, () => setFocus(sources.autoFocus))}
              >
                <RotateCcw size={11} />
                {COPY.resetFocus}
              </button>
            ) : null}
          </div>
          <span
            className="numeric shrink-0 font-medium text-primary"
            data-moving-picture-size-state={activeMeasured ? 'measured' : 'estimate'}
            role="status"
          >
            {sizeReadout}
          </span>
        </div>

        {encodeError ? (
          <p className="px-0.5 text-[12px] leading-4 text-ask" role="alert">{encodeError}</p>
        ) : null}
      </div>

      {/* Right column: movement kind, length, size, format, and AI note */}
      <div className="flex min-w-0 flex-col gap-4">
        <div className="space-y-2">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.movement}</div>
          <div aria-label={COPY.movement} className="flex flex-col gap-1.5" role="radiogroup">
            {kindOptions.map((option) => {
              const disabled = saving || option.unavailable;
              const selected = kind === option.value && !option.unavailable;
              return (
                <button
                  aria-checked={selected}
                  className={
                    'flex min-w-0 flex-col items-start gap-0.5 rounded-floating px-3 py-2 text-left '
                    + choiceCard(selected)
                    + (disabled ? ' cursor-not-allowed opacity-dim active:scale-100' : '')
                  }
                  data-moving-picture-kind={option.value}
                  key={option.value}
                  role="radio"
                  type="button"
                  {...busyRefusal(disabled, () => setKind(option.value), option.unavailable ? option.disabledReason : undefined)}
                >
                  <span className="text-[12px] font-medium leading-4 text-primary">{option.label}</span>
                  <span className="text-[11px] leading-4 text-secondary">
                    {option.unavailable && option.disabledReason ? option.disabledReason : option.hint}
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
          <p className="numeric text-[11px] leading-4 text-secondary" data-moving-picture-dimensions="">
            {COPY.pixelSize(outputDims.width, outputDims.height, effectiveFormat)}
          </p>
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
  const formId = useId();
  const visit = useDialogVisit(open);
  const submitRef = useRef<HTMLButtonElement>(null);
  const cancelWorkRef = useRef<(() => void) | null>(null);
  const [subtitle, setSubtitle] = useState('');
  const [footerState, setFooterState] = useState<FooterState>({
    busy: false,
    showProgress: false,
    progressPercent: null,
    canSave: false,
    saveLabel: 'Save MP4',
    workingFormat: 'mp4',
  });

  const handleClose = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);

  const handleCancel = useCallback(() => {
    if (cancelWorkRef.current) {
      cancelWorkRef.current();
      return;
    }
    onOpenChange(false);
  }, [onOpenChange]);

  return (
    <Dialog
      footer={(
        <>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={handleCancel} type="button">
            {COPY.cancel}
          </button>
          <button
            className={DIALOG_SUBMIT_BUTTON_CLASS}
            disabled={!footerState.canSave}
            form={formId}
            ref={submitRef}
            type="submit"
            {...busyRefusal(footerState.busy)}
          >
            <SteadyLabel
              busy={footerState.showProgress}
              rest={footerState.saveLabel}
              working={COPY.workingLabel(footerState.workingFormat, footerState.progressPercent)}
            />
          </button>
        </>
      )}
      icon={Film}
      initialFocusRef={submitRef}
      onOpenChange={(next) => {
        if (!next && cancelWorkRef.current) {
          cancelWorkRef.current();
          onOpenChange(false);
          return;
        }
        onOpenChange(next);
      }}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass={WIDTH_CLASS}
      title={COPY.title}
      tone="tool"
    >
      {open ? (
        <MovingPictureBody
          cancelWorkRef={cancelWorkRef}
          formId={formId}
          key={visit}
          onClose={handleClose}
          onFooterState={setFooterState}
          onSubtitle={setSubtitle}
        />
      ) : null}
    </Dialog>
  );
}
