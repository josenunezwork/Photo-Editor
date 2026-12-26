/**
 * Types and defaults for Screenshot presentation ("Make it Presentable") and its annotations.
 * Pure data only: imported by the worker, planner, storage, and UI.
 */

export type ScreenshotBackgroundMode = 'softened' | 'plain' | 'photo';
export type ScreenshotShadowStrength = 'none' | 'soft' | 'deep';
export type ScreenshotFrameKind = 'none' | 'browser' | 'window' | 'phone' | 'laptop';
export type ScreenshotChromeTone = 'auto' | 'light' | 'dark';
export type ScreenshotSizePreset = 'auto' | 'post' | 'slide' | 'page';
export type ScreenshotHideStyle = 'solid' | 'blur';
export type ScreenshotExplainTool = 'move' | 'step' | 'arrow' | 'highlight' | 'magnify' | 'hide';

export interface ScreenshotPixelBuffer {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export interface ScreenshotRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface SoftenedBackdropOption {
  readonly id: string;
  readonly name: string;
  readonly from: string;
  readonly to: string;
  readonly angleDeg: number;
}

/** Detected UI element box in normalized (0..1) coordinates of the active screenshot rect. */
export interface DetectedUiBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly kind: 'control' | 'field' | 'text';
}

export interface ScreenshotDetectionSignals {
  readonly flatRunRatio: number;
  readonly exactFlatRunRatio: number;
  readonly flatBlockRatio: number;
  readonly straightHSegments: number;
  readonly straightVSegments: number;
  readonly axisEdgeRatio: number;
  readonly textBands: number;
  readonly matchesScreenSize: boolean;
}

export interface ScreenshotDetection {
  readonly isScreenshot: boolean;
  readonly confidence: number;
  readonly signals: ScreenshotDetectionSignals;
}

export interface ScreenshotAnalysis {
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  /** Detected content bounds with empty rim cut away, in source pixels. */
  readonly trimRect: ScreenshotRect;
  readonly hasEmptyRim: boolean;
  /** Whether the top bar / screenshot surface reads light or dark. */
  readonly chromeTone: 'light' | 'dark';
  /** Calm studio gradients derived from the screenshot's own colors. */
  readonly softenedOptions: readonly SoftenedBackdropOption[];
  /** Detected UI buttons, fields, and text spans in source pixel coordinates. */
  readonly uiBoxesSource: readonly DetectedUiBox[];
}

/** Persisted as "the last look" for the next screenshot. */
export interface ScreenshotLook {
  readonly trimEmptyRim: boolean;
  readonly backgroundMode: ScreenshotBackgroundMode;
  readonly softenedIndex: number;
  readonly plainColor: string;
  readonly photoBlur: number;
  readonly padding: number;
  readonly cornerRadius: number;
  readonly shadow: ScreenshotShadowStrength;
  readonly frame: ScreenshotFrameKind;
  readonly browserAddress: string;
  readonly chromeTone: ScreenshotChromeTone;
  readonly sizePreset: ScreenshotSizePreset;
  readonly accentColor: string;
  readonly hideStyle: ScreenshotHideStyle;
  readonly magnifyZoom: number;
}

export interface StepAnnotation {
  readonly id: string;
  readonly kind: 'step';
  readonly number: number;
  /** Center in 0..1 normalized coordinates of the displayed screenshot rect. */
  readonly x: number;
  readonly y: number;
  readonly color: string;
}

export interface ArrowAnnotation {
  readonly id: string;
  readonly kind: 'arrow';
  /** Tail and tip in 0..1 normalized coordinates of the displayed screenshot rect. */
  readonly fromX: number;
  readonly fromY: number;
  readonly toX: number;
  readonly toY: number;
  readonly color: string;
}

export interface HighlightAnnotation {
  readonly id: string;
  readonly kind: 'highlight';
  /** Box in 0..1 normalized coordinates of the displayed screenshot rect. */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: string;
}

export interface MagnifyAnnotation {
  readonly id: string;
  readonly kind: 'magnify';
  /** Source spot center in 0..1 normalized coordinates of the displayed screenshot rect. */
  readonly targetX: number;
  readonly targetY: number;
  /** Enlarged loupe center in 0..1 normalized coordinates of the displayed screenshot rect (may extend outside 0..1 into padding). */
  readonly loupeX: number;
  readonly loupeY: number;
  /** Source spot radius as a fraction of screenshot short edge (0.03..0.18). */
  readonly radius: number;
  /** Enlargement factor (1.8..3.2). */
  readonly zoom: number;
}

export interface HideAnnotation {
  readonly id: string;
  readonly kind: 'hide';
  /** Box in 0..1 normalized coordinates of the displayed screenshot rect. */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly style: ScreenshotHideStyle;
  readonly color: string;
}

export type ScreenshotAnnotation =
  | StepAnnotation
  | ArrowAnnotation
  | HighlightAnnotation
  | MagnifyAnnotation
  | HideAnnotation;

/** Curated neutral + coral palette (matches the app's look: black, white, grays, one coral). */
export const SCREENSHOT_PLAIN_SWATCHES: readonly { readonly name: string; readonly color: string }[] = [
  { name: 'Chalk', color: '#f4f4f6' },
  { name: 'Stone', color: '#e6e5e2' },
  { name: 'Mist', color: '#d8d9de' },
  { name: 'Slate', color: '#3b3c40' },
  { name: 'Graphite', color: '#242427' },
  { name: 'Ink', color: '#141416' },
];

export const SCREENSHOT_ACCENT_SWATCHES: readonly { readonly name: string; readonly color: string }[] = [
  { name: 'Coral', color: '#ff6a5c' },
  { name: 'Ink', color: '#1c1c1e' },
  { name: 'White', color: '#f5f5f7' },
];

export const SCREENSHOT_SIZE_PRESETS: Readonly<Record<ScreenshotSizePreset, { readonly label: string; readonly width: number; readonly height: number } | null>> = {
  auto: null,
  post: { label: '1600 × 1200', width: 1600, height: 1200 },
  slide: { label: '1920 × 1080', width: 1920, height: 1080 },
  page: { label: '1600 × 2100', width: 1600, height: 2100 },
};

export const SCREENSHOT_MAGNIFY_ZOOMS = [2, 2.5, 3] as const;

export const DEFAULT_SCREENSHOT_LOOK: ScreenshotLook = {
  trimEmptyRim: true,
  backgroundMode: 'softened',
  softenedIndex: 0,
  plainColor: '#e6e5e2',
  photoBlur: 36,
  padding: 72,
  cornerRadius: 14,
  shadow: 'soft',
  frame: 'none',
  browserAddress: 'example.com',
  chromeTone: 'auto',
  sizePreset: 'auto',
  accentColor: '#ff6a5c',
  hideStyle: 'blur',
  magnifyZoom: 2,
};
