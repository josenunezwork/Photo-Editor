import type { Size } from '@/lib/marketplace/types';
import { generalImageFramePreviewSize, type GeneralImageFrameTransform } from './framing';
import type { NormRect, PartAtlasPartMeta, SelectiveCropSpec } from './layerProgramTypes';
import { GENERAL_IMAGE_REMOVAL_GRID } from './operationRemoval';

export type SelectiveCropGeometry =
  | Readonly<{ status: 'fits' | 'pads'; transform: GeneralImageFrameTransform; previewSize: Size }>
  | Readonly<{ status: 'cannot-fit' | 'too-large' }>;

type Interval = Readonly<{ start: number; end: number }>;
type Window = Readonly<{ x: Interval; y: Interval }>;
const EPSILON = 1e-8;

export function groundedCropMarks(parts: readonly PartAtlasPartMeta[], working: Size): readonly NormRect[] {
  const grid = GENERAL_IMAGE_REMOVAL_GRID;
  // Leave room for a bilinear tap on the working grid when a crop excludes a mark at its edge.
  const dx = Math.ceil(grid / working.width), dy = Math.ceil(grid / working.height);
  return parts.filter(part => part.reliable && ['mark', 'text', 'label', 'logo'].includes(part.kind)).map(({ box }) => ({
    left: Math.max(0, box.left - dx), top: Math.max(0, box.top - dy),
    right: Math.min(grid, box.right + dx), bottom: Math.min(grid, box.bottom + dy),
  }));
}

function greatestCommonDivisor(a: number, b: number): number {
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

function paddedBounds(start: number, end: number, length: number, margin: number): Interval {
  const padding = (end - start) * margin;
  return {
    start: Math.floor((start - padding) * length / GENERAL_IMAGE_REMOVAL_GRID),
    end: Math.ceil((end + padding) * length / GENERAL_IMAGE_REMOVAL_GRID),
  };
}

function boxWindow(box: NormRect, source: Size, margin = 0): Window {
  return {
    x: paddedBounds(box.left, box.right, source.width, margin),
    y: paddedBounds(box.top, box.bottom, source.height, margin),
  };
}

function placeAxis({ start, end }: Interval, span: number, sourceLength: number): number {
  const centered = (start + end - span) / 2;
  const preferred = Number.isInteger(span) ? Math.round(centered) : centered;
  const otherEdge = sourceLength - span;
  const inImage = Math.min(Math.max(0, otherEdge), Math.max(Math.min(0, otherEdge), preferred));
  // Keep the requested margin even when shifting to minimize the amount of backdrop padding.
  return Math.max(end - span, Math.min(start, inImage));
}

function cropWindow(left: number, top: number, width: number, height: number): Window {
  return { x: { start: left, end: left + width }, y: { start: top, end: top + height } };
}

function overlaps(a: Interval, b: Interval): boolean {
  return a.start < b.end - EPSILON && a.end > b.start + EPSILON;
}

function contains(a: Interval, b: Interval): boolean {
  return a.start <= b.start + EPSILON && a.end >= b.end - EPSILON;
}

function cutsMark(crop: Window, mark: Window): boolean {
  return overlaps(crop.x, mark.x) && overlaps(crop.y, mark.y)
    && !(contains(crop.x, mark.x) && contains(crop.y, mark.y));
}

function extend(a: Interval, b: Interval): Interval {
  return { start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) };
}

function outside(axis: Interval, length: number): number {
  return Math.max(0, -axis.start) + Math.max(0, axis.end - length);
}

function positions(required: Interval, span: number, length: number, preferred: number,
  marks: readonly Interval[], allowPadding: boolean, integer: boolean): readonly number[] {
  const min = Math.max(required.end - span, allowPadding ? -Infinity : 0);
  const max = Math.min(required.start, allowPadding ? Infinity : length - span);
  if (min > max + EPSILON) return [];
  // Mark edges partition the feasible positions into regions with the same inclusion status.
  const boundaries = marks.flatMap(mark => [mark.start, mark.end, mark.start - span, mark.end - span]);
  return [...new Set([preferred, min, max, 0, length - span, ...boundaries].flatMap(value => {
    const bounded = Math.max(min, Math.min(max, value));
    return integer ? [Math.floor(bounded), Math.ceil(bounded)] : [bounded];
  }).filter(value => value >= min - EPSILON && value <= max + EPSILON))];
}

