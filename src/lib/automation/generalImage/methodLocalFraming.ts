import type { AskSetBackgroundFillIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { SET_FRAMING_COPY } from '@/lib/automation/agent/creativePartner/setFramingCopy';
import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import type { StudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { planLayout, type LayoutTransform } from '@/lib/marketplace/layout';
import { measureSourceEdgeContacts } from '@/lib/marketplace/qualification';
import type { Rect, Size } from '@/lib/marketplace/types';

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

export const METHOD_CLIPPED_CONTACT = 0.025;

export function planLocalMethodLayout(box: Rect, source: Size, canvas: Size, margin: number, clippedMask?: Uint8Array): LayoutTransform | null {
  const fill = 1 - 2 * margin;
  if (!clippedMask) {
    return planLayout(box, source, { fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: fill }, exportCanvas: canvas });
  }
  const contact = measureSourceEdgeContacts(clippedMask, source);
  const left = contact.left > METHOD_CLIPPED_CONTACT, right = contact.right > METHOD_CLIPPED_CONTACT;
  const top = contact.top > METHOD_CLIPPED_CONTACT, bottom = contact.bottom > METHOD_CLIPPED_CONTACT;
  const xEdges = Number(left) + Number(right), yEdges = Number(top) + Number(bottom);
  if ((!xEdges && !yEdges) || xEdges + yEdges > 2) return null;
  const scale = Math.min(canvas.width * (fill + xEdges * margin) / box.width, canvas.height * (fill + yEdges * margin) / box.height);
  const width = box.width * scale, height = box.height * scale;
  // Opposite cuts can both stay flush only when the same scale fits the other axis without further cropping.
  if ((xEdges === 2 && Math.abs(width - canvas.width) > 1e-6) || (yEdges === 2 && Math.abs(height - canvas.height) > 1e-6)) return null;
  const x = left ? 0 : right ? canvas.width - width : (canvas.width - width) / 2;
  const y = top ? 0 : bottom ? canvas.height - height : (canvas.height - height) / 2;
  return { scale, translateX: x - box.x * scale, translateY: y - box.y * scale, canvas, mode: 'centre',
    placedBox: { left: x, top: y, right: right ? canvas.width : x + width, bottom: bottom ? canvas.height : y + height } };
}
