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

interface ClippedEdges {
  readonly left: boolean;
  readonly right: boolean;
  readonly top: boolean;
  readonly bottom: boolean;
}

export function localMethodClippedEdges(mask: Uint8Array, source: Size): ClippedEdges {
  const contact = measureSourceEdgeContacts(mask, source);
  return {
    left: contact.left > METHOD_CLIPPED_CONTACT, right: contact.right > METHOD_CLIPPED_CONTACT,
    top: contact.top > METHOD_CLIPPED_CONTACT, bottom: contact.bottom > METHOD_CLIPPED_CONTACT,
  };
}

export function planLocalMethodLayout(box: Rect, source: Size, canvas: Size, margin: number, clipped?: ClippedEdges): LayoutTransform | null {
  const fill = 1 - 2 * margin;
  if (!clipped) {
    return planLayout(box, source, { fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: fill }, exportCanvas: canvas });
  }
  const { left, right, top, bottom } = clipped;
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

function axisPositionError(start: number, end: number, flushStart: boolean, flushEnd: boolean): number {
  if (!flushStart && !flushEnd) return Math.abs(start - end) / 2;
  return Math.max(flushStart ? Math.abs(start) : 0, flushEnd ? Math.abs(end) : 0);
}

/** Check the rendered gutters against the method's margins and flush edges without trusting its transform. */
export function measureLocalMethodPlacement(bounds: Rect, canvas: Size, margin: number, clipped?: ClippedEdges) {
  const width = bounds.width / canvas.width, height = bounds.height / canvas.height;
  if (!clipped) return {
    positionError: Math.max(Math.abs((bounds.x + bounds.width / 2) / canvas.width - 0.5), Math.abs((bounds.y + bounds.height / 2) / canvas.height - 0.5)),
    fillError: Math.abs(Math.max(width, height) - (1 - 2 * margin)),
  };
  const left = bounds.x / canvas.width, right = (canvas.width - bounds.x - bounds.width) / canvas.width;
  const top = bounds.y / canvas.height, bottom = (canvas.height - bounds.y - bounds.height) / canvas.height;
  const maxWidth = 1 - (2 - Number(clipped.left) - Number(clipped.right)) * margin;
  const maxHeight = 1 - (2 - Number(clipped.top) - Number(clipped.bottom)) * margin;
  return {
    positionError: Math.max(axisPositionError(left, right, clipped.left, clipped.right), axisPositionError(top, bottom, clipped.top, clipped.bottom)),
    // Aspect ratio leaves slack on the non-limiting axis. Neither axis may go past its allotted space.
    fillError: Math.abs(Math.max(width - maxWidth, height - maxHeight)),
  };
}
