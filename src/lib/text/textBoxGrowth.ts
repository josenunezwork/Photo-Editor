import { isTextBendActive, type Layer, type TextContent } from '@/model/Layer';
import { canvasTextAlign, paragraphRunsRightToLeft } from './text';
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

/** Whether a box leaves lines out at its foot, or cuts through the letters of its last one. */
function boxHidesWords(text: TextContent, boxHeight: number): boolean {
  try {
    const { editingLines, lines, maxLines } = measureTextEditingLayout(text);
    return lines.length > maxLines || (editingLines[lines.length - 1]?.baseline ?? 0) > boxHeight;
  } catch { return false; }
}

/**
 * The same for finished words whose size, spacing, letters or box width changed: a box that showed all of them goes on
 * doing so. It keeps its height when that is what changed, and when it hid some already and the letters got no larger.
 */
export function textBoxShowingWords(before: TextContent, after: TextContent, roomBelow: number): TextContent {
  const { boxHeight, boxWidth, fontSize, overflow } = after;
  if (overflow !== 'clip' || !boxWidth || !boxHeight || boxHeight !== before.boxHeight) return after;
  if (fontSize <= before.fontSize && (!boxHidesWords(after, boxHeight) || boxHidesWords(before, boxHeight))) return after;
  const height = Math.min(wordsHeightInBox(after) ?? 0, Math.floor(roomBelow - after.y));
  return height > boxHeight ? { ...after, boxHeight: height } : after;
}

/** A paragraph narrower than this breaks its words. */
const LEAST_EMS = 8;
/** With this much of the photo beside them, large words that each fit there stay where they were begun. */
const ROOM_ENOUGH = 0.75;

/** Where new words may reach on the photo, in the layer's own pixels. */
export interface TextEdges { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

/**
 * Words written at a point ran off the photo in one line. As soon as a line would, they become a paragraph that ends at
 * its edge and hangs from the same point; begun too close to the edge for one, they step away from it as they grow.
 * A box of any width was given by a person or a style, and stays as it is. So do bent words, whose line is not where the
 * straight one would be.
 */
export function textWrappedAtEdge(text: TextContent, edges: TextEdges | undefined): TextContent {
  if (!edges || text.boxWidth !== undefined || !text.content || isTextBendActive(text.bend)) return text;
  const { x } = text;
  // A justified line hangs from its reading-start edge (left for LTR, right for RTL) until it has a box to fill.
  const align = canvasTextAlign(text.align, paragraphRunsRightToLeft(text.content));
  const toRight = edges.right - x, toLeft = x - edges.left, all = edges.right - edges.left;
  const room = align === 'left' ? toRight : align === 'right' ? toLeft : 2 * Math.min(toLeft, toRight);
  try {
    const frame = textFrameBox(text, measureTextEditingLayout(text));
    if (all < 1 || frame.w <= room) return text;
    const oneByOne = { ...text, content: text.content.replace(/\s/g, '\n') };
    if (room >= Math.min(all, text.fontSize * LEAST_EMS) || (room >= ROOM_ENOUGH * all && textFrameBox(oneByOne, measureTextEditingLayout(oneByOne)).w <= room)) {
      return { ...text, boxWidth: Math.floor(room), x: Math.round(align === 'left' ? x : align === 'right' ? x - room : x - room / 2) };
    }
    if (frame.w > all) return { ...text, boxWidth: Math.floor(all), x: edges.left };
    const from = x + frame.x;
    return { ...text, x: Math.round(x + Math.max(edges.left, Math.min(from, edges.right - frame.w)) - from) };
  } catch { return text; }
}

/** Another line at the foot of the photo moves the words up rather than off it. A box with a height keeps its place. */
export function textAboveFoot(text: TextContent, edges: TextEdges | undefined): TextContent {
  if (!edges || text.boxHeight !== undefined || !text.content || isTextBendActive(text.bend) || !Number.isFinite(edges.bottom)) return text;
  try {
    const { h } = textFrameBox(text, measureTextEditingLayout(text));
    if (text.y + h <= edges.bottom) return text;
    return { ...text, y: Math.round(Math.max(Math.min(text.y, edges.top), edges.bottom - h)) };
  } catch { return text; }
}

/** What the photo's edges did to words begun at a point: where they stood before they wrapped or stepped aside, and how far they moved up. */
export interface TextMovedByEdges { readonly x?: number; readonly up: number }

/** Words keep to the photo's edges and, set smaller or cut shorter, go back to where they were begun. `settle` sees them before their foot is minded. */
export function textWithinEdges(text: TextContent, edges: TextEdges | undefined, moved: TextMovedByEdges | undefined, settle: (wrapped: TextContent) => TextContent = (wrapped) => wrapped): { readonly text: TextContent; readonly moved?: TextMovedByEdges } {
  const begun = moved?.x === undefined ? text : { ...text, boxWidth: undefined, x: moved.x };
  const wrapped = textWrappedAtEdge(begun, edges), settled = settle(wrapped);
  const low = moved?.up ? { ...settled, y: settled.y + moved.up } : settled;
  const inside = textAboveFoot(low, edges), up = low.y - inside.y;
  return { text: inside, ...(wrapped !== begun || up > 0 ? { moved: { up, ...(wrapped !== begun ? { x: begun.x } : {}) } } : {}) };
}

/**
 * The edges for words opened again, in their layer's own pixels: a little inside the photo, the photo's own edge for words
 * that reach past that, and none on a side where somebody put them over the edge. Null for a turned or bent layer.
 */
export function edgesForTextLayer(layer: Layer, photo: Readonly<{ width: number; height: number }>, share: number): TextEdges | null {
  const { offset, quad, rotation, size, sourceSize, text } = layer;
  if (!text || quad || rotation !== 0 || !(size.w > 0) || !(size.h > 0)) return null;
  try {
    const frame = textFrameBox(text, measureTextEditingLayout(text));
    const inset = Math.round(Math.min(photo.width, photo.height) * share);
    const near = (from: number, whole: number, own: number, drawn: number, start: number, length: number) => {
      const at = (value: number) => (value - from) * own / drawn;
      const [low, high] = [[inset, 0].map(at).find((edge) => start >= edge) ?? -Infinity, [whole - inset, whole].map(at).find((edge) => start + length <= edge) ?? Infinity];
      return [low, high] as const;
    };
    const [left, right] = near(offset.x, photo.width, sourceSize.w, size.w, text.x + frame.x, frame.w);
    const [top, bottom] = near(offset.y, photo.height, sourceSize.h, size.h, text.y, frame.h);
    return { left, top, right, bottom };
  } catch { return null; }
}
