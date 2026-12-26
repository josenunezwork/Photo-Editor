import { measureTextInkBounds } from '@/lib/text/text';
import { activeTextBend } from '@/lib/text/textBend';
import { textToSelection } from '@/lib/text/textSelection';
import { measureTextEditingLayout, textFrameBox } from '@/lib/text/textFrame';
import type { TextContent } from '@/model/Layer';

type Bounds = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

/** What the editor paints for a draft: its words, or the placeholder in their style while there are none. */
export function draftTextShown(text: TextContent, placeholder: string): TextContent {
  return text.content === '' && placeholder ? { ...text, content: placeholder, runs: undefined, paragraphs: undefined } : text;
}

/** The strip of actions sits by the frame round the draft, not by its ink, which the frame reaches past. */
export function inlineTextDraftBounds(text: TextContent, opened: Bounds, openedText: Pick<TextContent, 'x' | 'y'> = text): Bounds {
  // Emptied text has no lines to measure: the bounds it opened with stand in, carried along if the draft was moved.
  const fallback = { ...opened, x: opened.x + text.x - openedText.x, y: opened.y + text.y - openedText.y };
  if (text.content.trim()) {
    const frame = textFrameBox(text, measureTextEditingLayout(text));
    return { x: text.x + frame.x, y: text.y + frame.y, w: frame.w, h: frame.h };
  }
  return {
    x: text.boxWidth ? text.x : fallback.x,
    y: text.boxWidth ? text.y : fallback.y,
    w: text.boxWidth ?? fallback.w,
    h: text.boxHeight ?? fallback.h,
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
  // The measurement does not see the box clip that the painter applies; bent text is not box-clipped.
  const clip = !activeTextBend(text) && (text.overflow === 'clip' || text.overflow === 'auto-fit') && text.boxWidth && text.boxHeight
    ? { x: text.x, y: text.y, right: text.x + text.boxWidth, bottom: text.y + text.boxHeight }
    : { x: 0, y: 0, right: source.w, bottom: source.h };
  const x = Math.max(0, clip.x, Math.floor(ink.left));
  const y = Math.max(0, clip.y, Math.floor(ink.top));
  const w = Math.min(source.w, clip.right, Math.ceil(ink.right)) - x;
  const h = Math.min(source.h, clip.bottom, Math.ceil(ink.bottom)) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}
