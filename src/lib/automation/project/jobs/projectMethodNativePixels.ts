import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { localMethodPixelOptions } from '@/lib/automation/generalImage/methodLocalPixels';
import { estimateStudioSweepField, localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import { decontaminateSubjectForeground } from '@/lib/selection/subjectBackgroundFill';

export interface ProjectMethodNativePixels {
  readonly foreground: Uint8Array;
  readonly alpha: Float32Array;
}
/** The shared helper removes edge spill once; opaque foreground plus an editable mask avoids applying source alpha twice. */
export function prepareProjectMethodNativePixels(candidate: LocalMethodCandidate, refractiveTrimap = false, outlineFound = false): ProjectMethodNativePixels {
  const { source, mask, background } = candidate;
  const { foreground, alpha } = decontaminateSubjectForeground({ width: source.width, height: source.height, rgba: source.rgba, subjectAlpha: mask,
    background: background ?? undefined, sweep: estimateStudioSweepField(localMethodWorkingSource(source)), refractiveTrimap,
    ...localMethodPixelOptions(source.rgba, mask, outlineFound) });
  // A transparent photo's own colours come back with its alpha still on them; the mask already carries it.
  for (let p = 3; p < foreground.length; p += 4) foreground[p] = 255;
  return { foreground, alpha };
}
