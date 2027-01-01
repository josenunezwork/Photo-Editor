import type { LayerTextData } from 'ag-psd';

import type { TextContent } from '@/model/Layer';
import { applyTextCanvasFont, measureTextInkBounds, resolveTextEditingLayout, type TextEditingLayout } from '@/lib/text/text';
import { firstBaselineBelowOrigin } from '@/lib/text/textLinePlace';

/** The lines as they are painted here, and how far below the top of its box the first one stands in Photoshop. */
interface BoxLines { readonly layout: TextEditingLayout; /** From the origin of a text here to its first baseline. */ readonly below: number; readonly rise: number }

function linesOf(text: TextContent): BoxLines | null {
  if (typeof document === 'undefined') return null;
  try {
    const context = document.createElement('canvas').getContext('2d'), below = firstBaselineBelowOrigin(text);
    if (!context || below === null) return null;
    context.textBaseline = 'alphabetic';
    const layout = resolveTextEditingLayout(text, context, (style) => { applyTextCanvasFont(context, style); });
    // Photoshop lets the tall letters of the first line touch the top of the box. Here a line hangs from the top of its font.
    const rise = Math.max(...layout.editingLines[0]!.fragments.map(({ style }) => { applyTextCanvasFont(context, style); return context.measureText('d').actualBoundingBoxAscent; }));
    return Number.isFinite(rise) ? { layout, below, rise } : null;
  } catch {
    return null;
  }
}

export interface PhotoshopTextBox {
  /** Where the box begins, from the origin of the text, and its sides as a PSD has them: left, top, right, bottom. */
  readonly top: number;
  readonly boxBounds: readonly [number, number, number, number];
  /** Auto-fit made the letters this much smaller. */
  readonly scale: number;
}

/** Null where the lines cannot be measured; `cut` where the box cuts through letters. */
export function photoshopTextBox(text: TextContent): PhotoshopTextBox | 'cut' | null {
  const lines = linesOf(text), ink = measureTextInkBounds(text, 0);
  if (!lines || !ink || !text.boxWidth) return null;
  const { below, layout, rise } = lines, last = layout.editingLines.at(-1)!, top = below - rise;
  const isClipped = text.overflow === 'clip' && text.boxHeight !== undefined, slack = Math.max(1.5, layout.effectiveFontSize * 0.08);
  // A box that does not clip gets as high as its lines are: Photoshop shows no line that stands outside.
  const height = isClipped ? text.boxHeight! : Math.max(text.boxHeight ?? 0, last.top + last.height, ink.bottom - text.y);
  if (isClipped && (ink.left < text.x - slack || ink.right > text.x + text.boxWidth + slack || ink.bottom > text.y + height + slack)) return 'cut';
  return height - top > 1 ? { top, boxBounds: [0, 0, text.boxWidth, height - top], scale: layout.effectiveFontSize / text.fontSize } : null;
}

type Painted = { readonly width: number; readonly height: number; readonly data: ArrayLike<number> };

/** The first and last painted column in these rows; null where nothing is painted. */
function paintedIn({ data, height, width }: Painted, from: number, to: number): { readonly left: number; readonly right: number } | null {
  let left = width, right = -1;
  for (let y = Math.max(0, Math.floor(from)); y < Math.min(height, Math.ceil(to)); y += 1) {
    for (let x = 0; x < width; x += 1) if (data[(y * width + x) * 4 + 3]! > 0) { left = Math.min(left, x); right = Math.max(right, x + 1); }
  }
  return right < 0 ? null : { left, right };
}

function firstPaintedRow({ data, height, width }: Painted): number {
  for (let at = 0; at < width * height; at += 1) if (data[at * 4 + 3]! > 0) return Math.floor(at / width);
  return 0;
}

/** Whether every line begins and ends where the picture has one: then it breaks at the same words. */
function standsAsPainted(text: TextContent, picture: Painted): boolean {
  const lines = linesOf(text);
  if (!lines) return false;
  const { below, layout } = lines, first = layout.editingLines[0]!, shown = layout.editingLines.slice(0, layout.maxLines);
  const size = layout.effectiveFontSize, near = size * 0.4, baselineOf = (line: typeof first) => text.y + below + line.baseline - first.baseline;
  // Nothing may be painted below the last line but its own descenders.
  if (paintedIn(picture, baselineOf(shown.at(-1)!) + size * 0.6, picture.height)) return false;
  return shown.every((line) => {
    const ink = paintedIn(picture, baselineOf(line) - size * 0.6, baselineOf(line));
    if (!line.text.trim()) return true;
    return ink !== null && Math.abs(ink.left - line.left) <= near && Math.abs(ink.right - line.left - line.width) <= near;
  });
}

/**
 * The text in its box, counted from its layer, or null where it would not stand as the picture in the file shows it:
 * then its words would break at other places, or jump, as soon as somebody edits them.
 */
export function textInPhotoshopBox(text: TextContent, { boxBounds, transform }: LayerTextData, offset: { readonly x: number; readonly y: number }, picture: Painted): TextContent | null {
  const [left = 0, top = 0, right = 0, bottom = 0] = boxBounds ?? [], [, , , , x = 0, y = 0] = transform ?? [];
  const wide: TextContent = { ...text, x: x + left - offset.x, y: 0, boxWidth: right - left, overflow: 'visible' };
  const lines = linesOf(wide);
  if (!lines || !(right > left) || !(bottom > top)) return null;
  const { below, layout, rise } = lines, last = layout.editingLines.at(-1)!;
  const origin = y + top - offset.y - (below - rise), boxHeight = bottom - top + below - rise;
  for (const height of [Math.max(boxHeight, last.top + last.height), boxHeight]) {
    const boxed: TextContent = { ...wide, y: origin, boxHeight: height, overflow: 'clip' };
    // Another program may set the first line a little higher or lower. The words stay where its picture has them.
    const ink = measureTextInkBounds(boxed, 0), off = ink ? firstPaintedRow(picture) - ink.top : 0;
    const placed = Math.abs(off) > 1.5 && Math.abs(off) <= text.fontSize * 0.35 ? { ...boxed, y: origin + off } : boxed;
    if (ink && standsAsPainted(placed, picture)) return placed;
  }
  return null;
}
