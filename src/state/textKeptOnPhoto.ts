import { measureTextEditingLayout, textFrameBox } from '@/lib/text/textFrame';
import { layerSourceSize, type Layer, type TextContent } from '@/model/Layer';
import type { Point } from '@/model/types';

import { MIN_TEXT_FONT_SIZE } from './textStateHelpers';

const within = (at: number, size: number, whole: number, was: number, wasSize: number): number => {
  // A line this let hang over both edges shrinks about its middle, back onto the photo; words the person let hang over one stay there.
  const hung = wasSize > whole && Math.abs(was - (whole - wasSize) / 2) <= 1;
  if (!hung && (was < 0 || was + wasSize > whole)) return at;
  return hung || size >= whole ? (whole - size) / 2 : Math.max(0, Math.min(whole - size, at));
};

/** A plain line of words lying straight on the photo: the only kind measured here. */
function isPlainLine(layer: Layer, next: TextContent): boolean {
  const { text } = layer, source = layerSourceSize(layer);
  return Boolean(text) && layer.parentId === null && layer.rotation === 0 && !layer.quad && layer.size.w === source.w && layer.size.h === source.h
    && text!.boxWidth === undefined && next.boxWidth === undefined && text!.bend?.style !== 'path' && next.bend?.style !== 'path';
}

const widthOf = (text: TextContent) => textFrameBox(text, measureTextEditingLayout(text)).w;

/**
 * The words in another font, as wide as they were when the new letters would run off a photo that held the old ones:
 * trying three fonts must not cost the first and last letter. Words of several sizes stay as they are.
 */
export function wordsKeptOnPhoto(layer: Layer, next: TextContent, photo: { readonly width: number }): TextContent {
  const { text } = layer;
  if (!text || next.fontFamily === text.fontFamily || next.fontSize !== text.fontSize || next.runs?.length || !isPlainLine(layer, next)) return next;
  try {
    const was = widthOf(text), wide = widthOf(next);
    return was > photo.width || wide <= photo.width || !(was > 0) ? next : { ...next, fontSize: Math.max(MIN_TEXT_FONT_SIZE, Math.floor(next.fontSize * was / wide)) };
  } catch { return next; }
}

/**
 * Where a text layer goes when its letters change size: centred words grow to both sides, and would run off the photo's
 * left edge. Words that stood on the photo stay on it, and a line wider than the photo hangs over both edges alike.
 */
export function offsetKeepingWordsOnPhoto(layer: Layer, next: TextContent, photo: { readonly width: number; readonly height: number }): Point {
  const { offset, text } = layer;
  if (!text || !isPlainLine(layer, next)) return offset;
  try {
    const before = textFrameBox(text, measureTextEditingLayout(text)), after = textFrameBox(next, measureTextEditingLayout(next));
    const left = offset.x + next.x + after.x, top = offset.y + next.y + after.y;
    return {
      x: Math.round(offset.x + within(left, after.w, photo.width, offset.x + text.x + before.x, before.w) - left),
      y: Math.round(offset.y + within(top, after.h, photo.height, offset.y + text.y + before.y, before.h) - top),
    };
  } catch { return offset; }
}
