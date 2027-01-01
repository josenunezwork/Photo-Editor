import type { ResolvedRunStyle, TextContent } from '@/model/Layer';
import { applyTextCanvasFont, resolveTextEditingLayout, type TextEditingLayout } from './text';
import { activeTextBend } from './textBend';

interface FirstLinePlace {
  /** From the top of the first line to its baseline, as this text is painted. */
  readonly below: number;
  /** The same for letters that hang from the top of their line, which is how plain text is painted. */
  readonly hanging: number;
  readonly layout: TextEditingLayout;
  /** The largest letters of the first line. */
  readonly style: ResolvedRunStyle;
}

function firstLinePlace(text: TextContent): FirstLinePlace | null {
  if (typeof document === 'undefined') return null;
  try {
    const context = document.createElement('canvas').getContext('2d');
    if (!context) return null;
    context.textBaseline = 'alphabetic';
    const layout = resolveTextEditingLayout(text, context, (style: ResolvedRunStyle) => applyTextCanvasFont(context, style));
    const line = layout.editingLines[0], first = line?.fragments[0];
    if (!line || !first) return null;
    const { style } = line.fragments.reduce((largest, fragment) => (fragment.style.fontSize > largest.style.fontSize ? fragment : largest), first);
    const hanging = hangingBaseline(context, style);
    // Bent text always stands on its baseline.
    const below = layout.legacy && !activeTextBend(text) ? hanging : line.ascent;
    return Number.isFinite(below) && Number.isFinite(hanging) ? { below, hanging, layout, style } : null;
  } catch {
    return null;
  }
}

/**
 * How far below a text's origin its first line stands, which is where Photoshop counts point text from. Null when it
 * cannot be measured.
 */
export function firstBaselineBelowOrigin(text: TextContent): number | null {
  const place = firstLinePlace(text);
  return place && place.layout.editingLines[0]!.top + place.below;
}

/** From the top that a line of one style is painted from to its baseline. */
function hangingBaseline(context: CanvasRenderingContext2D, style: ResolvedRunStyle): number {
  applyTextCanvasFont(context, style);
  context.textBaseline = 'alphabetic';
  const baseline = context.measureText('H').actualBoundingBoxAscent;
  context.textBaseline = 'top';
  return baseline - context.measureText('H').actualBoundingBoxAscent;
}

/** How far down in its box the last line of a text reaches with its letters. */
function lettersFoot({ below, layout }: FirstLinePlace): number {
  const first = layout.editingLines[0]!, last = layout.editingLines[Math.min(layout.maxLines, layout.editingLines.length) - 1]!;
  return last.baseline + last.descent - (first.ascent - below);
}

/** A box that moved up with its lines, and would now cut their feet off, reaches as far down as they do. */
function boxReachingFeet(before: FirstLinePlace, was: TextContent, text: TextContent): TextContent {
  const { boxHeight, boxWidth, overflow } = text;
  if (overflow !== 'clip' || !boxWidth || !boxHeight || boxHeight !== was.boxHeight || lettersFoot(before) > boxHeight) return text;
  const after = firstLinePlace(text);
  if (!after || after.layout.lines.length > after.layout.maxLines) return text;
  return lettersFoot(after) > boxHeight ? { ...text, boxHeight: Math.ceil(lettersFoot(after)) } : text;
}

/**
 * Plain letters hang from the top of their line; an underline, a strike, capitals, a style of their own on some letters
 * or a justified line has the whole layer painted from its baseline, about an eighth of the type size lower. So a change
 * of style would move every line. This moves the text's origin the other way: the first line keeps its baseline, and
 * where its letters get another size or font, the top that they hang from.
 * It belongs to the edit alone: how stored text paints never changes, so saved files look as they did.
 * The origin may land just above the layer's pixels; the letters do not. A box that clips goes along with its lines.
 * All of it counts in whole pixels from one place, so a style put on and taken off again leaves the same numbers.
 */
export function keepTextLinesInPlace(before: TextContent, after: TextContent): TextContent {
  const { y } = before;
  // On a path the letters stand where the path is, and a new bend is a new place.
  if (before === after || y !== after.y || before.bend !== after.bend || activeTextBend(after)?.style === 'path') return after;
  const from = firstLinePlace(before), to = from && firstLinePlace(after);
  if (!from || !to) return after;
  const baseline = (below: number) => Math.round(y + below);
  const isSameLetters = from.style.fontSize === to.style.fontSize && from.style.fontFamily === to.style.fontFamily;
  const up = isSameLetters ? baseline(to.below) - baseline(from.below)
    : baseline(to.below) - baseline(to.hanging) - (baseline(from.below) - baseline(from.hanging));
  return up === 0 ? after : boxReachingFeet(from, before, { ...after, y: y - up });
}
