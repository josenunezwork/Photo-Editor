import { defaultLevelsChannel, defaultLevelsMap } from '@/engine/ops/registry';
import type { AdjustmentNode, LevelsChannelState, LevelsMap } from '@/model/AdjustmentNode';
import type { HistogramData } from '@/model/Histogram';

/**
 * Auto-enhance math: derive Levels / Channel-Mixer parameters from a layer histogram (perceptual/sRGB space,
 * the space the histogram is sampled in). These feed configured non-destructive nodes — the user can still tweak.
 */

function clipPoint(bins: Uint32Array, total: number, clip: number, fromHigh: boolean): number {
  const n = bins.length;
  const threshold = total * clip;
  let acc = 0;

  if (fromHigh) {
    for (let i = n - 1; i >= 0; i -= 1) {
      acc += bins[i] ?? 0;
      if (acc > threshold) {
        return i;
      }
    }
    return n - 1;
  }

  for (let i = 0; i < n; i += 1) {
    acc += bins[i] ?? 0;
    if (acc > threshold) {
      return i;
    }
  }
  return 0;
}

function meanNorm(bins: Uint32Array, total: number): number {
  if (total <= 0) {
    return 0.5;
  }

  const n = bins.length;
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    sum += (bins[i] ?? 0) * (i / (n - 1));
  }
  return sum / total;
}

/** White is never taken lower than this: beyond it an underexposed photo turns into noise. */
const LOWEST_WHITE = 0.12;

/** How far up black may be taken. A photo that reaches white is no flat photo: with nothing black in it, a brass key on white must not turn black. In a dark photo the darkest tones lie close to its white, which is no haze either. */
function highestBlack(high: number): number {
  return Math.min(0.35, 0.12 + 0.6 * (1 - high), high * (0.2 + 0.3 * high));
}

/** A flat (or clip-collapsed) range has no tonal span to stretch: null leaves a solid photo as it is. */
function toneRange(bins: Uint32Array, total: number, clip: number): { low: number; high: number } | null {
  if (total <= 0) return null;
  const low = clipPoint(bins, total, clip, false), high = clipPoint(bins, total, clip, true);
  return high <= low ? null : { low: low / (bins.length - 1), high: high / (bins.length - 1) };
}

function stretched(low: number, high: number, gamma = 1): LevelsChannelState {
  const highInput = Math.min(1, Math.max(LOWEST_WHITE, high));
  return { lowInput: Math.min(Math.max(0, low), highestBlack(highInput), highInput - 0.01), highInput, gamma, lowOutput: 0, highOutput: 1, clampInput: true, clampOutput: true };
}

/** What each channel is multiplied by so that a gray thing comes out gray and as light as before. */
function neutralGains(histogram: HistogramData): [number, number, number] {
  const [red, green, blue] = histogram.neutral ?? [1, 1, 1];
  const light = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  const gain = (value: number) => Math.min(2.5, Math.max(0.4, light / value));
  return [gain(red), gain(green), gain(blue)];
}

/** The lightest channel sets white for all three, so it may clip a little more: some red glints must not keep a photo dark. */
const COLORED_CLIP = 2;

/** One black and one white point for all three channels, moved per channel only by the color of the light: grays stay gray. */
function balancedStretch(histogram: HistogramData, clip: number, gamma: (low: number, high: number) => number): LevelsMap {
  const map = defaultLevelsMap();
  const gains = neutralGains(histogram);
  const ranges = [histogram.red, histogram.green, histogram.blue].map((bins, index) => {
    const range = toneRange(bins, histogram.sampleCount, clip);
    if (range) range.high = Math.max(range.low, clipPoint(bins, histogram.sampleCount, clip * COLORED_CLIP, true) / (bins.length - 1));
    return range && { low: range.low * gains[index]!, high: range.high * gains[index]! };
  });
  const spans = ranges.filter((range) => range !== null);
  if (!spans.length) return map;
  // A channel cannot be read past 1, so white is no higher than the first channel to end: beyond it a white would take a tint.
  const high = Math.min(Math.max(LOWEST_WHITE, ...spans.map((range) => range.high)), ...gains);
  const low = Math.min(highestBlack(high), high - 0.01, ...spans.map((range) => range.low));
  const midtone = gamma(low, high);
  for (const [index, channel] of (['red', 'green', 'blue'] as const).entries()) {
    map[channel] = { ...defaultLevelsChannel(), lowInput: Math.max(0, low / gains[index]!), highInput: Math.min(1, high / gains[index]!), gamma: midtone };
  }
  return map;
}

