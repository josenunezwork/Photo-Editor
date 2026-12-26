import type { VectorContent } from '@/model/VectorContent';

/** The three starting points offered by Layer ▸ Turn into Shapes…. */
export type TracePreset = 'logo' | 'line-art' | 'print';

/** Settings chosen by the app or tuned by the person in Turn into Shapes…. */
export interface TraceOptions {
  readonly preset: TracePreset;
  /** Number of flat foreground colors (1 for line drawing, 2–24 for logo/print). */
  readonly colors: number;
  /** 0..100: higher keeps smaller features and tighter curve tolerances. */
  readonly detail: number;
  /** 0..100: higher smooths noise and favors gentler curves over sharp corners. */
  readonly smoothness: number;
  /** Omit the detected uniform or paper background so the traced shapes float cleanly. */
  readonly leaveBackgroundOut: boolean;
}

/** What the app saw when it looked at the picture before the first trace. */
export interface TracePictureAnalysis {
  readonly recommended: TraceOptions;
  readonly uniformBackground: boolean;
  /** `#rrggbb` of the detected solid/paper background, or null when transparent or varied. */
  readonly backgroundColor: string | null;
  readonly hasTransparency: boolean;
  readonly isPaperLighting: boolean;
}

/** One traced color layer, ready to become a vector layer in the group. */
export interface TracedColorLayer {
  /** `#rrggbb` flat fill color of this layer. */
  readonly color: string;
  /** Pixel area in working coordinates (layers are ordered largest first = bottom of stack). */
  readonly pixelArea: number;
  /** Number of Bezier anchors across all subpaths of this layer. */
  readonly anchorCount: number;
  /** Vector content in the original picture's coordinate space (`0..width × 0..height`). */
  readonly content: VectorContent;
}

/** Complete output of tracing one picture. */
export interface TraceResult {
  readonly width: number;
  readonly height: number;
  readonly workingWidth: number;
  readonly workingHeight: number;
  /** Ordered bottom-to-top (largest area first at index 0). */
  readonly layers: readonly TracedColorLayer[];
  readonly totalAnchors: number;
  readonly elapsedMs: number;
  readonly analysis: TracePictureAnalysis;
}

/** Minimal cancellation token satisfied by both `AbortSignal` and worker shared-memory flags. */
export interface TraceCancelSignal {
  readonly aborted: boolean;
}

/** Cooperative progress / cancellation hooks for tracing. */
export interface TraceRunControl {
  readonly signal?: TraceCancelSignal;
  readonly onProgress?: (progress: number) => void;
  /** Cap on working pixel count; larger pictures are area-averaged down first and mapped back. */
  readonly maxWorkingPixels?: number;
}

/** Thrown when a trace job is cancelled before completion. */
export class TraceCancelledError extends Error {
  constructor() {
    super('Trace cancelled');
    this.name = 'TraceCancelledError';
  }
}

export const TRACE_MIN_COLORS = 1;
export const TRACE_MAX_COLORS = 24;
export const TRACE_PRINT_MIN_COLORS = 6;

/** Working pixel cap for final quality trace (~2 MP keeps 2 MP native and scales 24 MP down cleanly). */
export const TRACE_MAX_WORKING_PIXELS = 2_000_000;
/** Working pixel cap for snappy interactive preview updates while moving sliders. */
export const TRACE_PREVIEW_MAX_PIXELS = 420_000;

export function defaultOptionsForPreset(
  preset: TracePreset,
  analysis?: TracePictureAnalysis | null,
): TraceOptions {
  const leaveBg = analysis ? analysis.uniformBackground : preset !== 'print';
  if (preset === 'line-art') {
    return {
      preset: 'line-art',
      colors: 1,
      detail: 68,
      smoothness: 30,
      leaveBackgroundOut: true,
    };
  }
  if (preset === 'print') {
    return {
      preset: 'print',
      colors: 12,
      detail: 50,
      smoothness: 48,
      leaveBackgroundOut: analysis ? analysis.hasTransparency : false,
    };
  }
  const logoColors = analysis && analysis.recommended.preset === 'logo'
    ? analysis.recommended.colors
    : 5;
  return {
    preset: 'logo',
    colors: Math.max(2, Math.min(12, logoColors)),
    detail: 62,
    smoothness: 34,
    leaveBackgroundOut: leaveBg,
  };
}
