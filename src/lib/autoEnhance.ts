import { defaultLevelsChannel, defaultLevelsMap } from '@/engine/ops/registry';
import type { LevelsChannelState, LevelsMap } from '@/model/AdjustmentNode';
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

function channelStretch(bins: Uint32Array, total: number, clip: number, neutralizeMid: boolean): LevelsChannelState {
  const n = bins.length;
  if (total <= 0) {
    return defaultLevelsChannel();
  }
  const clipLowBin = clipPoint(bins, total, clip, false);
  const clipHighBin = clipPoint(bins, total, clip, true);
  // A flat (or clip-collapsed) channel has no tonal span to stretch; returning identity leaves solid
  // photos unchanged instead of mapping non-black values (such as near-white 250) toward black.
  if (clipHighBin <= clipLowBin) {
    return defaultLevelsChannel();
  }
  const clipLow = clipLowBin / (n - 1);
  const clipHigh = clipHighBin / (n - 1);
  // Keep highInput inside [0, 1]: pulling lowInput down when the 0.01 minimum span would overshoot 1
  // prevents narrow near-white histograms from producing highInput > 1.
  const rawHigh = Math.max(clipLow + 0.01, clipHigh);
  const highInput = Math.min(1, rawHigh);
  const lowInput = rawHigh > 1 ? Math.max(0, highInput - 0.01) : clipLow;
  let gamma = 1;

  if (neutralizeMid && total > 0) {
    const mean = meanNorm(bins, total);
    const norm = Math.min(0.95, Math.max(0.05, (mean - lowInput) / Math.max(1e-4, highInput - lowInput)));
    // Levels outputs norm^(1/gamma); GIMP's gray-point pick solves that for 0.5: gamma = log(norm) / log(0.5).
    gamma = Math.min(4, Math.max(0.25, Math.log(norm) / Math.log(0.5)));
  }

  return { lowInput, highInput, gamma, lowOutput: 0, highOutput: 1, clampInput: true, clampOutput: true };
}

export function autoLevelsMap(histogram: HistogramData, clip = 0.004): LevelsMap {
  const map = defaultLevelsMap();
  map.red = channelStretch(histogram.red, histogram.sampleCount, clip, false);
  map.green = channelStretch(histogram.green, histogram.sampleCount, clip, false);
  map.blue = channelStretch(histogram.blue, histogram.sampleCount, clip, false);
  return map;
}

export function autoColorMap(histogram: HistogramData, clip = 0.004): LevelsMap {
  const map = defaultLevelsMap();
  map.red = channelStretch(histogram.red, histogram.sampleCount, clip, true);
  map.green = channelStretch(histogram.green, histogram.sampleCount, clip, true);
  map.blue = channelStretch(histogram.blue, histogram.sampleCount, clip, true);
  return map;
}

export function autoContrastMap(histogram: HistogramData, clip = 0.004): LevelsMap {
  const map = defaultLevelsMap();
  map.value = channelStretch(histogram.luminance, histogram.sampleCount, clip, false);
  return map;
}

export function autoWhiteBalanceGains(histogram: HistogramData): { rr: number; gg: number; bb: number } {
  const total = histogram.sampleCount;
  const mr = meanNorm(histogram.red, total);
  const mg = meanNorm(histogram.green, total);
  const mb = meanNorm(histogram.blue, total);
  const gray = (mr + mg + mb) / 3;
  const clampGain = (gain: number) => Math.min(2.5, Math.max(0.4, gain));

  return {
    rr: clampGain(mr > 1e-4 ? gray / mr : 1),
    gg: clampGain(mg > 1e-4 ? gray / mg : 1),
    bb: clampGain(mb > 1e-4 ? gray / mb : 1),
  };
}
