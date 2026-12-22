import { formatBytes, formatDpi } from '@/lib/document/documentStats';
import { evaluateNumberExpression } from '@/lib/shell/numberMath';
import { arrowText, dimensionText, numberText } from '@/lib/shell/copyFormat';
import type { FrameSize } from '@/lib/document/canvasFrame';
import type { CanvasAnchor } from '@/model/EditorValueTypes';

/** The pure half of Image Size, Canvas Size and Content-Aware Scale: units, typed entries and what the new size comes to. */

export type SizeUnit = 'px' | '%' | 'in';

export const SIZE_UNIT_NAMES: Record<SizeUnit, string> = { '%': 'percent', in: 'inches', px: 'pixels' };

export const SIZE_UNIT_ITEMS = [
  { ariaLabel: 'Pixels', label: 'px', value: 'px' },
  { ariaLabel: 'Percent', label: '%', value: '%' },
  { ariaLabel: 'Inches', label: 'in', value: 'in' },
];

/** The document a unit is read against: percent of its size, inches at its resolution. */
export interface SizeSource { dpi: number; height: number; width: number }

/** Pixels in one `unit` along a side that is `sourcePx` long today. */
export function pixelsPerUnit(unit: SizeUnit, sourcePx: number, dpi: number): number {
  if (unit === '%') return Math.max(1, sourcePx) / 100;
  if (unit === 'in') return Math.max(1, dpi);
  return 1;
}

/** The figure a field shows for `px`. */
export function displayInUnit(px: number, unit: SizeUnit, perUnit: number): number {
  if (unit === 'px') return px;
  const places = unit === '%' ? 10 : 100;
  return Math.round((px / perUnit) * places) / places;
}

/**
 * Reads a typed size: arithmetic in the field's own unit, or a figure that names another ("50%", "1200px", "8 in"),
 * converted into the field's unit. Null when it is neither.
 */
export function readSizeEntry(text: string, current: number, unit: SizeUnit, perUnit: (unit: SizeUnit) => number): number | null {
  // "1,200" as people write it; any other comma is left for the parser to refuse.
  const plain = text.replace(/(\d),(?=\d{3}(?:\D|$))/gu, '$1');
  const suffix = /(px|%|in)\s*$/iu.exec(plain);
  if (!suffix) return evaluateNumberExpression(plain, current);
  const typedUnit = suffix[1]!.toLowerCase() as SizeUnit;
  const ratio = perUnit(typedUnit) / perUnit(unit);
  const value = evaluateNumberExpression(plain.slice(0, suffix.index), current / ratio);
  return value === null ? null : Number((value * ratio).toFixed(6));
}

export interface SizeSummaryFact { label: string; value: string }

/** Bytes of the flat 8-bit picture: what the size costs before a file format compresses it. */
function uncompressedText(width: number, height: number): string {
  return formatBytes(width * height * 4);
}

export function sizeResultFacts(source: SizeSource, width: number, height: number): SizeSummaryFact[] {
  const before = uncompressedText(source.width, source.height);
  const after = uncompressedText(width, height);
  const dpi = Math.max(1, source.dpi);
  return [
    { label: 'Uncompressed', value: before === after ? after : arrowText(before, after) },
    {
      label: 'Print size',
      value: `${dimensionText(numberText(width / dpi), numberText(height / dpi), '')} in at ${formatDpi(source.dpi)} px/in`,
    },
  ];
}

/** How the new size compares: "50%", or "50% × 75%" when the sides scale apart. */
export function scaleText(source: FrameSize, target: FrameSize): string {
  const percent = (to: number, from: number): string => {
    const value = (to / Math.max(1, from)) * 100;
    // Below 1% a whole number would read "0%", as if nothing were left.
    return (value >= 1 ? Math.round(value) : Math.max(0.1, Math.round(value * 10) / 10)).toString() + '%';
  };
  const across = percent(target.width, source.width);
  const down = percent(target.height, source.height);
  return across === down ? across : dimensionText(across, down, '');
}

/**
 * A size with one side set to `px`. A `ratio` (width over height) carries the other side along; when that one would
 * pass `maxPx` it stops there and pulls the set side back, and `held` is true so the dialog can say why.
 */
export function sizeWithSide(size: FrameSize, axis: keyof FrameSize, px: number, ratio: number | null, maxPx: number): { held: boolean; size: FrameSize } {
  const side = Math.min(maxPx, Math.max(1, Math.round(px)));
  if (ratio === null) return { held: false, size: { ...size, [axis]: side } };
  const across = axis === 'width' ? 1 / ratio : ratio;
  const other = Math.round(side * across);
  const held = other > maxPx;
  const sides = held ? { other: maxPx, side: Math.round(maxPx / across) } : { other, side };
  const kept = { other: Math.max(1, sides.other), side: Math.max(1, sides.side) };
  return { held, size: axis === 'width' ? { height: kept.other, width: kept.side } : { height: kept.side, width: kept.other } };
}

const ANCHOR_ROWS: readonly CanvasAnchor[] = [
  'top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right',
];

/** The anchor an arrow key moves to on the 3×3 pad, stopping at its edges. Null for any other key. */
export function anchorAfterKey(anchor: CanvasAnchor, key: string): CanvasAnchor | null {
  const index = ANCHOR_ROWS.indexOf(anchor);
  let column = index % 3;
  let row = Math.floor(index / 3);
  if (key === 'ArrowLeft') column -= 1;
  else if (key === 'ArrowRight') column += 1;
  else if (key === 'ArrowUp') row -= 1;
  else if (key === 'ArrowDown') row += 1;
  else return null;
  return ANCHOR_ROWS[Math.min(2, Math.max(0, row)) * 3 + Math.min(2, Math.max(0, column))]!;
}

/** What Image Size does to the pixels. There is one method each way, so the dialog says it rather than asking. */
export function resampleSentence(source: FrameSize, target: FrameSize): string | null {
  if (target.width > source.width || target.height > source.height) return 'Enlarging can’t add detail, so the photo may look softer.';
  if (target.width < source.width || target.height < source.height) return 'Every pixel is averaged in, so fine lines and small text stay clean.';
  return null;
}
