import type { AskSetBackgroundFillIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { SET_FRAMING_COPY } from '@/lib/automation/agent/creativePartner/setFramingCopy';
import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import type { StudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';

export function askSetFrameSize(width: number, height: number, fill: AskSetBackgroundFillIntent) {
  const side = Math.min(width, height);
  return fill.frameShape === 'square' ? { width: side, height: side } : { width, height };
}

export function askSetBackgroundRgb(
  fill: AskSetBackgroundFillIntent,
  width: number,
  height: number,
  rgba: Uint8Array,
  sweep: StudioSweepField | null,
): readonly [number, number, number] {
  if (!fill.preserveBackground) return fill.rgb;
  const border = cutoutBorderStatistics({ width, height, data: rgba });
  if (border) return [Math.round(border.mean[0]!), Math.round(border.mean[1]!), Math.round(border.mean[2]!)];
  if (sweep) return sweep.borderRgb;
  throw new Error(SET_FRAMING_COPY.plainBackgroundRequired);
}

/** A partial source product must stay in place rather than acquire an invented missing edge. */
export function askSetCanFrame(fill: AskSetBackgroundFillIntent, hasFace: boolean, borderContact: number): boolean {
  const safe = !hasFace && borderContact <= 0.025;
  if ((fill.preserveBackground || fill.frameToShorterSide || fill.frameShape) && !safe) throw new Error(SET_FRAMING_COPY.incompleteSubject);
  return fill.frameSubject && safe;
}

/** Normalized catalogue sizing uses the shorter frame side, even across mixed photo orientations. */
export function askSetTargetFill(fill: AskSetBackgroundFillIntent, width: number, height: number, alpha: Uint8Array): number {
  const ratio = 1 - 2 * fill.margin;
  if (!fill.frameToShorterSide) return ratio;
  const box = wholeProductBounds(alpha, { width, height });
  if (!box) return ratio;
  const target = askSetFrameSize(width, height, fill);
  return ratio * Math.min(target.width, target.height) / Math.max(box.width, box.height)
    / Math.min(target.width / box.width, target.height / box.height);
}
