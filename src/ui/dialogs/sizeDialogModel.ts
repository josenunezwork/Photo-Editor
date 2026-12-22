import { formatBytes, formatDpi } from '@/lib/document/documentStats';
import { evaluateNumberExpression } from '@/lib/shell/numberMath';
import { arrowText, dimensionText, numberText } from '@/lib/shell/copyFormat';
import type { CanvasAnchor } from '@/model/EditorValueTypes';

/** The pure half of Image Size, Canvas Size and Content-Aware Scale: units, typed entries and the edge sentence. */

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

export interface SizeSummaryFact {
  label: string;
  tone: 'muted' | 'warn';
  value?: string;
}

/** Bytes of the flat 8-bit picture: what the size costs before a file format compresses it. */
function uncompressedText(width: number, height: number): string {
  return formatBytes(width * height * 4);
}

export function sizeResultFacts(source: SizeSource, width: number, height: number): SizeSummaryFact[] {
  const before = uncompressedText(source.width, source.height);
  const after = uncompressedText(width, height);
  const dpi = Math.max(1, source.dpi);
  return [
    { label: 'Uncompressed', tone: 'muted', value: before === after ? after : arrowText(before, after) },
    {
      label: 'Print size',
      tone: 'muted',
      value: `${dimensionText(numberText(width / dpi), numberText(height / dpi), '')} in at ${formatDpi(source.dpi)} px/in`,
    },
  ];
}

export const ANCHOR_FACTORS: Record<CanvasAnchor, { x: number; y: number }> = {
  'top-left': { x: 0, y: 0 },
  top: { x: 0.5, y: 0 },
  'top-right': { x: 1, y: 0 },
  left: { x: 0, y: 0.5 },
  center: { x: 0.5, y: 0.5 },
  right: { x: 1, y: 0.5 },
  'bottom-left': { x: 0, y: 1 },
  bottom: { x: 0.5, y: 1 },
  'bottom-right': { x: 1, y: 1 },
};

function sidesText(sides: ReadonlyArray<{ name: string; px: number }>): string {
  const byAmount = new Map<number, string[]>();
  for (const side of sides) {
    byAmount.set(side.px, [...(byAmount.get(side.px) ?? []), side.name]);
  }
  return [...byAmount].map(([px, names]) => numberText(px) + ' px ' + (
    names.length === 4 ? 'on every side'
      : names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]!
        : names[0]!
  )).join(', ');
}

/**
 * What a Canvas Size change does to each edge: "Adds 160 px left and right", "Cuts 100 px bottom". Rounds the shift the
 * way `planDocumentGeometry` does, so an odd pixel is named on the side it lands on. Empty when nothing changes.
 */
export function canvasEdgeLines(
  source: { height: number; width: number },
  target: { height: number; width: number },
  anchor: CanvasAnchor,
): string[] {
  const factor = ANCHOR_FACTORS[anchor];
  const across = target.width - source.width;
  const down = target.height - source.height;
  const left = Math.round(across * factor.x);
  const top = Math.round(down * factor.y);
  const sides = [
    { name: 'left', px: left },
    { name: 'right', px: across - left },
    { name: 'top', px: top },
    { name: 'bottom', px: down - top },
  ];
  const added = sides.filter((side) => side.px > 0);
  const cut = sides.filter((side) => side.px < 0).map((side) => ({ ...side, px: -side.px }));
  return [
    ...(added.length > 0 ? ['Adds ' + sidesText(added)] : []),
    ...(cut.length > 0 ? ['Cuts ' + sidesText(cut)] : []),
  ];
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
export function resampleSentence(source: { height: number; width: number }, target: { height: number; width: number }): string | null {
  if (target.width > source.width || target.height > source.height) return 'Enlarging can’t add detail, so the photo may look softer.';
  if (target.width < source.width || target.height < source.height) return 'Every pixel is averaged in, so fine lines and small text stay clean.';
  return null;
}
