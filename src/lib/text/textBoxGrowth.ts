import type { TextContent } from '@/model/Layer';
import { measureTextEditingLayout, textFrameBox } from './textFrame';

/** The height a box needs for all of its words at its width, or null when it cannot be measured. */
export function wordsHeightInBox(text: TextContent): number | null {
  try {
    const { editingLines } = measureTextEditingLayout({ ...text, boxHeight: undefined, overflow: 'visible' });
    return Math.ceil(Math.max(1, ...editingLines.map((line) => line.top + line.height)));
  } catch { return null; }
}

/**
 * Words typed past the bottom of a drawn box used to vanish. The box grows with them instead, down to `roomBelow`; one
 * made too small by hand stays as it is until something is typed. A box that shrinks its letters to fit never grows.
 */
export function textBoxGrownToWords(before: TextContent, after: TextContent, roomBelow: number): TextContent {
  const { boxHeight } = after;
  if (boxHeight === undefined || !after.boxWidth || after.overflow === 'auto-fit' || (after.content.length <= before.content.length && after.fontSize <= before.fontSize)) return after;
  const needed = Math.min(wordsHeightInBox(after) ?? 0, Math.floor(roomBelow - after.y));
  return needed > boxHeight ? { ...after, boxHeight: needed } : after;
}

/** Fewer letters than this to a line is a column, not a paragraph. */
const LEAST_EMS = 4;

/** A long text pasted at a point ran off the photo in one line. It becomes a paragraph as wide as the room there; typed lines never wrap by themselves. */
export function pastedTextWrapped(text: TextContent, room: number | undefined): TextContent {
  if (room === undefined || room < text.fontSize * LEAST_EMS || text.boxWidth !== undefined || text.align !== 'left') return text;
  try { return textFrameBox(text, measureTextEditingLayout(text)).w > room ? { ...text, boxWidth: Math.floor(room) } : text; } catch { return text; }
}
