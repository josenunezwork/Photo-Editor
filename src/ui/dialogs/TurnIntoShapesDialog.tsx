import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { Shapes, TriangleAlert } from 'lucide-react';

import type { PixelBuffer } from '@/lib/export/exportFormats';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { countNoun } from '@/lib/shell/copyFormat';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { closeTurnIntoShapes, useTurnIntoShapesDialog } from '@/lib/shell/turnIntoShapesState';
import { svgPathData } from '@/lib/vector/svgPathData';
import {
  buildTracedGroupPlan,
  commitTracedGroup,
  planTraceSource,
  willCombineTracedLayersForMemory,
  type TracePlacementRect,
} from '@/lib/vector/traceLayerPlan';
import {
  defaultOptionsForPreset,
  TRACE_MAX_COLORS,
  TRACE_MAX_WORKING_PIXELS,
  TRACE_MIN_COLORS,
  TRACE_PREVIEW_MAX_PIXELS,
  TRACE_PRINT_MIN_COLORS,
  TraceCancelledError,
  type TraceOptions,
  type TracePictureAnalysis,
  type TracePreset,
  type TraceResult,
} from '@/lib/vector/traceTypes';
import {
  createTraceWorkerSession,
  type TraceWorkerSession,
} from '@/lib/vector/traceWorkerClient';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Checkbox, Dialog, Slider, ToggleGroup } from '@/ui/primitives';
import { choiceCard } from '@/ui/primitives/choiceCard';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
  DIALOG_SUBMIT_REASON_CLASS,
} from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

import { sampleActiveLayerOrNull } from './activeLayerSample';

const DIALOG_WIDTH_CLASS = 'w-[min(880px,calc(100vw-24px))]';
const READBACK_MAX_EDGE = 1600;
const TRACE_DEBOUNCE_MS = 70;
const PROGRESS_SHOW_DELAY_MS = 900;
const PAN_KEYBOARD_STEP = 36;

const CHECKER_STYLE: CSSProperties = {
  backgroundColor: 'var(--bg-inset)',
  backgroundImage:
    'conic-gradient(var(--checker-tint) 25%, transparent 0 50%, var(--checker-tint) 0 75%, transparent 0)',
  backgroundSize: '12px 12px',
};

interface PresetCardSpec {
  readonly id: TracePreset;
  readonly title: string;
  readonly detail: string;
}

const PRESET_CARDS: readonly PresetCardSpec[] = [
  { id: 'logo', title: 'Logo', detail: 'Few flat colors' },
  { id: 'line-art', title: 'Line drawing or signature', detail: 'One color, thin strokes stay thin' },
  { id: 'print', title: 'Photo as a print', detail: '6 to 24 flat colors' },
];

interface CapturedSource {
  readonly document: Document;
  readonly pixels: PixelBuffer;
  readonly placement: TracePlacementRect;
  readonly hideSourceLayerIds: readonly string[];
  readonly insertAtRootTop: boolean;
}

interface PendingFullTrace {
  readonly key: string;
  readonly promise: Promise<TraceResult>;
}

function drawPixelsToCanvas(canvas: HTMLCanvasElement, pixels: PixelBuffer): void {
  if (canvas.width !== pixels.width) canvas.width = pixels.width;
  if (canvas.height !== pixels.height) canvas.height = pixels.height;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
  if (!ctx || typeof ImageData === 'undefined') return;
  const copy = new Uint8ClampedArray(pixels.width * pixels.height * 4);
  copy.set(pixels.data.subarray(0, copy.length));
  ctx.putImageData(new ImageData(copy, pixels.width, pixels.height), 0, 0);
}

function optionsKey(o: TraceOptions): string {
  return `${o.preset}:${o.colors}:${o.detail}:${o.smoothness}:${o.leaveBackgroundOut ? 1 : 0}`;
}

function clampPan(
  nextX: number,
  nextY: number,
  wellEl: HTMLElement | null,
  aspectW: number,
  aspectH: number,
): { readonly x: number; readonly y: number } {
  const rect = wellEl?.getBoundingClientRect();
  const wellW = rect ? Math.max(120, rect.width - 20) : 280;
  const wellH = rect ? Math.max(120, rect.height - 20) : 280;
  const ratio = aspectW / Math.max(1, aspectH);
  const mediaW = wellW / wellH > ratio ? wellH * ratio : wellW;
  const mediaH = wellW / wellH > ratio ? wellH : wellW / Math.max(0.01, ratio);
  // At 200% scale, each half extends by mediaW/2 beyond the center; keep every corner reachable.
  const limitX = Math.max(40, Math.round(mediaW * 0.55));
  const limitY = Math.max(40, Math.round(mediaH * 0.55));
  return {
    x: Math.max(-limitX, Math.min(limitX, Math.round(nextX))),
    y: Math.max(-limitY, Math.min(limitY, Math.round(nextY))),
  };
}

