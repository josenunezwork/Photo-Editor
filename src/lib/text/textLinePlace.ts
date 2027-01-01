import type { ResolvedRunStyle, TextContent } from '@/model/Layer';
import { applyTextCanvasFont, resolveTextEditingLayout } from './text';

/**
 * How far below a text's origin its first line stands, which is where Photoshop counts point text from. Null when it
 * cannot be measured.
 */
export function firstBaselineBelowOrigin(text: TextContent): number | null {
  if (typeof document === 'undefined') return null;
  try {
    const context = document.createElement('canvas').getContext('2d');
    if (!context) return null;
    context.textBaseline = 'alphabetic';
    const layout = resolveTextEditingLayout(text, context, (style: ResolvedRunStyle) => applyTextCanvasFont(context, style));
    const line = layout.editingLines[0], style = line?.fragments[0]?.style;
    const below = !line || !style ? NaN : layout.legacy ? hangingBaseline(context, style) : line.baseline;
    return Number.isFinite(below) ? below : null;
  } catch {
    return null;
  }
}

/** From the top that a line of one style is painted from to its baseline. */
function hangingBaseline(context: CanvasRenderingContext2D, style: ResolvedRunStyle): number {
  applyTextCanvasFont(context, style);
  context.textBaseline = 'alphabetic';
  const baseline = context.measureText('H').actualBoundingBoxAscent;
  context.textBaseline = 'top';
  return baseline - context.measureText('H').actualBoundingBoxAscent;
}

/**
 * How far below the single-style placement the mixed-style one paints the same line, in whole pixels (about an
 * eighth of the type size), and which of the two this text takes. Null when it cannot be measured.
 */
function linePlacement(context: CanvasRenderingContext2D, text: TextContent): { readonly single: boolean; readonly drop: number } | null {
  context.textBaseline = 'alphabetic';
  const layout = resolveTextEditingLayout(text, context, (style: ResolvedRunStyle) => applyTextCanvasFont(context, style));
  const line = layout.editingLines[0];
  const style = line?.fragments[0]?.style;
  if (!line || !style) return null;
  const drop = Math.round(line.ascent - hangingBaseline(context, style));
  return Number.isFinite(drop) && Math.abs(drop) <= style.fontSize / 2 ? { single: layout.legacy, drop } : null;
}

/**
 * An edit that gives some letters their own style, or takes the last such style away, changes how the whole layer
 * is painted, and its lines would move a few pixels. This moves the text's origin the other way, so they stay put.
 * It belongs to the edit alone: how stored text paints never changes, so saved files look as they did.
 * The origin may land just above the layer's pixels; the letters do not. Text that clips to a box keeps its box.
 */
export function keepTextLinesInPlace(before: TextContent, after: TextContent): TextContent {
  if (before === after || before.y !== after.y || (!before.runs?.length && !after.runs?.length)) return after;
  if (after.boxWidth && after.boxHeight && (after.overflow === 'clip' || after.overflow === 'auto-fit')) return after;
  if (typeof document === 'undefined') return after;
  try {
    const context = document.createElement('canvas').getContext('2d');
    const from = context && linePlacement(context, before);
    const to = context && linePlacement(context, after);
    if (!from || !to || from.single === to.single) return after;
    return { ...after, y: after.y + (from.single ? -from.drop : to.drop) };
  } catch {
    return after;
  }
}
