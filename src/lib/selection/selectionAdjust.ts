import type { SelectionBounds } from '@/model/Selection';
import { dimensionText } from '@/lib/shell/copyFormat';

export type SelectionAdjustKind = 'border' | 'feather' | 'grow' | 'shrink';

function roundedRadius(radius: number): number {
  return Math.max(0, Math.round(Number.isFinite(radius) ? radius : 0));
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

  const outer = expandedBounds(selectionBounds, amount, documentWidth, documentHeight);

  return kind === 'grow' ? boundPart(outer) : 'Outer guide ' + boundPart(outer);
}
