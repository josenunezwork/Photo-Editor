import { formatBytes, formatDpi, formatMegapixels } from '@/lib/document/documentStats';
import { MIN_IMAGE_DPI } from '@/lib/export/resolution';
import { evaluateNumberExpression } from '@/lib/shell/numberMath';
import { arrowText, dimensionText, numberText } from '@/lib/shell/copyFormat';
import type { FrameSize } from '@/lib/document/canvasFrame';
import type { CanvasAnchor } from '@/model/EditorValueTypes';

/** The pure half of Image Size, Canvas Size and Content-Aware Scale: units, typed entries and what the new size comes to. */

export type SizeUnit = 'px' | '%' | 'in' | 'cm';

const CM_PER_INCH = 2.54;

/** Whether a unit measures paper, so its figures hang on the resolution as well as on the pixels. */
export function isPrintUnit(unit: SizeUnit): unit is 'in' | 'cm' {
  return unit === 'in' || unit === 'cm';
}

export const SIZE_UNIT_NAMES: Record<SizeUnit, string> = { '%': 'percent', cm: 'centimeters', in: 'inches', px: 'pixels' };

export const SIZE_UNIT_ITEMS: ReadonlyArray<{ ariaLabel: string; label: string; value: SizeUnit }> = [
  { ariaLabel: 'Pixels', label: 'px', value: 'px' },
  { ariaLabel: 'Percent', label: '%', value: '%' },
  { ariaLabel: 'Inches', label: 'in', value: 'in' },
  { ariaLabel: 'Centimeters', label: 'cm', value: 'cm' },
];

/** The document a unit is read against: percent of its size, inches and centimeters at its resolution. */
export interface SizeSource { dpi: number; height: number; width: number }

/** Pixels in one `unit` along a side that is `sourcePx` long today. */
export function pixelsPerUnit(unit: SizeUnit, sourcePx: number, dpi: number): number {
  if (unit === '%') return Math.max(1, sourcePx) / 100;
  if (unit === 'in') return Math.max(1, dpi);
  if (unit === 'cm') return Math.max(1, dpi) / CM_PER_INCH;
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
  const suffix = /(px|%|in|cm)\s*$/iu.exec(plain);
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

/** "22.22 × 14.82 in": how large `size` prints at `dpi`, in centimeters when the dialog counts in them. */
export function printSizeText(size: FrameSize, dpi: number, unit: SizeUnit): string {
  const paper = unit === 'cm' ? 'cm' : 'in';
  const perUnit = pixelsPerUnit(paper, 1, dpi);
  const side = (px: number) => {
    const length = px / perUnit;
    return length > 0 && length < 0.005 ? '< 0.01' : numberText(length);
  };
  return `${dimensionText(side(size.width), side(size.height), '')} ${paper}`;
}

/** What the new size comes to. `dpi` is the resolution it will have, the photo's own unless the dialog changes it. */
export function sizeResultFacts(source: SizeSource, size: FrameSize, unit: SizeUnit = 'px', dpi = source.dpi): SizeSummaryFact[] {
  const change = (before: string, after: string) => (before === after ? after : arrowText(before, after));
  return [
    { label: 'Megapixels', value: change(formatMegapixels(source.width * source.height), formatMegapixels(size.width * size.height)) },
    { label: 'Uncompressed', value: change(uncompressedText(source.width, source.height), uncompressedText(size.width, size.height)) },
    { label: `Print at ${formatDpi(dpi)} ppi`, value: printSizeText(size, dpi, unit) },
  ];
}

/** Photoshop's own ceiling, far above any printer or scanner. */
export const MAX_SIZE_DPI = 9999;

export interface PrintedSize { dpi: number; size: FrameSize }

/** Four decimals outlive every resolution a file format stores, and keep 1600 px over 7 in from trailing sixteen digits. */
function tidyDpi(dpi: number): number {
  return Math.round(dpi * 10_000) / 10_000;
}

/**
 * A new resolution. While pixels may change and the fields count in inches or centimeters, the paper size stays and
 * the pixels follow; otherwise the pixels stay and the paper size follows. `held` is true when the longer side
 * stopped at `maxPx`, which stops the resolution too.
 */
export function withResolution(printed: PrintedSize, dpi: number, keepsPaper: boolean, maxPx: number): PrintedSize & { held: boolean } {
  if (!keepsPaper) return { dpi, held: false, size: printed.size };
  const { height, width } = printed.size;
  const most = maxPx / Math.max(width, height);
  const held = dpi / printed.dpi > most;
  const next = held ? tidyDpi(Math.floor(printed.dpi * most * 100) / 100) : dpi;
  const side = (px: number) => Math.min(maxPx, Math.max(1, Math.round((px * next) / printed.dpi)));
  return { dpi: next, held, size: { height: side(height), width: side(width) } };
}

/** The resolution that prints `px` pixels over `inches`, with the pixels left alone. */
export function resolutionForPrint(px: number, inches: number): number {
  return Math.min(MAX_SIZE_DPI, Math.max(MIN_IMAGE_DPI, tidyDpi(px / inches)));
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

/** How Image Size makes the new pixels: `smooth` is the engine's own resize, `hard` copies the nearest pixel. */
export type ResampleMethod = 'hard' | 'smooth';

/** Where Detail's slider starts, from 0 (natural) to 100 (crisp). */
export const DEFAULT_DETAIL_CRISPNESS = 50;

/** Whether the photo grows without getting smaller either way: the only change Detail can draw. */
export function isEnlarging(source: FrameSize, target: FrameSize): boolean {
  return target.width >= source.width && target.height >= source.height
    && (target.width > source.width || target.height > source.height);
}

export const RESAMPLE_ITEMS = [
  { label: 'Smooth', tooltip: 'Best for photos', value: 'smooth' },
  { label: 'Hard edges', tooltip: 'Nearest pixel, for pixel art and screenshots', value: 'hard' },
];

/** What Image Size does to the pixels, in one line. */
export function resampleSentence(
  source: FrameSize,
  target: FrameSize,
  method: ResampleMethod = 'smooth',
  detail = false,
): string | null {
  const grows = target.width > source.width || target.height > source.height;
  if (!grows && target.width === source.width && target.height === source.height) return null;
  if (method === 'hard') return 'Every pixel keeps an exact color from the photo, so edges stay hard.';
  if (detail) return 'Keeps edges clean. It can’t add what was never there.';
  return grows ? 'Enlarging can’t add detail, so the photo may look softer.'
    : 'Every pixel is averaged in, so fine lines and small text stay clean.';
}
