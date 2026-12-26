import {
  analyzePicture,
  buildWorkingImage,
  downscaleRgbaIfNeeded,
  enlargedIfSmall,
  enlargedRegions,
  quantizeWorkingImage,
  type WorkingImage,
} from './traceColor';
import { buildTracedVectorLayers } from './traceGeometry';
import {
  TRACE_MAX_WORKING_PIXELS,
  TraceCancelledError,
  type TraceOptions,
  type TracePictureAnalysis,
  type TraceResult,
  type TraceRunControl,
} from './traceTypes';

/** Reusable prepared working buffer so slider drags re-trace without re-converting RGBA -> OKLab. */
export interface PreparedTracePicture {
  readonly width: number;
  readonly height: number;
  readonly working: WorkingImage;
  /** For a small picture, the enlarged copy its outlines are followed on. */
  readonly large: WorkingImage | null;
  readonly analysis: TracePictureAnalysis;
}

/**
 * Inspects a picture once, prepares its area-averaged working copy (capped so 24 MP photos stay
 * fast), and returns the auto-picked starting point (`Logo`, `Line drawing or signature`, or
 * `Photo as a print`) and background setting.
 */
export function preparePictureForTrace(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  maxWorkingPixels: number = TRACE_MAX_WORKING_PIXELS,
  cachedAnalysis?: TracePictureAnalysis,
): PreparedTracePicture {
  const analysis = cachedAnalysis ?? analyzePicture(rgba, width, height);
  const scaled = downscaleRgbaIfNeeded(rgba, width, height, maxWorkingPixels);
  const working = buildWorkingImage(scaled.rgba, scaled.width, scaled.height);
  return { width, height, working, large: enlargedIfSmall(scaled.rgba, scaled.width, scaled.height), analysis };
}

/** Traces an already-prepared picture using the chosen options (fast path for interactive sliders). */
export function tracePreparedPicture(
  { analysis, height, large, width, working }: PreparedTracePicture,
  options: TraceOptions,
  control?: Pick<TraceRunControl, 'signal' | 'onProgress'>,
): TraceResult {
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const signal = control?.signal;
  const onProgress = control?.onProgress;

  if (signal?.aborted) throw new TraceCancelledError();
  onProgress?.(0.05);

  // Ink is found on the enlarged copy at once. Colors are told apart at the real size, where a soft edge is one pixel wide.
  const outlined = large ?? working, seen = options.preset === 'line-art' ? outlined : working;
  const found = quantizeWorkingImage(seen, options, analysis, signal);
  const regions = seen === outlined ? found : enlargedRegions(found, working, outlined);
  if (signal?.aborted) throw new TraceCancelledError();
  onProgress?.(0.32);

  const layers = buildTracedVectorLayers(outlined, regions, options, width, height, signal, onProgress);

  const totalAnchors = layers.reduce((sum, layer) => sum + layer.anchorCount, 0);
  const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    width,
    height,
    workingWidth: outlined.width,
    workingHeight: outlined.height,
    layers,
    totalAnchors,
    elapsedMs: Math.max(0, endedAt - startedAt),
    analysis,
  };
}

/** One-shot trace of an RGBA picture: analyzes if options are omitted, traces, and returns vector layers. */
export function tracePicture(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  options?: TraceOptions,
  control?: TraceRunControl,
): TraceResult {
  const prepared = preparePictureForTrace(
    rgba,
    width,
    height,
    control?.maxWorkingPixels ?? TRACE_MAX_WORKING_PIXELS,
  );
  return tracePreparedPicture(prepared, options ?? prepared.analysis.recommended, control);
}
