import { measureTextEditingLayout, textFrameBox } from '@/lib/text/textFrame';
import { layerSourceSize, type Layer, type TextContent } from '@/model/Layer';
import type { Point } from '@/model/types';

const within = (at: number, size: number, whole: number, was: number, wasSize: number): number => {
  // Words the person let hang over the edge stay there.
  if (was < 0 || was + wasSize > whole) return at;
  return size >= whole ? (whole - size) / 2 : Math.max(0, Math.min(whole - size, at));
};

/**
 * Where a text layer goes when its letters change size: centred words grow to both sides, and would run off the photo's
 * left edge. Words that stood on the photo stay on it, and a line wider than the photo hangs over both edges alike.
 */
export function offsetKeepingWordsOnPhoto(layer: Layer, next: TextContent, photo: { readonly width: number; readonly height: number }): Point {
  const { offset, text } = layer, source = layerSourceSize(layer);
  if (!text || layer.parentId !== null || layer.rotation !== 0 || layer.quad || layer.size.w !== source.w || layer.size.h !== source.h
    || text.boxWidth !== undefined || next.boxWidth !== undefined) return offset;
  try {
    const before = textFrameBox(text, measureTextEditingLayout(text)), after = textFrameBox(next, measureTextEditingLayout(next));
    const left = offset.x + next.x + after.x, top = offset.y + next.y + after.y;
    return {
      x: Math.round(offset.x + within(left, after.w, photo.width, offset.x + text.x + before.x, before.w) - left),
      y: Math.round(offset.y + within(top, after.h, photo.height, offset.y + text.y + before.y, before.h) - top),
    };
  } catch { return offset; }
}
