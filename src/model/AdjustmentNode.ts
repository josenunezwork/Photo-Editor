import type { AdjustmentArea } from './adjustmentAreaRecords';

export type AdjustmentOpType =
  | 'brightness-contrast'
  | 'levels'
  | 'curves'
  | 'shadows-highlights'
  | 'exposure'
  | 'threshold'
  | 'invert-perceptual'
  | 'invert-linear'
  | 'desaturate'
  | 'posterize'
  | 'hue-saturation'
  | 'color-balance'
  | 'selective-color'
  | 'gaussian-blur'
  | 'unsharp-mask'
  | 'sharpen'
  | 'noise-rgb'
  | 'noise-hsv'
  | 'spread'
  | 'pixelize'
  | 'vibrance'
  | 'color-temperature'
  | 'black-white'
  | 'channel-mixer'
  | 'solarize'
  | 'box-blur'
  | 'motion-blur'
  | 'radial-blur'
  | 'vignette'
  | 'emboss'
  | 'edge-detect'
  | 'glow'
  | 'halftone'
  | 'twirl'
  | 'ripple'
  | 'waves'
  | 'pinch'
  | 'lens-distortion'
  | 'lens-correction'
  | 'polar-coords'
  | 'gradient-map'
  | '3d-lut'
  | 'tritone'
  | 'sepia'
  | 'photo-filter'
  | 'color-fill'
  | 'clarity'
  | 'smooth-skin'
  | 'split-toning'
  | 'chromatic-aberration'
  | 'film-grain'
  | 'kaleidoscope'
  | 'oil-paint'
  | 'tilt-shift'
  | 'scanlines'
  | 'high-pass'
  | 'comic'
  | 'sketch'
  | 'dither'
  | 'lens-flare'
  | 'light-leak'
  | 'clouds'
  | 'glitch';

export type CurveChannel = 'value' | 'red' | 'green' | 'blue' | 'alpha';
export type LevelsChannel = CurveChannel;

export interface CurveControlPoint {
  /** Stable local identity for keyboard focus and drag continuity. Older archives omit it and are normalized on use. */
  id?: string;
  x: number;
  y: number;
}

export type CurveMap = Record<CurveChannel, CurveControlPoint[]>;

/** A serializable perceptual ramp shared by non-destructive color operations. */
export interface GradientRamp {
  stops: Array<{ id: string; offset: number; color: string; opacity: number }>;
}

export interface LevelsChannelState {
  lowInput: number;
  highInput: number;
  gamma: number;
  lowOutput: number;
  highOutput: number;
  clampInput: boolean;
  clampOutput: boolean;
}

export type LevelsMap = Record<LevelsChannel, LevelsChannelState>;

export type AdjustmentParamValue = number | number[] | string | boolean | CurveMap | LevelsMap | GradientRamp;

export interface AdjustmentNode {
  id: string;
  type: AdjustmentOpType;
  params: Record<string, AdjustmentParamValue>;
  enabled: boolean;
  /** Effect strength 0..1 — mixes the node's output with its input (Photoshop "Fade"). Defaults to 1. */
  opacity?: number;
  /** Archive admission may disable a node whose immutable local payload is absent. */
  disabledReason?: 'missing-lut-asset' | 'missing-area';
  /** The part of the picture this node changes; absent means the whole layer. See AdjustmentArea.ts. */
  area?: AdjustmentArea;
  /**
   * Written by Ask for work kept with nothing selected, and by files older than areas. It means "the whole layer", so
   * opening an older file that was saved with a live selection gives this node no area.
   */
  selection?: 'ignore';
  /** On a look Ask kept: a fingerprint of its layer as Ask left it (`keptLookMemory.ts`). Changes nothing that is drawn. */
  asLeft?: string;
}

/** Switched off because something it needs is missing, so turning it back on would show the wrong picture. */
export function adjustmentUnavailable(node: AdjustmentNode): boolean {
  return !node.enabled && node.disabledReason !== undefined;
}