interface PreviewSvgLayer {
  readonly key: string;
  readonly color: string;
  readonly paths: readonly string[];
}

/**
 * Memoized vector preview surface so progress ticks and pan/commit state updates never re-diff
 * or re-rasterize tens of thousands of SVG Bezier anchors on complex photo prints.
 */
const ShapesPreviewSvg = memo(function ShapesPreviewSvg({
  className,
  full,
  height,
  layers,
  style,
  width,
}: {
  readonly className: string;
  readonly full: boolean;
  readonly height: number;
  readonly layers: readonly PreviewSvgLayer[];
  readonly style: CSSProperties;
  readonly width: number;
}) {
  return (
    <svg
      aria-label="Traced vector shapes preview"
      className={className}
      data-trace-preview-full={full ? 'true' : 'false'}
      data-trace-preview-svg=""
      preserveAspectRatio="xMidYMid meet"
      style={style}
      viewBox={`0 0 ${width.toString()} ${height.toString()}`}
    >
      {layers.map((layer) => (
        <g key={layer.key}>
          {layer.paths.map((d, i) => (
            <path d={d} fill={layer.color} key={i} />
          ))}
        </g>
      ))}
    </svg>
  );
});

function SliderRow({
  defaultValue,
  disabled = false,
  disabledTooltip,
  label,
  max,
  min,
  onChange,
  suffix = '',
  value,
}: {
  readonly defaultValue: number;
  readonly disabled?: boolean;
  readonly disabledTooltip?: string;
  readonly label: string;
  readonly max: number;
  readonly min: number;
  readonly onChange: (value: number) => void;
  readonly suffix?: string;
  readonly value: number;
}) {
  return (
    <div className="space-y-1.5" data-trace-slider-row={label.toLowerCase()}>
      <div className="flex items-baseline justify-between gap-2 text-[12px]">
        <span className={disabled ? 'text-muted' : 'text-secondary'}>{label}</span>
        <span className={disabled ? 'numeric text-muted' : 'numeric text-primary'}>
          {value}
          {suffix}
        </span>
      </div>
      <Slider
        defaultValue={defaultValue}
        disabled={disabled}
        disabledTooltip={disabledTooltip}
        label={label}
        max={max}
        min={min}
        onChange={(next) => onChange(Math.round(next))}
        step={1}
        value={value}
        valueText={`${value.toString()}${suffix}`}
      />
    </div>
  );
}

