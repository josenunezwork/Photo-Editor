import type { Size } from '@/lib/marketplace/types';
import { generalImageFramePreviewSize, type GeneralImageFrameTransform } from './framing';
import type { SelectiveCropSpec } from './layerProgramTypes';
import { GENERAL_IMAGE_REMOVAL_GRID } from './operationRemoval';

export type SelectiveCropGeometry =
  | Readonly<{ status: 'fits' | 'pads'; transform: GeneralImageFrameTransform; previewSize: Size }>
  | Readonly<{ status: 'cannot-fit' | 'too-large' }>;

function greatestCommonDivisor(a: number, b: number): number {
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

function paddedBounds(start: number, end: number, length: number, margin: number) {
  const padding = (end - start) * margin;
  return {
    start: Math.floor((start - padding) * length / GENERAL_IMAGE_REMOVAL_GRID),
    end: Math.ceil((end + padding) * length / GENERAL_IMAGE_REMOVAL_GRID),
  };
}

function placeAxis(start: number, end: number, span: number, sourceLength: number): number {
  const centered = (start + end - span) / 2;
  const preferred = Number.isInteger(span) ? Math.round(centered) : centered;
  const otherEdge = sourceLength - span;
  const inImage = Math.min(Math.max(0, otherEdge), Math.max(Math.min(0, otherEdge), preferred));
  // Keep the requested margin even when shifting to minimize the amount of backdrop padding.
  return Math.max(end - span, Math.min(start, inImage));
}

/** Choose the smallest window enclosing the target and margin at the requested aspect. */
export function planSelectiveCrop(source: Size, spec: SelectiveCropSpec): SelectiveCropGeometry {
  const x = paddedBounds(spec.box.left, spec.box.right, source.width, spec.margin);
  const y = paddedBounds(spec.box.top, spec.box.bottom, source.height, spec.margin);
  const minWidth = x.end - x.start;
  const minHeight = y.end - y.start;
  const exactSize = spec.width > 0 && !spec.native;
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
  const left = placeAxis(x.start, x.end, width, source.width);
  const top = placeAxis(y.start, y.end, height, source.height);
  const epsilon = 1e-8;
  const pad = left < -epsilon || top < -epsilon
    || left + width > source.width + epsilon || top + height > source.height + epsilon;
  if (pad && spec.padding === 'refuse') return { status: 'cannot-fit' };
  const output = Object.freeze(exactSize ? { width: spec.width, height: spec.height } : { width, height });
  const previewSize = generalImageFramePreviewSize(output);
  if (!previewSize) return { status: 'too-large' };
  return {
    status: pad ? 'pads' : 'fits',
    transform: Object.freeze({
      source: Object.freeze({ width: source.width, height: source.height }),
      output,
      centerX: left + width / 2,
      centerY: top + height / 2,
      scale,
      rotation: 0,
    }),
    previewSize,
  };
}
