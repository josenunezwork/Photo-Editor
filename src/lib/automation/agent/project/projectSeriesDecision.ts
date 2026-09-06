import type { CreativeSeriesExceptionCodeV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import type { ProjectSeriesMeasurementsV1, ProjectSeriesNeutralMeasurementsV1 } from './projectSeriesMeasurements';

export type ProjectSeriesExposureDecisionV1 = Readonly<{ status: 'measured'; exposureMilliEv: number }> | Readonly<{ status: 'exception'; reason: CreativeSeriesExceptionCodeV1 }>;
/** Raw out-of-envelope requests are exceptions, including values that rounding would bring back inside. */
export function decideProjectSeriesExposureV1(anchor: ProjectSeriesMeasurementsV1 | null, target: ProjectSeriesMeasurementsV1 | null): ProjectSeriesExposureDecisionV1 {
  if (!anchor || !target || !Number.isFinite(anchor.medianLuminance) || !Number.isFinite(target.medianLuminance)
    || anchor.medianLuminance <= 0 || target.medianLuminance <= 0) return { status: 'exception', reason: 'insufficient-samples' };
  const ev = Math.log2(anchor.medianLuminance / target.medianLuminance);
  if (Math.abs(ev) > 0.75) return { status: 'exception', reason: 'exposure-out-of-range' };
  return { status: 'measured', exposureMilliEv: Math.abs(ev) < 0.05 ? 0 : Math.round(ev * 20) * 50 };
}

/** Prefer the smallest absolute offset; the negative offset breaks equal-magnitude ties. */
export const PROJECT_SERIES_TEMPERATURE_SEARCH_V1: readonly number[] = Object.freeze([0, ...Array.from({ length: 10 }, (_, i) => [-(i + 1) * 10, (i + 1) * 10]).flat()]);
export function projectSeriesNeutralCandidateQualifiesV1(reference: ProjectSeriesNeutralMeasurementsV1 | null, candidate: ProjectSeriesNeutralMeasurementsV1 | null): boolean {
  return reference !== null && candidate !== null && reference.valid >= 256 && candidate.valid >= 256
    && Number.isFinite(candidate.meanChroma) && candidate.meanChroma >= 0 && candidate.meanChroma <= 3
    && Number.isFinite(reference.meanLightness) && Number.isFinite(candidate.meanLightness)
    && Math.abs(reference.meanLightness - candidate.meanLightness) <= 2;
}
