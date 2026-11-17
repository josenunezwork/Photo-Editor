import { encodeLinear, median, percentileSorted, SRGB8_TO_LINEAR } from './color';
import { sampleStudioSweepAt, type StudioSweepField } from './plainBackgroundCutout';

export interface ProductToneSample {
  readonly id: string;
  /** Median linear-light Rec.709 luminance of confident opaque foreground pixels, or `null` when unavailable. */
  readonly subjectLuminance: number | null;
  /** Estimated scene illuminant ratios `[r, g, b]` normalized to mean `1`. */
  readonly neutralPoint: readonly [number, number, number];
  readonly neutralSource: 'backdrop' | 'subject-neutral' | 'identity';
  readonly p99ChannelLinear: number;
  readonly sampledPixels: number;
  /** False when segmentation is uncertain so cluttered rejects never skew the set target. */
  readonly includeInSetMedian?: boolean;
}

export interface ImageToneAdjustment {
  readonly id: string;
  readonly exposureEv: number;
  readonly wbGains: readonly [number, number, number];
  readonly identity: boolean;
}

export interface SetTonePlan {
  readonly targetLuminance: number | null;
  readonly targetNeutralPoint: readonly [number, number, number];
  readonly referenceCount: number;
  readonly adjustments: ReadonlyMap<string, ImageToneAdjustment>;
}

export interface ToneShaderControls {
  readonly exposureMilliEv: number;
  readonly temperaturePermille: number;
  readonly tintPermille: number;
}

const LUMA_R = 0.2126;
const LUMA_G = 0.7152;
const LUMA_B = 0.0722;
const HIGHLIGHT_KNEE_Y = 0.68;
const HIGHLIGHT_CEILING_Y = 0.995;

function clamp(value: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, value));
}

function quantize4(value: number): number {
  const rounded = Math.round(value * 10_000) / 10_000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function normalizeMeanOne(rgb: readonly [number, number, number]): [number, number, number] {
  const mean = (rgb[0] + rgb[1] + rgb[2]) / 3;
  if (!(mean > 1e-6)) return [1, 1, 1];
  return [rgb[0] / mean, rgb[1] / mean, rgb[2] / mean];
}

/**
 * Measures foreground (or whole-frame when `subjectAlpha` is absent) median linear luminance and
 * scene illuminant white point, excluding backdrop transmission through clear glass.
 */
export function measureProductToneSample(input: {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly subjectAlpha?: Uint8Array | null;
  readonly sweep?: StudioSweepField | null;
  readonly includeInSetMedian?: boolean;
}): ProductToneSample {
  const { id, width, height, rgba, subjectAlpha = null, sweep = null, includeInSetMedian = true } = input;
  const n = width * height;
  const stride = Math.max(1, Math.floor(n / 65_536));
  const luminances: number[] = [];
  const channelMaxes: number[] = [];
  const neutralRs: number[] = [], neutralGs: number[] = [], neutralBs: number[] = [];
  const bPix = new Float64Array(3);

  for (let i = 0; i < n; i += stride) {
    const p = i * 4;
    const coverage = subjectAlpha ? subjectAlpha[i]! : rgba[p + 3]!;
    if (coverage < 220) continue;
    if (sweep) {
      const y = Math.floor(i / width), x = i - y * width;
      const wx = Math.min(sweep.width - 1, Math.floor((x + 0.5) * sweep.width / width));
      const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * sweep.height / height));
      sampleStudioSweepAt(sweep, wx, wy, bPix);
      const diff = Math.max(
        Math.abs(rgba[p]! - bPix[0]!),
        Math.abs(rgba[p + 1]! - bPix[1]!),
        Math.abs(rgba[p + 2]! - bPix[2]!),
      );
      if (diff <= sweep.sweepThreshold + 12) {
        const rRatio = rgba[p]! / Math.max(1, bPix[0]!);
        const gRatio = rgba[p + 1]! / Math.max(1, bPix[1]!);
        const bRatio = rgba[p + 2]! / Math.max(1, bPix[2]!);
        if (Math.max(rRatio, gRatio, bRatio) - Math.min(rRatio, gRatio, bRatio) <= 0.055) continue;
      }
    }
    const rL = SRGB8_TO_LINEAR[rgba[p]!]!;
    const gL = SRGB8_TO_LINEAR[rgba[p + 1]!]!;
    const bL = SRGB8_TO_LINEAR[rgba[p + 2]!]!;
    const yL = LUMA_R * rL + LUMA_G * gL + LUMA_B * bL;
    const maxL = Math.max(rL, gL, bL), minL = Math.min(rL, gL, bL);
    channelMaxes.push(maxL);
    if (yL > 0.005 && yL < 0.96) luminances.push(yL);
    if (yL >= 0.06 && yL <= 0.88 && maxL - minL <= 0.12 * Math.max(0.05, maxL)) {
      const avg = (rL + gL + bL) / 3;
      if (avg > 1e-4) {
        neutralRs.push(rL / avg);
        neutralGs.push(gL / avg);
        neutralBs.push(bL / avg);
      }
    }
  }

  let neutralPoint: [number, number, number] = [1, 1, 1];
  let neutralSource: ProductToneSample['neutralSource'] = 'identity';

  if (sweep) {
    const swN = sweep.width * sweep.height;
    const swStride = Math.max(1, Math.floor(swN / 16_384));
    const bgR: number[] = [], bgG: number[] = [], bgB: number[] = [];
    for (let wi = 0; wi < swN; wi += swStride) {
      if (!sweep.cleanSweep[wi]) continue;
      const wy = Math.floor(wi / sweep.width), wx = wi - wy * sweep.width;
      sampleStudioSweepAt(sweep, wx, wy, bPix);
      bgR.push(bPix[0]!); bgG.push(bPix[1]!); bgB.push(bPix[2]!);
    }
    if (bgR.length >= 32) {
      const mR = median(bgR), mG = median(bgG), mB = median(bgB);
      const minCh = Math.min(mR, mG, mB), maxCh = Math.max(mR, mG, mB);
      // Unclipped pale sweeps carry the studio illuminant directly; pure >=252 digital sweeps clip cast info.
      if (minCh >= 155 && maxCh <= 250 && maxCh - minCh <= 30) {
        const linR = SRGB8_TO_LINEAR[clamp(Math.round(mR), 1, 254)]!;
        const linG = SRGB8_TO_LINEAR[clamp(Math.round(mG), 1, 254)]!;
        const linB = SRGB8_TO_LINEAR[clamp(Math.round(mB), 1, 254)]!;
        neutralPoint = normalizeMeanOne([linR, linG, linB]);
        neutralSource = 'backdrop';
      }
    }
  }

  if (neutralSource === 'identity' && neutralRs.length >= 48) {
    neutralPoint = normalizeMeanOne([median(neutralRs), median(neutralGs), median(neutralBs)]);
    neutralSource = 'subject-neutral';
  }

  channelMaxes.sort((a, b) => a - b);
  return {
    id,
    subjectLuminance: luminances.length >= 32 ? median(luminances) : null,
    neutralPoint,
    neutralSource,
    p99ChannelLinear: channelMaxes.length > 0 ? percentileSorted(channelMaxes, 0.99) : 0,
    sampledPixels: channelMaxes.length,
    includeInSetMedian,
  };
}

