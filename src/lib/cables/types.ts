/**
 * Data types for finding and removing cables, wires and strings on a photo.
 * Pure data: no DOM, no React, no GPU.
 */

export interface CableImage {
  readonly width: number;
  readonly height: number;
  /** Straight-alpha sRGB bytes. Transparent pixels are ignored. */
  readonly data: Uint8Array | Uint8ClampedArray;
}

export interface CablePoint {
  readonly x: number;
  readonly y: number;
}

export interface CableFind {
  /** Stable id within one search (or for a line added by hand). */
  readonly id: string;
  /** Ordered centerline points in layer/photo pixels. */
  readonly points: readonly CablePoint[];
  /** Estimated full width of the cable at each point, in photo pixels. */
  readonly widths: readonly number[];
  /** Median width across the cable, in photo pixels. */
  readonly width: number;
  /** Arc length of the cable, in photo pixels. */
  readonly length: number;
  /** 0 (barely a cable) to 1 (unmistakably one). Hand-added lines use 1. */
  readonly score: number;
  /** True when the person drew this line by hand; stays visible at every slider position. */
  readonly manual?: boolean;
  /**
   * Occluded arc-length intervals `[fromPx, toPx]` along `points` where the cable passes behind
   * an object (chimney, pole, branch, person). Shown on the overlay as one clickable line, but
   * skipped during healing so occluders are never altered.
   */
  readonly gaps?: readonly (readonly [number, number])[];
}

export interface CableSearch {
  readonly finds: readonly CableFind[];
}
