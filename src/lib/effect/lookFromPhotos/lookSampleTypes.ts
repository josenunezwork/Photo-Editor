import type { OpPreset, OpPresetNode } from '@/engine/ops/presets';

export interface LookSampleRaster {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

export interface LookSampleInput {
  readonly id: string;
  readonly name: string;
  /** Analysis-sized RGBA raster (sRGB 8-bit). */
  readonly raster: LookSampleRaster;
  /** Optional native-resolution RGBA crops for accurate film-grain measurement on large photos. */
  readonly grainPatches?: readonly LookSampleRaster[];
}

export interface ToneZoneCast {
  /** Zero-sum sRGB channel offsets (dr + dg + db = 0) representing the gray-axis shift in this tonal zone. */
  readonly dr: number;
  readonly dg: number;
  readonly db: number;
  /** Perceptual Lab shift (a*, b*) for robust cross-sample distance & outlier reporting. */
  readonly a: number;
  readonly b: number;
  /** 0..1 trustworthiness of this zone's neutral-core measurement. */
  readonly confidence: number;
  /** Fraction of pixels in this zone that are genuinely near-gray (C* <= 8). */
  readonly nearGrayFraction: number;
}

export interface LookSampleProfile {
  /** Deterministic content fingerprint independent of sample name or array order. */
  readonly digest: string;
  readonly width: number;
  readonly height: number;
  /** Perceptual sRGB luma quantiles: [p005, p02, p10, p25, p50, p75, p90, p98, p995]. */
  readonly lumaQuantiles: readonly [number, number, number, number, number, number, number, number, number];
  /** Sharpness of the left histogram floor (lower = sharper matte black lift). */
  readonly blackCliff: number;
  readonly shadowsCast: ToneZoneCast;
  readonly midtonesCast: ToneZoneCast;
  readonly highlightsCast: ToneZoneCast;
  /** Overall perceptual HSL saturation quantiles across mid-luma pixels. */
  readonly satP50: number;
  readonly satP75: number;
  readonly satP90: number;
  /** 0..1 indicator that the photo is black-and-white or single-hue monochrome. */
  readonly monochromeScore: number;
  /** Circular hue concentration 0..1 across chromatic pixels (high for monochrome/sepia/cyanotype). */
  readonly hueConcentration: number;
  /** Per-family (Red, Yellow, Green, Cyan, Blue, Magenta) 75th-percentile saturation after cast compensation. */
  readonly familySatP75: readonly [number, number, number, number, number, number];
  /** Fraction of sample pixels belonging to each of the 6 color families. */
  readonly familyCoverage: readonly [number, number, number, number, number, number];
  /** Estimated vignette amount in [-0.75, 0] (0 when corners are not radially darkened). */
  readonly vignetteAmount: number;
  /** Number of quadrants (0..4) showing consistent radial corner darkening. */
  readonly vignetteQuadrants: number;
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

export type SampleOutlierStatus = 'included' | 'reduced' | 'left-out';

export interface SampleWeightReport {
  readonly id: string;
  readonly name: string;
  /** Effective robust weight 0..1 (0 for manually excluded or severe outliers). */
  readonly weight: number;
  readonly status: SampleOutlierStatus;
  /** Plain-English reason when status is 'reduced' or 'left-out'; empty otherwise. */
  readonly reason: string;
}

export interface BuiltLookFromSamples {
  /** Ordinary editable adjustments (at most 5: curves, hue-saturation, color-balance, vignette, film-grain). */
  readonly nodes: readonly OpPresetNode[];
  /** Per-sample contribution and plain-English outlier explanation. */
  readonly sampleReports: readonly SampleWeightReport[];
  /** True when the active samples disagree strongly with one another. */
  readonly mixedSamples: boolean;
  /** Plain-English summary note when samples disagree strongly, else empty. */
  readonly mixedNotice: string;
  /** Deterministic digest of the canonical nodes JSON. */
  readonly lookDigest: string;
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