/**
 * Plans bounded per-image exposure and white-balance corrections from the set median luminance
 * and neutral-point estimate.
 */
export function planSetToneMatch(
  samples: readonly ProductToneSample[],
  bounds: {
    readonly maxExposureEv?: number;
    readonly maxWbGainDelta?: number;
    readonly matchWhiteBalance?: boolean;
  } = {},
): SetTonePlan {
  const maxExposureEv = bounds.maxExposureEv ?? 0.45;
  const maxWbGainDelta = bounds.maxWbGainDelta ?? 0.1;
  const matchWhiteBalance = bounds.matchWhiteBalance ?? true;

  const valid = samples.filter(sample => sample.subjectLuminance !== null && sample.sampledPixels >= 32);
  const clean = valid.filter(sample => sample.includeInSetMedian !== false);
  const reference = clean.length > 0 ? clean : valid;

  if (reference.length === 0) {
    const adjustments = new Map<string, ImageToneAdjustment>();
    for (const sample of samples) {
      adjustments.set(sample.id, { id: sample.id, exposureEv: 0, wbGains: [1, 1, 1], identity: true });
    }
    return { targetLuminance: null, targetNeutralPoint: [1, 1, 1], referenceCount: 0, adjustments };
  }

  const targetLuminance = clamp(
    median(reference.map(sample => sample.subjectLuminance!)),
    0.08,
    0.68,
  );
  const targetNeutralPoint: [number, number, number] = matchWhiteBalance
    ? normalizeMeanOne([
        median(reference.map(sample => sample.neutralPoint[0])),
        median(reference.map(sample => sample.neutralPoint[1])),
        median(reference.map(sample => sample.neutralPoint[2])),
      ])
    : [1, 1, 1];

  const adjustments = new Map<string, ImageToneAdjustment>();
  for (const sample of samples) {
    if (sample.subjectLuminance === null || sample.sampledPixels < 32) {
      adjustments.set(sample.id, { id: sample.id, exposureEv: 0, wbGains: [1, 1, 1], identity: true });
      continue;
    }
    const rawEv = Math.log2(targetLuminance / Math.max(0.02, sample.subjectLuminance));
    const exposureEv = quantize4(clamp(rawEv, -maxExposureEv, maxExposureEv));

    let wbGains: [number, number, number] = [1, 1, 1];
    if (matchWhiteBalance) {
      const clampedGains: [number, number, number] = [
        clamp(targetNeutralPoint[0] / Math.max(0.5, sample.neutralPoint[0]), 1 - maxWbGainDelta, 1 + maxWbGainDelta),
        clamp(targetNeutralPoint[1] / Math.max(0.5, sample.neutralPoint[1]), 1 - maxWbGainDelta, 1 + maxWbGainDelta),
        clamp(targetNeutralPoint[2] / Math.max(0.5, sample.neutralPoint[2]), 1 - maxWbGainDelta, 1 + maxWbGainDelta),
      ];
      const gainLuma = LUMA_R * clampedGains[0] + LUMA_G * clampedGains[1] + LUMA_B * clampedGains[2];
      wbGains = [
        quantize4(clampedGains[0] / gainLuma),
        quantize4(clampedGains[1] / gainLuma),
        quantize4(clampedGains[2] / gainLuma),
      ];
    }
    const identity = Math.abs(exposureEv) < 1e-4
      && Math.max(Math.abs(wbGains[0] - 1), Math.abs(wbGains[1] - 1), Math.abs(wbGains[2] - 1)) < 1e-4;
    adjustments.set(sample.id, { id: sample.id, exposureEv, wbGains, identity });
  }

  return { targetLuminance, targetNeutralPoint, referenceCount: reference.length, adjustments };
}

