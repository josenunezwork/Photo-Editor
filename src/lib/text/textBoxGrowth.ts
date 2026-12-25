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

/** A paragraph narrower than this breaks its words. */
const LEAST_EMS = 8;

/** Where new words may reach on the photo, in the layer's own pixels. */
export interface TextEdges { readonly left: number; readonly right: number }

/**
 * Words written at a point ran off the photo in one line. As soon as a line would, they become a paragraph that ends at
 * its edge and hangs from the same point; begun too close to the edge for one, they step away from it as they grow.
 * A box of any width was given by a person or a style, and stays as it is.
 */
export function textWrappedAtEdge(text: TextContent, edges: TextEdges | undefined): TextContent {
  if (!edges || text.boxWidth !== undefined || !text.content) return text;
  const { align, x } = text;
  const toRight = edges.right - x, toLeft = x - edges.left, all = edges.right - edges.left;
  const room = align === 'left' ? toRight : align === 'right' ? toLeft : 2 * Math.min(toLeft, toRight);
  try {
    const frame = textFrameBox(text, measureTextEditingLayout(text));
    if (all < 1 || frame.w <= room) return text;
    if (room >= Math.min(all, text.fontSize * LEAST_EMS)) {
      return { ...text, boxWidth: Math.floor(room), x: Math.round(align === 'left' ? x : align === 'right' ? x - room : x - room / 2) };
    }
    if (frame.w > all) return { ...text, boxWidth: Math.floor(all), x: edges.left };
    const from = x + frame.x;
    return { ...text, x: Math.round(x + Math.max(edges.left, Math.min(from, edges.right - frame.w)) - from) };
  } catch { return text; }
}
