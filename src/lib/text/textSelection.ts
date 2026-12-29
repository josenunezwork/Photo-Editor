import type { TextContent } from '@/model/Layer';
import { createSelectionFromMask, type Selection, type SelectionBounds } from '@/model/Selection';
import { renderTextToPixels } from './text';

export type TextCenterAxis = 'both' | 'horizontal' | 'vertical';

export function alphaPixelsToSelection(width: number, height: number, pixels: Uint8Array): Selection {
  if (pixels.length !== width * height * 4) {
    throw new Error('Text pixel buffer size does not match its dimensions.');
  }

  const mask = new Float32Array(width * height);

  for (let index = 0; index < mask.length; index += 1) {
    mask[index] = (pixels[index * 4 + 3] ?? 0) / 255;
  }

  return createSelectionFromMask(width, height, mask);
}

export function textToSelection(text: TextContent, width: number, height: number): Selection {
  // A copy: this drawing goes on no layer, so it must not count as the one that made the layer's letters.
  return alphaPixelsToSelection(width, height, renderTextToPixels({ ...text }, width, height));
}

export function centeredTextPosition(
  text: TextContent,
  width: number,
  height: number,
  bounds: SelectionBounds,
  axis: TextCenterAxis = 'both',
): Pick<TextContent, 'x' | 'y'> {
  return textPositionForBoundsCenter(text, bounds, width / 2, height / 2, axis);
}

export function textPositionForBoundsCenter(
  text: TextContent,
  bounds: SelectionBounds,
  targetCenterX: number,
  targetCenterY: number,
  axis: TextCenterAxis = 'both',
): Pick<TextContent, 'x' | 'y'> {
  const currentCenterX = bounds.x + bounds.w / 2;
  const currentCenterY = bounds.y + bounds.h / 2;

  return {
    x: axis === 'vertical' ? text.x : text.x + targetCenterX - currentCenterX,
    y: axis === 'horizontal' ? text.y : text.y + targetCenterY - currentCenterY,
  };
}

export function fittedTextFontSize(
  fontSize: number,
  currentBoundsWidth: number,
  targetWidth: number,
  minFontSize: number,
  maxFontSize: number,
): number {
  if (
    !Number.isFinite(fontSize) ||
    !Number.isFinite(currentBoundsWidth) ||
    !Number.isFinite(targetWidth) ||
    currentBoundsWidth <= 0 ||
    targetWidth <= 0
  ) {
    return fontSize;
  }

  const next = fontSize * targetWidth / currentBoundsWidth;
  return Math.min(maxFontSize, Math.max(minFontSize, Math.round(next)));
}

export function fittedTextFontSizeForBounds(
  fontSize: number,
  currentBounds: SelectionBounds,
  targetBounds: SelectionBounds,
  minFontSize: number,
  maxFontSize: number,
): number {
  if (
    !Number.isFinite(fontSize) ||
    !Number.isFinite(currentBounds.w) ||
    !Number.isFinite(currentBounds.h) ||
    !Number.isFinite(targetBounds.w) ||
    !Number.isFinite(targetBounds.h) ||
    currentBounds.w <= 0 ||
    currentBounds.h <= 0 ||
    targetBounds.w <= 0 ||
    targetBounds.h <= 0
  ) {
    return fontSize;
  }

  const scale = Math.min(targetBounds.w / currentBounds.w, targetBounds.h / currentBounds.h);
  const next = fontSize * scale;
  return Math.min(maxFontSize, Math.max(minFontSize, Math.round(next)));
}
