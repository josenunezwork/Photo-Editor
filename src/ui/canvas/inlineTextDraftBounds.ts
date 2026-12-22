import { measureTextInkBounds } from '@/lib/text/text';
import { textToSelection } from '@/lib/text/textSelection';
import type { TextContent } from '@/model/Layer';

type Bounds = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

/** Actions follow the draft's ink rather than the placeholder or last committed caption. */
export function inlineTextDraftBounds(text: TextContent, opened: Bounds, openedText: Pick<TextContent, 'x' | 'y'> = text): Bounds {
  // Emptied text has no ink to measure: the bounds it opened with stand in, carried along if the draft was moved.
  const fallback = { ...opened, x: opened.x + text.x - openedText.x, y: opened.y + text.y - openedText.y };
  const measured = measureTextInkBounds(text);
  const ink = measured && measured.right > measured.left && measured.bottom > measured.top ? measured : null;
  const x = text.boxWidth ? text.x : ink?.left ?? fallback.x;
  const y = text.boxWidth ? text.y : ink?.top ?? fallback.y;
  return {
    x, y,
    w: text.boxWidth ?? (ink ? ink.right - x : fallback.w),
    h: text.boxHeight ?? (ink ? ink.bottom - y : fallback.h),
  };
}

/**
 * Where a text layer paints inside its own source, or null when it paints
 * nothing there. Measured, so a press on a large photo never paints a
 * photo-sized buffer; painted pixels answer only when ink metrics are missing.
 */
export function textSourceInkBounds(text: TextContent, source: { readonly w: number; readonly h: number }): Bounds | null {
  const ink = measureTextInkBounds(text);
  if (!ink) return textToSelection(text, source.w, source.h).bounds;
  // Blank text measures as an all-zero box, which is no ink at all.
  if (ink.right <= ink.left || ink.bottom <= ink.top) return null;
  // The measurement does not see the box clip that the painter applies.
  const clip = (text.overflow === 'clip' || text.overflow === 'auto-fit') && text.boxWidth && text.boxHeight
    ? { x: text.x, y: text.y, right: text.x + text.boxWidth, bottom: text.y + text.boxHeight }
    : { x: 0, y: 0, right: source.w, bottom: source.h };
  const x = Math.max(0, clip.x, Math.floor(ink.left));
  const y = Math.max(0, clip.y, Math.floor(ink.top));
  const w = Math.min(source.w, clip.right, Math.ceil(ink.right)) - x;
  const h = Math.min(source.h, clip.bottom, Math.ceil(ink.bottom)) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}
