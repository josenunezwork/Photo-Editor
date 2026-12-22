import { measureTextInkBounds } from '@/lib/text/text';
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
