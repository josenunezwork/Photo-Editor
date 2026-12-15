import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { LOCAL_METHOD_PIXEL_OPTIONS } from '@/lib/automation/generalImage/methodLocalPixels';
import { estimateStudioSweepField, localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import { decontaminateSubjectForeground } from '@/lib/selection/subjectBackgroundFill';

export interface ProjectMethodNativePixels {
  readonly foreground: Uint8Array;
  readonly alpha: Float32Array;
}
/** The shared helper removes edge spill once; opaque foreground plus an editable mask avoids applying source alpha twice. */
export function prepareProjectMethodNativePixels(candidate: LocalMethodCandidate, refractiveTrimap = false): ProjectMethodNativePixels {
  const { source, mask, background } = candidate;
  const { foreground, alpha } = decontaminateSubjectForeground({ width: source.width, height: source.height, rgba: source.rgba, subjectAlpha: mask,
    background: background ?? undefined, sweep: estimateStudioSweepField(localMethodWorkingSource(source)), refractiveTrimap,
    ...LOCAL_METHOD_PIXEL_OPTIONS });
  return { foreground, alpha };
}
