import type { QuadCorners } from '@/lib/homography';
import type { SpeckFind } from '@/lib/specks/findSpecks';
import type { Point } from '@/model/types';

export type RestoreFaultId =
  | 'angle'
  | 'dust'
  | 'scratches'
  | 'stains'
  | 'yellowing'
  | 'faded'
  | 'contrast'
  | 'soft';

export const RESTORE_FAULT_ORDER: readonly RestoreFaultId[] = [
  'angle',
  'dust',
  'scratches',
  'stains',
  'yellowing',
  'faded',
  'contrast',
  'soft',
] as const;

export interface RestoreImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

/** Normalized [0..1] visual indicator drawn over the preview when hovering a fault row. */
export type RestoreFaultOverlay =
  | { readonly kind: 'quad'; readonly corners: QuadCorners }
  | { readonly kind: 'spots'; readonly spots: readonly { readonly x: number; readonly y: number; readonly r: number }[] }
  | { readonly kind: 'lines'; readonly lines: readonly (readonly Point[])[] }
  | {
    readonly kind: 'heat';
    readonly cols: number;
    readonly rows: number;
    /** 0..1 intensity per cell showing where this repair acts most strongly. */
    readonly cells: readonly number[];
  };

export interface RestoreFault {
  readonly id: RestoreFaultId;
  /** 0..1 measured severity. Only faults clearly present in the photo are returned. */
  readonly severity: number;
  /** 0..1 starting strength tailored to how strong the fault is. */
  readonly defaultStrength: number;
  /** Optional count for localized repairs (marks, lines, stains). */
  readonly count?: number;
  readonly overlay: RestoreFaultOverlay;
}

export interface DetectedScratch {
  /** Centerline points in working image pixels (scaled cleanly to full resolution on Keep). */
  readonly points: readonly Point[];
  readonly thickness: number;
  readonly bright: boolean;
  readonly hasFoldShade: boolean;
  readonly workingWidth: number;
  readonly workingHeight: number;
}

export interface DetectedStain {
  /** Bounding box in working pixels. */
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly workingWidth: number;
  readonly workingHeight: number;
  /** Per-pixel Beer-Lambert optical film density (0 outside stain). */
  readonly density: Float32Array;
  /** Per-channel log-absorption factors [kR, kG, kB] applied as exp(+kC * density * strength). */
  readonly absorption: readonly [number, number, number];
  /** Soft ellipse summary for clean hover display (normalized 0..1). */
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
}

export interface YellowingParams {
  /** True when neutralizing an aged B&W print back to pure neutral monochrome. */
  readonly monochrome: boolean;
  /** Perceptual sRGB channel gains [rr, gg, bb] that remove paper yellowing while conserving luma. */
  readonly gains: readonly [number, number, number];
}

export interface FadedColorParams {
  /** Per-channel sRGB [lowInput, highInput, gamma] for R, G, B to undo dye shift and milky floor. */
  readonly red: readonly [number, number, number];
  readonly green: readonly [number, number, number];
  readonly blue: readonly [number, number, number];
  /** Conservative vibrance boost (0..0.38) matching measured dye washout. */
  readonly vibrance: number;
}

export interface ContrastParams {
  /** Value channel sRGB Levels [lowInput, highInput, gamma]. */
  readonly lowInput: number;
  readonly highInput: number;
  readonly gamma: number;
}

export interface SoftnessParams {
  /** Edge-safe sharpen radius in pixels at 1600px reference edge. */
  readonly stdDev: number;
  /** Edge-safe sharpen strength (0..1.4). */
  readonly scale: number;
  /** Lightness threshold keeping smooth skin and sky grain untouched. */
  readonly threshold: number;
}

export interface AngledPrintParams {
  /** Normalized [0..1] quad corners of the print [TL, TR, BR, BL] in source photo coordinates. */
  readonly corners: QuadCorners;
  /** Natural rectified output aspect ratio (width / height). */
  readonly aspectRatio: number;
  /** Max corner deviation from 90° or lean angle in degrees. */
  readonly skewDegrees: number;
}

export interface RestorePhotoAnalysis {
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly workingWidth: number;
  readonly workingHeight: number;
  readonly isMonochrome: boolean;
  readonly faults: readonly RestoreFault[];
  readonly angle: AngledPrintParams | null;
  /** Dust finds (working coordinates, scaled to full resolution on Keep). */
  readonly dustFinds: readonly SpeckFind[];
  /** Scratch/hair finds from findSpecks (working coordinates). */
  readonly speckScratches: readonly SpeckFind[];
  /** Long scratches and folds detected by ridge tracing (working coordinates). */
  readonly longScratches: readonly DetectedScratch[];
  readonly stains: readonly DetectedStain[];
  readonly yellowing: YellowingParams | null;
  readonly faded: FadedColorParams | null;
  readonly contrast: ContrastParams | null;
  readonly soft: SoftnessParams | null;
}

export interface RestoreSettings {
  readonly enabled: Readonly<Record<RestoreFaultId, boolean>>;
  readonly strength: Readonly<Record<RestoreFaultId, number>>;
  /** Off by default; only offered on B&W photos when the person asks for toning. */
  readonly toningEnabled: boolean;
  readonly toningStrength: number;
}

export function initialRestoreSettings(analysis: RestorePhotoAnalysis): RestoreSettings {
  const enabled: Record<RestoreFaultId, boolean> = {
    angle: false,
    dust: false,
    scratches: false,
    stains: false,
    yellowing: false,
    faded: false,
    contrast: false,
    soft: false,
  };
  const strength: Record<RestoreFaultId, number> = {
    angle: 1,
    dust: 1,
    scratches: 1,
    stains: 1,
    yellowing: 1,
    faded: 1,
    contrast: 1,
    soft: 1,
  };
  for (const fault of analysis.faults) {
    enabled[fault.id] = true;
    strength[fault.id] = fault.defaultStrength;
  }
  return {
    enabled,
    strength,
    toningEnabled: false,
    toningStrength: 0.35,
  };
}