function TurnIntoShapesSheet() {
  const actions = useCanvasActions();
  const document = useEditorStore((state) => state.document);
  const originalCanvasRef = useRef<HTMLCanvasElement>(null);
  const previewWellRef = useRef<HTMLDivElement>(null);

  const sessionRef = useRef<TraceWorkerSession | null>(null);
  const prepareAbortRef = useRef<AbortController | null>(null);
  const traceAbortRef = useRef<AbortController | null>(null);
  const pendingFullRef = useRef<PendingFullTrace | null>(null);
  const traceTimerRef = useRef<number | null>(null);
  const progressTimerRef = useRef<number | null>(null);
  const commitAbortRef = useRef<AbortController | null>(null);

  const [source, setSource] = useState<CapturedSource | null>(null);
  const [analysis, setAnalysis] = useState<TracePictureAnalysis | null>(null);
  const [options, setOptions] = useState<TraceOptions | null>(null);
  const [userChosePreset, setUserChosePreset] = useState(false);
  const [previewResult, setPreviewResult] = useState<{
    readonly key: string;
    readonly full: boolean;
    readonly result: TraceResult;
  } | null>(null);
  const hasPreviewRef = useRef(false);
  hasPreviewRef.current = previewResult !== null;

  const [zoom, setZoom] = useState<'fit' | '200'>('fit');
  const [pan, setPan] = useState<{ readonly x: number; readonly y: number }>({ x: 0, y: 0 });
  const [isDraggingPan, setIsDraggingPan] = useState(false);
  const dragOriginRef = useRef<{
    readonly pointerId: number;
    readonly startX: number;
    readonly startY: number;
    readonly panX: number;
    readonly panY: number;
  } | null>(null);

  const [tracing, setTracing] = useState(false);
  const [refining, setRefining] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [showProgress, setShowProgress] = useState(false);
  const [progress, setProgress] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const cancelPendingTrace = useCallback(() => {
    if (traceTimerRef.current !== null) {
      window.clearTimeout(traceTimerRef.current);
      traceTimerRef.current = null;
    }
    if (progressTimerRef.current !== null) {
      window.clearTimeout(progressTimerRef.current);
      progressTimerRef.current = null;
    }
    pendingFullRef.current = null;
    traceAbortRef.current?.abort();
    traceAbortRef.current = null;
    setRefining(false);
    setShowProgress(false);
  }, []);

  const handleClose = useCallback(() => {
    cancelPendingTrace();
    prepareAbortRef.current?.abort();
    prepareAbortRef.current = null;
    commitAbortRef.current?.abort();
    commitAbortRef.current = null;
    sessionRef.current?.dispose();
    sessionRef.current = null;
    closeTurnIntoShapes();
  }, [cancelPendingTrace]);

  // Capture source pixels asynchronously and inspect the picture once when opened.
  useEffect(() => {
    const startDoc = useEditorStore.getState().document;
    if (!startDoc) {
      setErrorMessage('Open a picture first.');
      return undefined;
    }

    const abort = new AbortController();
    prepareAbortRef.current = abort;
    const session = createTraceWorkerSession();
    sessionRef.current = session;
    setErrorMessage(null);
    setTracing(true);

    const progressTimer = window.setTimeout(() => {
      if (!abort.signal.aborted) {
        setShowProgress(true);
        setProgress(0.1);
      }
    }, PROGRESS_SHOW_DELAY_MS);

    void (async () => {
      try {
        await awaitPendingFullResolutionUpgrade(startDoc.id);
        if (abort.signal.aborted) return;
        const liveDoc = useEditorStore.getState().document;
        if (!liveDoc || liveDoc.id !== startDoc.id) return;

        let sourcePlan = planTraceSource(liveDoc);
        let pixels: PixelBuffer | null = null;

        if (sourcePlan.sampleActiveLayerOnly) {
          const sample = await sampleActiveLayerOrNull(actions, READBACK_MAX_EDGE, abort.signal);
          if (sample) pixels = sample.pixels;
        }

        if (!pixels && !abort.signal.aborted) {
          sourcePlan = planTraceSource(liveDoc, true);
          const renderer = shopReadyPort()?.renderer();
          if (renderer && typeof renderer.captureCompositeSampleAsync === 'function') {
            pixels = await renderer.captureCompositeSampleAsync(liveDoc, READBACK_MAX_EDGE, abort.signal).catch(() => null);
          }
          if (!pixels && !abort.signal.aborted) {
            pixels = actions?.sampleMergedPixels?.(READBACK_MAX_EDGE) ?? null;
          }
        }

        if (abort.signal.aborted) return;
        if (!pixels || pixels.width <= 0 || pixels.height <= 0) {
          setErrorMessage('Could not read pixels from this picture.');
          setTracing(false);
          return;
        }

        const captured: CapturedSource = {
          document: liveDoc,
          pixels,
          placement: sourcePlan.placement,
          hideSourceLayerIds: sourcePlan.hideSourceLayerIds,
          insertAtRootTop: sourcePlan.insertAtRootTop,
        };
        setSource(captured);

        const inspected = await session.prepare(pixels.data, pixels.width, pixels.height, {
          signal: abort.signal,
          maxWorkingPixels: TRACE_MAX_WORKING_PIXELS,
        });
        if (abort.signal.aborted) return;
        setAnalysis(inspected);
        setOptions(inspected.recommended);
        setUserChosePreset(false);
      } catch (error) {
        if (abort.signal.aborted || error instanceof TraceCancelledError) return;
        setErrorMessage(error instanceof Error ? error.message : 'Could not inspect this picture.');
        setTracing(false);
      } finally {
        window.clearTimeout(progressTimer);
      }
    })();

    return () => {
      window.clearTimeout(progressTimer);
      abort.abort();
      if (prepareAbortRef.current === abort) prepareAbortRef.current = null;
      session.dispose();
      if (sessionRef.current === session) sessionRef.current = null;
    };
  }, [actions]);

  // Draw the original picture into the left canvas whenever captured.
  useLayoutEffect(() => {
    if (source && originalCanvasRef.current) {
      drawPixelsToCanvas(originalCanvasRef.current, source.pixels);
    }
  }, [source]);

  // Re-trace in the worker whenever options change. For large photos, show a snappy preview first
  // and immediately refine to full working quality in the background so preview matches commit 1:1.
  useEffect(() => {
    if (!source || !options || !sessionRef.current) return undefined;
    cancelPendingTrace();
    const session = sessionRef.current;
    const key = optionsKey(options);
    const totalPixels = source.pixels.width * source.pixels.height;
    const needsTwoStage = totalPixels > TRACE_PREVIEW_MAX_PIXELS;

    const controller = new AbortController();
    traceAbortRef.current = controller;
    setErrorMessage(null);

    const timer = window.setTimeout(() => {
      traceTimerRef.current = null;
      if (controller.signal.aborted) return;
      setTracing(true);
      setProgress(0.08);
      progressTimerRef.current = window.setTimeout(() => {
        if (!controller.signal.aborted && !hasPreviewRef.current) setShowProgress(true);
      }, PROGRESS_SHOW_DELAY_MS);

      const runFullTrace = (): Promise<TraceResult> => {
        const fullPromise = session.trace(options, {
          signal: controller.signal,
          onProgress: (p) => {
            if (!controller.signal.aborted) setProgress(p);
          },
        });
        pendingFullRef.current = { key, promise: fullPromise };
        return fullPromise;
      };

      void (async () => {
        try {
          if (needsTwoStage) {
            const fastResult = await session.trace(options, {
              signal: controller.signal,
              previewMaxPixels: TRACE_PREVIEW_MAX_PIXELS,
              onProgress: (p) => {
                if (!controller.signal.aborted) setProgress(p * 0.45);
              },
            });
            if (controller.signal.aborted) return;
            if (progressTimerRef.current !== null) {
              window.clearTimeout(progressTimerRef.current);
              progressTimerRef.current = null;
            }
            setShowProgress(false);
            setTracing(false);
            setPreviewResult({ key, full: false, result: fastResult });

            // Refine to full working resolution right away so swatches, point count, and SVG match commit.
            setRefining(true);
            const fullResult = await runFullTrace();
            if (controller.signal.aborted) return;
            if (pendingFullRef.current?.key === key) pendingFullRef.current = null;
            setRefining(false);
            setPreviewResult({ key, full: true, result: fullResult });
          } else {
            const fullResult = await runFullTrace();
            if (controller.signal.aborted) return;
            if (pendingFullRef.current?.key === key) pendingFullRef.current = null;
            if (progressTimerRef.current !== null) {
              window.clearTimeout(progressTimerRef.current);
              progressTimerRef.current = null;
            }
            setShowProgress(false);
            setTracing(false);
            setPreviewResult({ key, full: true, result: fullResult });
          }
        } catch (error) {
          if (controller.signal.aborted || error instanceof TraceCancelledError) return;
          if (pendingFullRef.current?.key === key) pendingFullRef.current = null;
          if (progressTimerRef.current !== null) {
            window.clearTimeout(progressTimerRef.current);
            progressTimerRef.current = null;
          }
          setShowProgress(false);
          setTracing(false);
          setRefining(false);
          setErrorMessage(error instanceof Error ? error.message : 'Could not trace this picture.');
        }
      })();
    }, hasPreviewRef.current ? TRACE_DEBOUNCE_MS : 0);
    traceTimerRef.current = timer;

    return () => {
      if (traceTimerRef.current === timer) {
        window.clearTimeout(timer);
        traceTimerRef.current = null;
      }
      if (progressTimerRef.current !== null) {
        window.clearTimeout(progressTimerRef.current);
        progressTimerRef.current = null;
      }
      if (pendingFullRef.current?.key === key) pendingFullRef.current = null;
      controller.abort();
    };
  }, [cancelPendingTrace, options, source]);

  const selectPreset = useCallback((preset: TracePreset) => {
    setUserChosePreset(true);
    setOptions(defaultOptionsForPreset(preset, analysis));
  }, [analysis]);

  const updateOptions = useCallback((patch: Partial<TraceOptions>) => {
    setOptions((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const handleZoomChange = useCallback((nextZoom: string) => {
    const z = nextZoom as 'fit' | '200';
    setZoom(z);
    if (z === 'fit') {
      setPan({ x: 0, y: 0 });
      setIsDraggingPan(false);
      dragOriginRef.current = null;
    }
  }, []);

  const aspectW = source?.pixels.width ?? document?.width ?? 4;
  const aspectH = source?.pixels.height ?? document?.height ?? 3;

  const handlePanPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (zoom !== '200' || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragOriginRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      panX: pan.x,
      panY: pan.y,
    };
    setIsDraggingPan(true);
  }, [pan.x, pan.y, zoom]);

  const handlePanPointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin || origin.pointerId !== event.pointerId) return;
    const dx = event.clientX - origin.startX;
    const dy = event.clientY - origin.startY;
    setPan(clampPan(origin.panX + dx, origin.panY + dy, previewWellRef.current, aspectW, aspectH));
  }, [aspectH, aspectW]);

  const handlePanPointerEnd = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin || origin.pointerId !== event.pointerId) return;
    dragOriginRef.current = null;
    setIsDraggingPan(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }, []);

  const handlePanWheel = useCallback((event: ReactWheelEvent<HTMLDivElement>) => {
    if (zoom !== '200') return;
    if (event.cancelable) event.preventDefault();
    setPan((prev) => clampPan(prev.x - event.deltaX, prev.y - event.deltaY, previewWellRef.current, aspectW, aspectH));
  }, [aspectH, aspectW, zoom]);

  const handlePanKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (zoom !== '200') return;
    let dx = 0;
    let dy = 0;
    if (event.key === 'ArrowLeft') dx = PAN_KEYBOARD_STEP;
    else if (event.key === 'ArrowRight') dx = -PAN_KEYBOARD_STEP;
    else if (event.key === 'ArrowUp') dy = PAN_KEYBOARD_STEP;
    else if (event.key === 'ArrowDown') dy = -PAN_KEYBOARD_STEP;
    else if (event.key === '0') {
      event.preventDefault();
      setPan({ x: 0, y: 0 });
      return;
    } else {
      return;
    }
    event.preventDefault();
    setPan((prev) => clampPan(prev.x + dx, prev.y + dy, previewWellRef.current, aspectW, aspectH));
  }, [aspectH, aspectW, zoom]);

  const handleSubmit = useCallback(() => {
    if (committing || !source || !options || !sessionRef.current) return;
    if (shopReadyPort()?.editIsActive()) {
      setErrorMessage('Finish the current tool action first.');
      return;
    }

    const session = sessionRef.current;
    const key = optionsKey(options);
    const reusableFull = pendingFullRef.current?.key === key ? pendingFullRef.current.promise : null;
    if (!reusableFull) {
      cancelPendingTrace();
    } else {
      // Keep the already-running full trace alive; link commit cancellation to its controller.
      const existingTraceAbort = traceAbortRef.current;
      const linkedAbort = new AbortController();
      linkedAbort.signal.addEventListener('abort', () => existingTraceAbort?.abort(), { once: true });
      commitAbortRef.current = linkedAbort;
    }

    const abort = commitAbortRef.current ?? new AbortController();
    commitAbortRef.current = abort;
    setCommitting(true);
    setErrorMessage(null);
    setProgress(0.1);

    const progressTimer = window.setTimeout(() => {
      if (!abort.signal.aborted) setShowProgress(true);
    }, PROGRESS_SHOW_DELAY_MS);

    void (async () => {
      try {
        let finalResult: TraceResult;
        if (previewResult && previewResult.key === key && previewResult.full) {
          finalResult = previewResult.result;
        } else if (reusableFull) {
          finalResult = await reusableFull;
        } else {
          finalResult = await session.trace(options, {
            signal: abort.signal,
            onProgress: (p) => {
              if (!abort.signal.aborted) setProgress(p * 0.65);
            },
          });
        }
        if (abort.signal.aborted) return;

        if (finalResult.layers.length === 0) {
          setErrorMessage('No shapes were found with these settings. Try raising Detail or turning off Leave the background out.');
          return;
        }

        const state = useEditorStore.getState();
        const maxTex = state.resourceBridge?.maxTextureSize ?? 8192;
        const plan = buildTracedGroupPlan({
          document: source.document,
          result: finalResult,
          placement: source.placement,
          hideSourceLayerIds: source.hideSourceLayerIds,
          insertAtRootTop: source.insertAtRootTop,
          maxTextureSize: maxTex,
          historyBytes: state.history.estimatedMemoryBytes,
          history: state.history,
        });
        if (!plan) {
          setErrorMessage('No shapes could be built from these settings.');
          return;
        }

        const outcome = await commitTracedGroup(source.document, plan, abort.signal, {
          rasterize: session.rasterize,
          onProgress: (fraction) => {
            if (!abort.signal.aborted) setProgress(0.65 + fraction * 0.35);
          },
        });
        if (abort.signal.aborted) return;
        if (!outcome.ok) {
          setErrorMessage(outcome.reason);
          return;
        }
        shopReadyPort()?.markDirty();
        handleClose();
      } catch (error) {
        if (abort.signal.aborted || error instanceof TraceCancelledError) return;
        setErrorMessage(error instanceof Error ? error.message : 'Could not create vector layers.');
      } finally {
        window.clearTimeout(progressTimer);
        if (commitAbortRef.current === abort) commitAbortRef.current = null;
        setShowProgress(false);
        setCommitting(false);
      }
    })();
  }, [cancelPendingTrace, committing, handleClose, options, previewResult, source]);

  const svgLayers = useMemo(() => {
    if (!previewResult) return [];
    return previewResult.result.layers.map((layer, index) => ({
      key: `${index.toString()}-${layer.color}`,
      color: layer.color,
      paths: layer.content.shapes.map((shape) => svgPathData(shape.path)).filter(Boolean),
    }));
  }, [previewResult]);

  // Fast allocation-free check for whether multi-color layers pack into one layer to fit memory.
  const combinedForMemoryNotice = useMemo(() => {
    if (!source || !previewResult || previewResult.result.layers.length <= 1) return false;
    const state = useEditorStore.getState();
    const maxTex = state.resourceBridge?.maxTextureSize ?? 8192;
    return willCombineTracedLayersForMemory({
      document: source.document,
      result: previewResult.result,
      placement: source.placement,
      maxTextureSize: maxTex,
      historyBytes: state.history.estimatedMemoryBytes,
      history: state.history,
    });
  }, [previewResult, source]);

  const canSubmit = Boolean(source && options && !committing && (previewResult?.result.layers.length ?? 0) > 0);
  const disabledReason = !document
    ? 'Open a picture first'
    : committing
      ? 'Creating vector layers'
      : tracing && !previewResult
        ? 'Tracing the picture'
        : previewResult && previewResult.result.layers.length === 0
          ? 'No shapes found with these settings'
          : null;

  const isLineArt = options?.preset === 'line-art';
  const colorMin = options?.preset === 'print' ? TRACE_PRINT_MIN_COLORS : TRACE_MIN_COLORS;
  const colorMax = TRACE_MAX_COLORS;

  // Fit both Original canvas and Shapes SVG to the exact same rendered box inside their equal wells.
  const mediaFitStyle = useMemo<CSSProperties>(
    () => (aspectW >= aspectH
      ? { width: '100%', height: 'auto', maxHeight: '100%', aspectRatio: `${aspectW.toString()} / ${aspectH.toString()}` }
      : { height: '100%', width: 'auto', maxWidth: '100%', aspectRatio: `${aspectW.toString()} / ${aspectH.toString()}` }),
    [aspectH, aspectW],
  );
  const zoomTransformStyle = useMemo<CSSProperties>(
    () => (zoom === '200'
      ? { transform: `translate3d(${pan.x.toString()}px, ${pan.y.toString()}px, 0) scale(2)`, transformOrigin: 'center center' }
      : {}),
    [pan.x, pan.y, zoom],
  );
  const shapesSvgStyle = useMemo<CSSProperties>(
    () => ({
      ...(options?.leaveBackgroundOut || analysis?.hasTransparency ? CHECKER_STYLE : { backgroundColor: 'var(--bg-inset)' }),
      ...mediaFitStyle,
      ...zoomTransformStyle,
      willChange: 'transform',
    }),
    [analysis?.hasTransparency, mediaFitStyle, options?.leaveBackgroundOut, zoomTransformStyle],
  );
  const mediaMotionClass = isDraggingPan
    ? 'block transition-none'
    : 'block transition-transform duration-[var(--motion-base)] ease-pro motion-reduce:transition-none';
  const wellPanClass = zoom === '200'
    ? (isDraggingPan ? 'cursor-grabbing select-none touch-none' : 'cursor-grab select-none touch-none')
    : '';

  const summaryText = previewResult
    ? `${countNoun(previewResult.result.layers.length, combinedForMemoryNotice ? 'color' : 'color layer')} · ${countNoun(previewResult.result.totalAnchors, 'point')}${refining ? ' · Refining…' : ''}`
    : tracing
      ? 'Looking at the picture…'
      : '';

  const footer = (
    <>
      <button
        className={DIALOG_CANCEL_BUTTON_CLASS}
        onClick={handleClose}
        type="button"
      >
        Cancel
      </button>
      <button
        aria-disabled={disabledReason ? 'true' : undefined}
        className={disabledReason ? `${DIALOG_SUBMIT_BUTTON_CLASS} ${DIALOG_SUBMIT_REASON_CLASS}` : DIALOG_SUBMIT_BUTTON_CLASS}
        data-trace-submit=""
        onClick={canSubmit ? handleSubmit : undefined}
        title={disabledReason ?? undefined}
        type="button"
      >
        {committing ? 'Making Shapes…' : 'Turn into Shapes'}
      </button>
    </>
  );

  return (
    <Dialog
      footer={footer}
      icon={Shapes}
      onOpenChange={(next) => { if (!next) handleClose(); }}
      open
      subtitle={document?.name ?? 'Turns a picture into sharp vector layers'}
      surfaceWidthClass={DIALOG_WIDTH_CLASS}
      title="Turn into Shapes"
    >
      <div className="flex flex-col gap-5 sm:flex-row" data-turn-into-shapes-dialog="">
        {/* Side-by-side Original and Shapes preview */}
        <div className="flex min-w-0 flex-1 flex-col gap-2.5">
          <div className="grid grid-cols-2 items-center gap-3 text-[12px] text-secondary">
            <span>Original</span>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <span>Shapes</span>
                {zoom === '200' ? (
                  <span className="text-[11px] text-muted" data-trace-pan-hint="">
                    Drag to pan
                  </span>
                ) : null}
              </span>
              <ToggleGroup
                items={[
                  { label: 'Fit', value: 'fit' },
                  { label: '200%', value: '200' },
                ]}
                label="Preview zoom"
                onValueChange={handleZoomChange}
                value={zoom}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3" data-trace-preview-pair="">
            <div
              aria-label={zoom === '200' ? 'Original preview (drag or use arrow keys to pan)' : undefined}
              className={`relative grid h-[min(360px,calc(100vh-300px))] min-h-[240px] place-items-center overflow-hidden rounded-floating bg-canvas p-2.5 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${wellPanClass}`}
              data-trace-pan-x={pan.x}
              data-trace-pan-y={pan.y}
              data-trace-preview-original=""
              onDoubleClick={() => { if (zoom === '200') setPan({ x: 0, y: 0 }); }}
              onKeyDown={handlePanKeyDown}
              onPointerCancel={handlePanPointerEnd}
              onPointerDown={handlePanPointerDown}
              onPointerMove={handlePanPointerMove}
              onPointerUp={handlePanPointerEnd}
              onWheel={handlePanWheel}
              ref={previewWellRef}
              role={zoom === '200' ? 'group' : undefined}
              tabIndex={zoom === '200' ? 0 : undefined}
            >
              <canvas
                aria-label="Original picture"
                className={`${mediaMotionClass} object-contain`}
                ref={originalCanvasRef}
                style={{
                  ...(analysis?.hasTransparency ? CHECKER_STYLE : {}),
                  ...mediaFitStyle,
                  ...zoomTransformStyle,
                }}
              />
            </div>

            <div
              aria-label={zoom === '200' ? 'Shapes preview (drag or use arrow keys to pan)' : undefined}
              className={`relative grid h-[min(360px,calc(100vh-300px))] min-h-[240px] place-items-center overflow-hidden rounded-floating bg-canvas p-2.5 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${wellPanClass}`}
              data-trace-preview-shapes=""
              onDoubleClick={() => { if (zoom === '200') setPan({ x: 0, y: 0 }); }}
              onKeyDown={handlePanKeyDown}
              onPointerCancel={handlePanPointerEnd}
              onPointerDown={handlePanPointerDown}
              onPointerMove={handlePanPointerMove}
              onPointerUp={handlePanPointerEnd}
              onWheel={handlePanWheel}
              role={zoom === '200' ? 'group' : undefined}
              tabIndex={zoom === '200' ? 0 : undefined}
            >
              {previewResult ? (
                <ShapesPreviewSvg
                  className={mediaMotionClass}
                  full={previewResult.full}
                  height={previewResult.result.height}
                  layers={svgLayers}
                  style={shapesSvgStyle}
                  width={previewResult.result.width}
                />
              ) : null}

              {showProgress ? (
                <div
                  className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[color-mix(in_srgb,var(--bg-canvas)_86%,transparent)] px-6"
                  data-trace-progress=""
                  role="status"
                >
                  <div className="w-full max-w-[180px] space-y-1.5">
                    <div className="flex items-baseline justify-between text-[12px]">
                      <span className="text-primary">{committing ? 'Making shapes…' : 'Tracing…'}</span>
                      <span className="numeric text-secondary">{Math.round(progress * 100)}%</span>
                    </div>
                    <div
                      aria-valuemax={100}
                      aria-valuemin={0}
                      aria-valuenow={Math.round(progress * 100)}
                      className="h-1.5 w-full overflow-hidden rounded-full bg-control-fill"
                      role="progressbar"
                    >
                      <div
                        className="h-full rounded-full bg-accent"
                        style={{ width: `${Math.max(6, Math.round(progress * 100)).toString()}%` }}
                      />
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          {/* Quiet summary row + color swatch chips */}
          <div className="flex min-h-5 flex-wrap items-center justify-between gap-2 text-[12px] text-secondary" role="status">
            <span className="numeric" data-trace-summary="">
              {summaryText}
            </span>
            {previewResult && previewResult.result.layers.length > 0 ? (
              <div aria-label="Traced colors" className="flex flex-wrap items-center gap-1" data-trace-swatches="" role="group">
                {previewResult.result.layers.slice(0, 16).map((layer, index) => (
                  <span
                    className="h-3.5 w-3.5 rounded-[3px] shadow-[inset_0_0_0_1px_var(--hairline)]"
                    key={`${index.toString()}-${layer.color}`}
                    style={{ backgroundColor: layer.color }}
                    title={layer.color}
                  />
                ))}
              </div>
            ) : null}
          </div>

          {combinedForMemoryNotice ? (
            <p className="text-[11px] leading-4 text-muted" data-trace-memory-note="">
              Large picture: saved as one layer to fit in memory. Still exports as separate SVG paths.
            </p>
          ) : null}
        </div>

        {/* Right controls column */}
        <div className="flex w-full shrink-0 flex-col gap-4 sm:w-[264px]">
          <section className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className={DIALOG_SECTION_LABEL_CLASS}>Starting point</h3>
              {analysis && !userChosePreset ? (
                <span className="text-[11px] text-muted" data-trace-picked-auto="">
                  Picked from picture
                </span>
              ) : null}
            </div>
            <div className="flex flex-col gap-1.5" role="group" aria-label="Starting point">
              {PRESET_CARDS.map((card) => {
                const chosen = options?.preset === card.id;
                return (
                  <button
                    aria-disabled={committing ? 'true' : undefined}
                    aria-pressed={chosen}
                    className={`flex flex-col items-start rounded-floating px-3 py-2 text-left ${committing ? 'opacity-50' : ''} ${choiceCard(chosen)}`}
                    data-trace-preset={card.id}
                    key={card.id}
                    onClick={() => { if (!committing) selectPreset(card.id); }}
                    type="button"
                  >
                    <span className="text-[12.5px] font-medium leading-4 text-primary">{card.title}</span>
                    <span className="mt-0.5 text-[11px] leading-4 text-secondary">{card.detail}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {options ? (
            <section className="space-y-3">
              <SliderRow
                defaultValue={isLineArt ? 1 : (analysis?.recommended.colors ?? 5)}
                disabled={isLineArt || committing}
                disabledTooltip={isLineArt ? 'Line drawing uses one color' : undefined}
                label="Colors"
                max={colorMax}
                min={colorMin}
                onChange={(colors) => updateOptions({ colors })}
                value={isLineArt ? 1 : Math.max(colorMin, Math.min(colorMax, options.colors))}
              />
              <SliderRow
                defaultValue={analysis?.recommended.detail ?? 60}
                disabled={committing}
                label="Detail"
                max={100}
                min={0}
                onChange={(detail) => updateOptions({ detail })}
                suffix="%"
                value={options.detail}
              />
              <SliderRow
                defaultValue={analysis?.recommended.smoothness ?? 35}
                disabled={committing}
                label="Smoothness"
                max={100}
                min={0}
                onChange={(smoothness) => updateOptions({ smoothness })}
                suffix="%"
                value={options.smoothness}
              />
              <div className="pt-0.5">
                <Checkbox
                  checked={options.leaveBackgroundOut}
                  data-trace-leave-bg=""
                  description={analysis?.uniformBackground ? 'One-color background found' : undefined}
                  disabled={committing}
                  label="Leave the background out"
                  onChange={(event) => updateOptions({ leaveBackgroundOut: event.target.checked })}
                />
              </div>
            </section>
          ) : null}

          {errorMessage ? (
            <div
              className="flex items-start gap-2 rounded-floating bg-danger-surface px-3 py-2 text-[12px] leading-5 text-primary"
              role="alert"
            >
              <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" strokeWidth={2} />
              <p className="min-w-0 flex-1">{errorMessage}</p>
            </div>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}

/**
 * Layer ▸ Turn into Shapes… dialog entry. Stays unmounted until opened so its worker and
 * tracing code load strictly on demand.
 */
export function TurnIntoShapesDialog() {
  const open = useTurnIntoShapesDialog((state) => state.open);
  return open ? <TurnIntoShapesSheet /> : null;
}
