import type { LookPhotoAdaptation } from '@/engine/ops/presets';
import { analyseLookPhoto, subjectVignettePlacement } from '@/lib/automation/agent/creativePartner/lookPhotoAnalysis';
import { analysePhotoStatistics, safeTemperaturePermille, safeTintPermille, type PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';

export type LookPhotoSample = Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>;

function tailByte(histogram: Uint32Array, allowedClip: number): number {
  let total = 0;
  for (let i = 254; i >= 0; i -= 1) {
    total += histogram[i]!;
    if (total > allowedClip) return i;
  }
  return 0;
}

/**
 * Creative Looks ignore neutral specular glints and pure-white studio backdrops, and only relax near-clipped
 * sky/glare highlights down to a 237 ceiling so bright non-specular skin and product highlights never clip to 255.
 */
const LOOK_HIGHLIGHT_FLOOR = 237;

function lookHighlightStatistics(sample: LookPhotoSample, statistics: PhotoStatistics): PhotoStatistics {
  const { data } = sample;
  const pixels = data.length / 4;
  const maxHist = new Uint32Array(256);
  const redHist = new Uint32Array(256);
  const blueHist = new Uint32Array(256);
  let nonSpecularCount = 0;
  for (let i = 0; i < pixels; i += 1) {
    const offset = i * 4;
    if (data[offset + 3] === 0) continue;
    const r = data[offset]!;
    const g = data[offset + 1]!;
    const b = data[offset + 2]!;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (min >= 242 && max - min <= 14) continue;
    nonSpecularCount += 1;
    if (max < 255) maxHist[max]! += 1;
    if (r < 255) redHist[r]! += 1;
    if (b < 255) blueHist[b]! += 1;
  }
  if (nonSpecularCount < Math.max(8, Math.floor(statistics.sampleCount * 0.05))) return statistics;
  const strictSingle = Math.floor(nonSpecularCount * 0.011);
  const strictDual = Math.floor(nonSpecularCount * 0.0055);
  const relaxedSingle = Math.floor(nonSpecularCount * 0.05);
  const relaxedDual = Math.floor(nonSpecularCount * 0.025);
  const ceiling = (orig: number | undefined, hist: Uint32Array, strict: number, relaxed: number) =>
    Math.min(orig ?? 255, tailByte(hist, strict), Math.max(LOOK_HIGHLIGHT_FLOOR, tailByte(hist, relaxed)));
  return {
    ...statistics,
    safeHighlightByte: ceiling(statistics.safeHighlightByte, maxHist, strictDual, relaxedDual),
    safeRedHighlightByte: ceiling(statistics.safeRedHighlightByte, redHist, strictSingle, relaxedSingle),
    safeBlueHighlightByte: ceiling(statistics.safeBlueHighlightByte, blueHist, strictSingle, relaxedSingle),
  };
}

/**
 * Measures the photograph a built-in look is about to land on: where its
 * subject sits, how dark it is, and how far colour can move before clipping.
 * The editor loads this module on first use through `lookPhotoAdaptationLoader`.
 */
export function lookPhotoAdaptation(sample: LookPhotoSample): LookPhotoAdaptation | null {
  const statistics = analyseLookPhoto(sample, analysePhotoStatistics(sample.data, undefined, sample));
  if (!statistics) return null;
  const highlights = lookHighlightStatistics(sample, statistics);
  const placement = statistics.subjectBounds ? subjectVignettePlacement(statistics.subjectBounds) : null;
  return {
    vignette: placement ? { centerX: placement.centerXPermille / 1000, centerY: placement.centerYPermille / 1000,
      radiusX: placement.radiusXPermille / 1000, radiusY: placement.radiusYPermille / 1000 } : null,
    darkFraction: statistics.darkFraction ?? 0,
    medianLuminance: statistics.medianLuminance,
    safeVibrancePermille: statistics.safeVibrancePermille ?? 1000,
    safeTintPermille: (wanted) => safeTintPermille(highlights, wanted),
    safeTemperaturePermille: (wanted, tint) => safeTemperaturePermille(highlights, wanted, tint),
  };
}
