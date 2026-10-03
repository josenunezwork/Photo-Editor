import type { SelectionBounds } from '@/model/Selection';
import { arrowText, dimensionText } from '@/lib/shell/copyFormat';

export type SelectionAdjustKind = 'border' | 'feather' | 'grow' | 'shrink';

const KIND_LABELS: Record<SelectionAdjustKind, string> = {
  border: 'Border',
  feather: 'Feather',
  grow: 'Grow',
  shrink: 'Shrink',
};

function roundedRadius(radius: number): number {
  return Math.max(0, Math.round(Number.isFinite(radius) ? radius : 0));
}

function boundPart(bounds: SelectionBounds): string {
  return dimensionText(bounds.w, bounds.h) + ' at x ' + bounds.x.toString() + ', y ' + bounds.y.toString();
}

function clampBounds(bounds: SelectionBounds, width: number | null, height: number | null): SelectionBounds {
  const documentWidth = width && Number.isFinite(width) ? Math.max(1, Math.round(width)) : null;
  const documentHeight = height && Number.isFinite(height) ? Math.max(1, Math.round(height)) : null;
  const x = documentWidth === null ? bounds.x : Math.min(Math.max(0, bounds.x), documentWidth - 1);
  const y = documentHeight === null ? bounds.y : Math.min(Math.max(0, bounds.y), documentHeight - 1);
  const maxW = documentWidth === null ? bounds.w : Math.max(1, documentWidth - x);
  const maxH = documentHeight === null ? bounds.h : Math.max(1, documentHeight - y);

  return {
    h: Math.max(1, Math.min(bounds.h, maxH)),
    w: Math.max(1, Math.min(bounds.w, maxW)),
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

function shrunkBounds(bounds: SelectionBounds, radius: number): SelectionBounds | null {
  const width = bounds.w - radius * 2;
  const height = bounds.h - radius * 2;

  if (width < 1 || height < 1) {
    return null;
  }

  return {
    h: height,
    w: width,
    x: bounds.x + radius,
    y: bounds.y + radius,
  };
}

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
  const action = KIND_LABELS[kind] + ' ' + amount.toString() + ' px';
  const current = boundPart(selectionBounds);

  if (amount === 0) {
    return arrowText(current, kind === 'border' ? 'empty selection' : 'unchanged') + ' · ' + action;
  }

  if (kind === 'shrink') {
    const target = shrunkBounds(selectionBounds, amount);

    return arrowText(current, target ? boundPart(target) : 'may empty selection') + ' · ' + action;
  }

  const outer = expandedBounds(selectionBounds, amount, documentWidth, documentHeight);
  const targetLabel = kind === 'grow' ? boundPart(outer) : 'outer guide ' + boundPart(outer);

  return arrowText(current, targetLabel) + ' · ' + action;
}