export function autoLevelsMap(histogram: HistogramData, clip = 0.004): LevelsMap {
  return balancedStretch(histogram, clip, () => 1);
}

/** Fault-driven Auto Color levels attached by `photoLightNeutral` when whole-photo witnesses were measured; undefined otherwise. */
function measuredAutoColor(histogram: HistogramData): LevelsMap | null | undefined {
  const neutral = histogram.neutral as (readonly [number, number, number] & { readonly autoColor?: LevelsMap | null }) | undefined;
  return neutral && 'autoColor' in neutral ? neutral.autoColor : undefined;
}

/** Auto Color: fault-driven light and color repair when whole-photo evidence is available; fallback stretch otherwise. */
export function autoColorMap(histogram: HistogramData, clip = 0.004): LevelsMap {
  const measured = measuredAutoColor(histogram);
  if (measured !== undefined) return measured ?? defaultLevelsMap();
  return balancedStretch(histogram, clip, (low, high) => {
    const mean = Math.min(0.95, Math.max(0.05, (meanNorm(histogram.luminance, histogram.sampleCount) - low) / (high - low)));
    // Levels gives mean^(1/gamma).
    return mean >= DARK_MEAN ? 1 : Math.min(1.8, Math.log(mean) / Math.log(DARK_MEAN));
  });
}

/** Mean tone below which a photo reads as underexposed. */
const DARK_MEAN = 0.4;

/** One channel stretched over its own range, for the Auto button on a single channel. */
export function autoChannelLevels(histogram: HistogramData, channel: 'red' | 'green' | 'blue', clip = 0.004): LevelsChannelState {
  const range = toneRange(histogram[channel], histogram.sampleCount, clip);
  return range ? stretched(range.low, range.high) : defaultLevelsChannel();
}

export function autoContrastMap(histogram: HistogramData, clip = 0.004): LevelsMap {
  const map = defaultLevelsMap();
  const range = toneRange(histogram.luminance, histogram.sampleCount, clip);
  if (range) map.value = stretched(range.low, range.high);
  return map;
}

export function autoWhiteBalanceGains(histogram: HistogramData): { rr: number; gg: number; bb: number } {
  const [rr, gg, bb] = neutralGains(histogram);
  return { rr, gg, bb };
}

export type AutoEnhanceCommandLabel = 'Auto Levels' | 'Auto Color' | 'Auto Contrast' | 'Auto White Balance';

/** What an Auto command sets for a photo with these tones. Null when it finds nothing to correct: an adjustment that changes nothing would pass for an answer. */
export function autoCommandParams(command: AutoEnhanceCommandLabel, histogram: HistogramData): AdjustmentNode['params'] | null {
  if (command === 'Auto White Balance') {
    const gains = autoWhiteBalanceGains(histogram);
    return histogram.neutral && Object.values(gains).every((gain) => Math.abs(gain - 1) < 0.01) ? null : gains;
  }
  if (command === 'Auto Color') {
    const measured = measuredAutoColor(histogram);
    if (measured !== undefined) return measured ? { levels: measured } : null;
  }
  return { levels: (command === 'Auto Levels' ? autoLevelsMap : command === 'Auto Color' ? autoColorMap : autoContrastMap)(histogram) };
}
