import type { AskSetBackgroundFillIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { SET_FRAMING_COPY } from '@/lib/automation/agent/creativePartner/setFramingCopy';
import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import type { StudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';

/** Fit the product on its limiting axis; reduce the frame before enlarging source pixels. */
export function askSetFrameLayout(width: number, height: number, fill: AskSetBackgroundFillIntent, alpha: Uint8Array) {
  const targetFill = 1 - 2 * fill.margin;
  const side = Math.min(width, height);
  const targetSize = fill.frameShape === 'square' ? { width: side, height: side } : { width, height };
  const box = fill.frameToShorterSide ? wholeProductBounds(alpha, { width, height }) : null;
  if (box) {
    const scale = targetFill * Math.min(targetSize.width / box.width, targetSize.height / box.height);
    if (scale > 1) {
      targetSize.width = Math.max(1, Math.floor(targetSize.width / scale));
      targetSize.height = Math.max(1, Math.floor(targetSize.height / scale));
    }
  }
  return { targetSize, targetFill };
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

export { planLayout as planLocalMethodLayout } from '@/lib/marketplace/layout';