function shiftAroundMarks(preferred: Window, required: Window, source: Size, marks: readonly Window[],
  width: number, height: number, allowPadding: boolean, integer: boolean): Window | null {
  const xs = positions(required.x, width, source.width, preferred.x.start, marks.map(mark => mark.x), allowPadding, integer);
  const ys = positions(required.y, height, source.height, preferred.y.start, marks.map(mark => mark.y), allowPadding, integer);
  let best: Window | null = null;
  let bestScore = Infinity;
  for (const x of xs) {
    for (const y of ys) {
      const crop = cropWindow(x, y, width, height);
      const score = Math.abs(x - preferred.x.start) + Math.abs(y - preferred.y.start)
        + outside(crop.x, source.width) + outside(crop.y, source.height);
      if (score >= bestScore || marks.some(mark => cutsMark(crop, mark))) continue;
      bestScore = score;
      best = crop;
    }
  }
  return best;
}

/** Choose a window enclosing the target and margin at the requested aspect without splitting a grounded mark. */
export function planSelectiveCrop(source: Size, spec: SelectiveCropSpec, markBoxes: readonly NormRect[] = []): SelectiveCropGeometry {
  let required = boxWindow(spec.box, source, spec.margin);
  const exactSize = spec.width > 0 && !spec.native;
  const allowPadding = spec.padding !== 'refuse';
  const marks = markBoxes.map(box => boxWindow(box, source));
  while (true) {
    const minWidth = required.x.end - required.x.start;
    const minHeight = required.y.end - required.y.start;
    let width = minWidth;
    let height = minHeight;
    let scale = 1;
    if (exactSize) {
      scale = Math.min(spec.width / minWidth, spec.height / minHeight);
      width = Math.max(minWidth, spec.width / scale);
      height = Math.max(minHeight, spec.height / scale);
    } else if (spec.width > 0) {
      // A reduced integer ratio lets an aspect-only crop retain the source pixel grid.
      const divisor = greatestCommonDivisor(spec.width, spec.height);
      const unitWidth = spec.width / divisor;
      const unitHeight = spec.height / divisor;
      const units = Math.ceil(Math.max(minWidth / unitWidth, minHeight / unitHeight));
      width = unitWidth * units;
      height = unitHeight * units;
    }
    const preferred = cropWindow(placeAxis(required.x, width, source.width), placeAxis(required.y, height, source.height), width, height);
    const clipped = marks.filter(mark => cutsMark(preferred, mark));
    const crop = clipped.length
      ? shiftAroundMarks(preferred, required, source, marks, width, height, allowPadding, !exactSize)
      : preferred;
    if (!crop) {
      // Every absorbed mark is inside the required window in subsequent passes, which bounds the search.
      for (const mark of clipped) required = { x: extend(required.x, mark.x), y: extend(required.y, mark.y) };
      continue;
    }
    const pad = outside(crop.x, source.width) > EPSILON || outside(crop.y, source.height) > EPSILON;
    if (pad && !allowPadding) return { status: 'cannot-fit' };
    const output = Object.freeze(exactSize ? { width: spec.width, height: spec.height } : { width, height });
    const previewSize = generalImageFramePreviewSize(output);
    if (!previewSize) return { status: 'too-large' };
    return {
      status: pad ? 'pads' : 'fits',
      transform: Object.freeze({
        source: Object.freeze({ width: source.width, height: source.height }),
        output,
        centerX: crop.x.start + width / 2,
        centerY: crop.y.start + height / 2,
        scale,
        rotation: 0,
      }),
      previewSize,
    };
  }
}