/**
 * Maps linear-light exposure and white-balance gains onto the non-destructive `exposure` and
 * `color-temperature` adjustment parameters (`vec3(1 + 0.30*t + 0.06*ti, 1 - 0.12*ti, 1 - 0.30*t + 0.06*ti)`).
 */
export function toneAdjustmentToShaderControls(
  adjustment: Pick<ImageToneAdjustment, 'exposureEv' | 'wbGains'>,
): ToneShaderControls {
  const exposureMilliEv = Math.round(clamp(adjustment.exposureEv, -2, 2) * 1000) || 0;
  const srgbGains = normalizeMeanOne([
    Math.max(0.25, adjustment.wbGains[0]) ** (1 / 2.2),
    Math.max(0.25, adjustment.wbGains[1]) ** (1 / 2.2),
    Math.max(0.25, adjustment.wbGains[2]) ** (1 / 2.2),
  ]);
  const temperature = clamp((srgbGains[0] - srgbGains[2]) / 0.6, -1, 1);
  const tint = clamp(((srgbGains[0] + srgbGains[2]) / 2 - srgbGains[1]) / 0.18, -1, 1);
  return {
    exposureMilliEv,
    temperaturePermille: Math.round(temperature * 1000) || 0,
    tintPermille: Math.round(tint * 1000) || 0,
  };
}

/**
 * Builds three 256-entry sRGB8 lookup tables with a C1 monotonic rational highlight shoulder
 * above `HIGHLIGHT_KNEE_Y` so unclipped highlights (`0..254`) never clip to `255`.
 */
export function buildToneChannelLuts(
  adjustment: Pick<ImageToneAdjustment, 'exposureEv' | 'wbGains'>,
): [Uint8Array, Uint8Array, Uint8Array] {
  const exposureScale = 2 ** adjustment.exposureEv;
  return [0, 1, 2].map(channel => {
    const lut = new Uint8Array(256);
    const gain = adjustment.wbGains[channel]! * exposureScale;
    if (Math.abs(gain - 1) < 1e-4) {
      for (let code = 0; code < 256; code += 1) lut[code] = code;
      return lut;
    }
    lut[0] = 0;
    lut[255] = gain >= 1 ? 255 : Math.min(255, encodeLinear(gain));
    if (gain <= 1) {
      for (let code = 1; code < 255; code += 1) {
        lut[code] = Math.min(254, encodeLinear(gain * SRGB8_TO_LINEAR[code]!));
      }
      return lut;
    }
    const x0 = HIGHLIGHT_KNEE_Y / gain;
    const spanX = 1 - x0;
    const spanY = HIGHLIGHT_CEILING_Y - HIGHLIGHT_KNEE_Y;
    const slopeRatio = (gain * spanX) / spanY;
    for (let code = 1; code < 255; code += 1) {
      const x = SRGB8_TO_LINEAR[code]!;
      let y: number;
      if (x <= x0) {
        y = gain * x;
      } else {
        const t = (x - x0) / spanX;
        y = HIGHLIGHT_KNEE_Y + spanY * ((slopeRatio * t) / (1 + (slopeRatio - 1) * t));
      }
      const mapped = Math.min(254, encodeLinear(y));
      lut[code] = Math.max(lut[code - 1]!, mapped);
    }
    return lut;
  }) as [Uint8Array, Uint8Array, Uint8Array];
}

export function applyToneChannelLutsInPlace(
  rgba: Uint8Array,
  luts: readonly [Uint8Array, Uint8Array, Uint8Array],
): void {
  const [lutR, lutG, lutB] = luts;
  for (let p = 0; p < rgba.length; p += 4) {
    rgba[p] = lutR[rgba[p]!]!;
    rgba[p + 1] = lutG[rgba[p + 1]!]!;
    rgba[p + 2] = lutB[rgba[p + 2]!]!;
  }
}
