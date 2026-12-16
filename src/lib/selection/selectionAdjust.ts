import { featherFastReach, type SelectionBounds } from '@/model/Selection';
import { dimensionText } from '@/lib/shell/copyFormat';

export type SelectionAdjustKind = 'border' | 'feather' | 'grow' | 'shrink';

function roundedRadius(radius: number): number {
  return Math.max(0, Math.round(Number.isFinite(radius) ? radius : 0));
}

/**
 * Mirrors `featherSelectionFast` in `src/model/Selection.ts`: below `FEATHER_FAST_MIN_SIGMA`
 * it delegates to exact `featherSelection` (`ceil(sigma * 6.5)` forced odd, `floor((length - 1) / 2)`),
 * and at or above `FEATHER_FAST_MIN_SIGMA` it uses the 3-box `featherFastReach(radius)`.
 */
function featherKernelRadius(radius: number): number {
  if (!Number.isFinite(radius) || radius <= 0) {
    return 0;
  }

  const fastReach = featherFastReach(radius);
  if (fastReach > 0) {
    return fastReach;
  }

  const sigma = radius / 3.5;
  let length = Math.ceil(sigma * 6.5);
  length += (length + 1) % 2;

  return Math.max(1, Math.floor((length - 1) / 2));
}

function boundPart(bounds: SelectionBounds): string {
  return dimensionText(bounds.w, bounds.h) + ' at x ' + bounds.x.toString() + ', y ' + bounds.y.toString();
}

function documentSide(side: number | null): number | null {
  return side && Number.isFinite(side) ? Math.max(1, Math.round(side)) : null;
}

/** Clips both edges to the document, so a box pushed past the top or left loses the part that left. */
function clampBounds(bounds: SelectionBounds, width: number | null, height: number | null): SelectionBounds {
  const documentWidth = documentSide(width);
  const documentHeight = documentSide(height);
  const x = documentWidth === null ? bounds.x : Math.min(Math.max(0, bounds.x), documentWidth - 1);
  const y = documentHeight === null ? bounds.y : Math.min(Math.max(0, bounds.y), documentHeight - 1);
  const right = documentWidth === null ? bounds.x + bounds.w : Math.min(bounds.x + bounds.w, documentWidth);
  const bottom = documentHeight === null ? bounds.y + bounds.h : Math.min(bounds.y + bounds.h, documentHeight);

  return {
    h: Math.max(1, bottom - y),
    w: Math.max(1, right - x),
    x,
    y,
  };
}

function expandedBounds(bounds: SelectionBounds, radius: number, documentWidth: number | null, documentHeight: number | null): SelectionBounds {
  return clampBounds({
    h: bounds.h + radius * 2,
    w: bounds.w + radius * 2,
    x: bounds.x - radius,
    y: bounds.y - radius,
  }, documentWidth, documentHeight);
}

/**
 * Shrink is edge-locked (`shrinkSelection(…, true)`): a side lying on the document edge stays there,
 * so only the sides inside the document move in by `radius`.
 */
function shrunkBounds(bounds: SelectionBounds, radius: number, width: number | null, height: number | null): SelectionBounds | null {
  const documentWidth = documentSide(width);
  const documentHeight = documentSide(height);
  const left = bounds.x <= 0 ? bounds.x : bounds.x + radius;
  const top = bounds.y <= 0 ? bounds.y : bounds.y + radius;
  const right = documentWidth !== null && bounds.x + bounds.w >= documentWidth ? bounds.x + bounds.w : bounds.x + bounds.w - radius;
  const bottom = documentHeight !== null && bounds.y + bounds.h >= documentHeight ? bounds.y + bounds.h : bounds.y + bounds.h - radius;

  if (right - left < 1 || bottom - top < 1) {
    return null;
  }

  return { h: bottom - top, w: right - left, x: left, y: top };
}

/**
 * Mirrors `borderSelection(source, radius, true)` in `src/model/Selection.ts`:
 * grow by `round(radius)`, subtract edge-locked shrink by `round(radius)`, then
 * feather the resulting rim by `featherKernelRadius(radius)`.
 */
function borderBounds(
  bounds: SelectionBounds,
  amount: number,
  featherReach: number,
  width: number | null,
  height: number | null,
): SelectionBounds | null {
  const active = clampBounds(bounds, width, height);
  const grown = expandedBounds(active, amount, width, height);
  const shrunk = shrunkBounds(active, amount, width, height);

  if (!shrunk) {
    return expandedBounds(grown, featherReach, width, height);
  }

  const grownRight = grown.x + grown.w;
  const grownBottom = grown.y + grown.h;
  const shrunkRight = shrunk.x + shrunk.w;
  const shrunkBottom = shrunk.y + shrunk.h;
  const hasLeft = grown.x < shrunk.x;
  const hasRight = grownRight > shrunkRight;
  const hasTop = grown.y < shrunk.y;
  const hasBottom = grownBottom > shrunkBottom;

  if (!hasLeft && !hasRight && !hasTop && !hasBottom) {
    return null;
  }

  const left = hasLeft || hasTop || hasBottom ? grown.x : shrunkRight;
  const right = hasRight || hasTop || hasBottom ? grownRight : shrunk.x;
  const top = hasTop || hasLeft || hasRight ? grown.y : shrunkBottom;
  const bottom = hasBottom || hasLeft || hasRight ? grownBottom : shrunk.y;

  return expandedBounds(
    { h: bottom - top, w: right - left, x: left, y: top },
    featherReach,
    width,
    height,
  );
}

/**
 * The adjustment's result only. The panel states the reviewed selection on its
 * own line and the operation and radius in their controls, so the guide used
 * to print the selection size three times in one 25-word line; it now says
 * only what is new.
 */
export function selectionAdjustSummary({
  documentHeight,
  documentWidth,
  kind,
  radius,
  selectionBounds,
}: {
  documentHeight: number | null;
  documentWidth: number | null;
  kind: SelectionAdjustKind;
  radius: number;
  selectionBounds: SelectionBounds | null;
}): string {
  if (!selectionBounds) {
    return 'No active selection';
  }

  const amount = roundedRadius(radius);

  if (amount === 0) {
    return kind === 'border' ? 'Empty selection' : 'Unchanged';
  }

  if (kind === 'shrink') {
    const target = shrunkBounds(selectionBounds, amount, documentWidth, documentHeight);

    return target ? boundPart(target) : 'May empty the selection';
  }

  if (kind === 'feather') {
    const outer = expandedBounds(selectionBounds, featherKernelRadius(radius), documentWidth, documentHeight);

    return 'Outer guide ' + boundPart(outer);
  }

  if (kind === 'border') {
    const target = borderBounds(selectionBounds, amount, featherKernelRadius(radius), documentWidth, documentHeight);

    return target ? 'Outer guide ' + boundPart(target) : 'May empty the selection';
  }

  return boundPart(expandedBounds(selectionBounds, amount, documentWidth, documentHeight));
}
