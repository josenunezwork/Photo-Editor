import type { LookPhotoAdaptation } from '@/engine/ops/presets';
import { analyseLookPhoto, subjectVignettePlacement } from '@/lib/automation/agent/creativePartner/lookPhotoAnalysis';
import { analysePhotoStatistics, safeTemperaturePermille, safeTintPermille } from '@/lib/automation/agent/creativePartner/photoStatistics';

/** Read together with the measure to know an older Look again, so it loads with it. */
export { FORMER_LOOKS } from '@/lib/effect/formerLooks';

export type LookPhotoSample = Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>;

/**
 * Measures the photograph a built-in look is about to land on: where its
 * subject sits, how dark it is, and how far colour can move before clipping.
 * The editor loads this module on first use through `lookPhotoAdaptationLoader`.
 */
export function lookPhotoAdaptation(sample: LookPhotoSample): LookPhotoAdaptation | null {
  const statistics = analyseLookPhoto(sample, analysePhotoStatistics(sample.data, undefined, sample));
  if (!statistics) return null;
  const placement = statistics.subjectBounds ? subjectVignettePlacement(statistics.subjectBounds) : null;
  return {
    vignette: placement ? { centerX: placement.centerXPermille / 1000, centerY: placement.centerYPermille / 1000,
      radiusX: placement.radiusXPermille / 1000, radiusY: placement.radiusYPermille / 1000 } : null,
    darkFraction: statistics.darkFraction ?? 0,
    medianLuminance: statistics.medianLuminance,
    safeVibrancePermille: statistics.safeVibrancePermille ?? 1000,
    safeTintPermille: (wanted) => safeTintPermille(statistics, wanted),
    safeTemperaturePermille: (wanted, tint) => safeTemperaturePermille(statistics, wanted, tint),
  };
}
