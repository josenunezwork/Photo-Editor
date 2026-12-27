import type { OpPreset, OpPresetNode } from '@/engine/ops/presets';

export interface LookSampleRaster {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

/** How shadows, middle or lights tint what should be gray, in sRGB steps of 0..1. */
export interface LookSampleZoneCast {
  /** Red against blue, halved: above 0 is warm, below 0 is cool. */
  readonly warm: number;
  /** Green against the mean of the three channels. */
  readonly green: number;
  /** 0..1: how far this zone can be believed. Little of the picture, or colored things only, counts little. */
  readonly vote: number;
}

export interface LookSampleProfile {
  /** Deterministic content fingerprint independent of sample name or array order. */
  readonly digest: string;
  readonly width: number;
  readonly height: number;
  /** Brightness (sRGB luma): the darkest end, the middle, the lightest end, and the standard deviation. */
  readonly black: number;
  readonly middle: number;
  readonly white: number;
  readonly spread: number;
  /** Shadows, middle, lights. */
  readonly casts: readonly [LookSampleZoneCast, LookSampleZoneCast, LookSampleZoneCast];
  /** The mean of the whole picture on the same scale as `warm`, things and all. */
  readonly warmth: number;
  /** Lab chroma of the strongest colors and of the more ordinary ones, with the cast taken off first. */
  readonly strongColor: number;
  readonly someColor: number;
  /** How far colors lie from the one their brightness usually has here: near 0 in a black and white or toned print. */
  readonly stray: number;
  /** Estimated vignette amount in [-0.72, 0] (0 unless at least three corners are darker than what lies inside them). */
  readonly vignetteAmount: number;
  /** Estimated film-grain intensity in [0, 0.65] (0 for clean photos). */
  readonly grainIntensity: number;
  /** Estimated film-grain size in [1.0, 2.5]. */
  readonly grainSize: number;
  /** Whether measured grain is predominantly monochrome. */
  readonly grainMonochrome: boolean;
}

export interface MeasuredLookSample {
  readonly id: string;
  readonly name: string;
  readonly profile: LookSampleProfile;
}

export interface SampleWeightReport {
  readonly id: string;
  readonly name: string;
  /** 0..1: how much it counts. 0 when the person took it out, or when it lies too far from the others. */
  readonly weight: number;
  /** Why it counts less or not at all, as in "because it is …". Empty when it counts in full or the person took it out. */
  readonly reason: string;
}

export interface BuiltLookFromSamples {
  /** At most five ordinary adjustments: curves, vibrance or hue-saturation, color-balance, vignette, film-grain. */
  readonly nodes: readonly OpPresetNode[];
  readonly sampleReports: readonly SampleWeightReport[];
  /** True when the samples that count disagree strongly with one another, which makes the Look gentle. */
  readonly mixedSamples: boolean;
}

export function buildLookPresetCandidate(
  id: string,
  label: string,
  nodes: readonly OpPresetNode[],
  strength = 1,
): OpPreset {
  const clamped = Number.isFinite(strength) ? Math.min(1, Math.max(0.05, strength)) : 1;
  return {
    id,
    label,
    nodes: nodes.map((node) => {
      const baseOpacity = node.opacity ?? 1;
      const combined = Math.round(baseOpacity * clamped * 10000) / 10000;
      if (combined >= 0.9999) {
        const { opacity: _opacity, ...rest } = node;
        return rest;
      }
      return { ...node, opacity: combined };
    }),
  };
}
