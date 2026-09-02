import { normalizeHexColor } from '@/lib/color/color';
import type { TextCenterAxis } from '@/lib/text/textSelection';
import type { TextLayerOptions } from '@/model/EditorValueTypes';
import {
  normalizeTextParagraphs,
  parseTextAlign,
  parseTextTypographyDefaults,
  TEXT_TYPOGRAPHY_DEFAULT_FIELDS,
  type TextContent,
} from '@/model/Layer';
import type { SelectionCombineMode } from '@/model/Selection';
import type { Point } from '@/model/types';

export const MIN_TEXT_FONT_SIZE = 6;
export const MAX_TEXT_FONT_SIZE = 400;
export const MIN_TEXT_LETTER_SPACING = -20;
export const MAX_TEXT_LETTER_SPACING = 80;
export const MIN_TEXT_LINE_HEIGHT = 0.5;
export const MAX_TEXT_LINE_HEIGHT = 3;

export const TEXT_SELECTION_LABELS: Record<SelectionCombineMode, string> = {
  add: 'Add text to selection',
  intersect: 'Intersect text with selection',
  replace: 'Text to selection',
  subtract: 'Subtract text from selection',
};

export const TEXT_CENTER_LABELS: Record<TextCenterAxis, string> = {
  both: 'Center text in canvas',
  horizontal: 'Center text horizontally',
  vertical: 'Center text vertically',
};

export type TextFitTarget = 'canvas' | 'selection';

export const TEXT_FIT_LABELS: Record<TextFitTarget, string> = {
  canvas: 'Fit text to canvas width',
  selection: 'Fit text to selection width',
};

export const TEXT_BOX_FIT_LABELS: Record<TextFitTarget, string> = {
  canvas: 'Fit text to canvas',
  selection: 'Fit text to selection',
};

export function textLayerRequest(request: Point | TextLayerOptions | undefined): TextLayerOptions {
  if (!request) {
    return {};
  }

  if ('x' in request && 'y' in request) {
    return { position: request };
  }

  return request;
}

export function clampFiniteNumber(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
  precision = 1,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }

  const clamped = Math.min(max, Math.max(min, value));
  return Math.round(clamped * precision) / precision;
}

/**
 * Drops `paragraphs` and every DT6a typography default from a text record, so
 * the caller can re-admit them through the model's parsers instead of letting an
 * unvalidated value ride a spread into the store.
 */
function omitTextTypographyKeys<T extends Partial<TextContent>>(
  value: T,
): Omit<T, 'paragraphs' | typeof TEXT_TYPOGRAPHY_DEFAULT_FIELDS[number]> {
  const rest = { ...value };

  delete rest.paragraphs;

  for (const field of TEXT_TYPOGRAPHY_DEFAULT_FIELDS) {
    delete rest[field];
  }

  return rest;
}

export function normalizeTextUpdate(
  current: TextContent,
  partial: Partial<TextContent>,
  width: number,
  height: number,
): TextContent {
  const maxX = Math.max(0, width - 1);
  const maxY = Math.max(0, height - 1);
  const content = partial.content ?? current.content;
  // DT6a defaults go through the model's single admitter. A refused value keeps
  // the CURRENT one rather than being clamped into range or dropped: this is an
  // edit path, and an empty number input must not silently erase a stated
  // indent. Every value is reachable — `caps: 'none'`, `underline: false`,
  // `spaceBefore: 0` all survive admission — so nothing becomes unclearable.
  //
  // The raw keys are stripped from BOTH records below, so `typography` is the
  // only way a DT6a default can reach the result. Spreading the patch first and
  // letting this override it would leave a refused value in place whenever the
  // current document did not already state that field — a cleared number input
  // sends `NaN`, and `NaN` in the store makes the inspector's own input
  // uncontrolled while every layout number still reads plausibly.
  const typography = { ...parseTextTypographyDefaults(current), ...parseTextTypographyDefaults(partial) };
  // Paragraph ordinals are content-relative, so a content edit that removes a
  // line must drop the entries that no longer address a paragraph. Leaving them
  // would silently move an author's spacing onto a paragraph they never touched.
  const paragraphs = normalizeTextParagraphs(content, partial.paragraphs ?? current.paragraphs);
  const base = omitTextTypographyKeys(current);
  const patch = omitTextTypographyKeys(partial);

  return {
    ...base,
    ...patch,
    ...typography,
    ...(paragraphs ? { paragraphs } : {}),
    align: parseTextAlign(partial.align) ?? current.align,
    color: partial.color === undefined ? current.color : normalizeHexColor(partial.color) ?? current.color,
    fontFamily: partial.fontFamily === undefined ? current.fontFamily : partial.fontFamily.trim() || current.fontFamily,
    fontSize: clampFiniteNumber(partial.fontSize, current.fontSize, MIN_TEXT_FONT_SIZE, MAX_TEXT_FONT_SIZE),
    fontWeight: clampFiniteNumber(
      partial.fontWeight ?? (partial.bold === undefined ? undefined : partial.bold ? 700 : 400),
      current.fontWeight ?? (current.bold ? 700 : 400),
      1,
      1000,
    ),
    fontStretch: clampFiniteNumber(partial.fontStretch, current.fontStretch ?? 100, 50, 200),
    bold: partial.bold ?? (partial.fontWeight === undefined ? current.bold : partial.fontWeight >= 600),
    letterSpacing: clampFiniteNumber(partial.letterSpacing, current.letterSpacing, MIN_TEXT_LETTER_SPACING, MAX_TEXT_LETTER_SPACING, 10),
    lineHeight: clampFiniteNumber(partial.lineHeight, current.lineHeight, MIN_TEXT_LINE_HEIGHT, MAX_TEXT_LINE_HEIGHT, 100),
    x: clampFiniteNumber(partial.x, current.x, 0, maxX),
    y: clampFiniteNumber(partial.y, current.y, 0, maxY),
    // `undefined` is a meaningful explicit request from the inspector: it
    // returns a bounded box to legacy point text. Test property presence rather
    // than value equality so ordinary partial edits retain the box.
    ...Object.prototype.hasOwnProperty.call(partial, 'boxWidth')
      ? (partial.boxWidth === undefined ? { boxWidth: undefined } : { boxWidth: clampFiniteNumber(partial.boxWidth, current.boxWidth ?? width, 1, width) })
      : (current.boxWidth === undefined ? {} : { boxWidth: current.boxWidth }),
    ...Object.prototype.hasOwnProperty.call(partial, 'boxHeight')
      ? (partial.boxHeight === undefined ? { boxHeight: undefined } : { boxHeight: clampFiniteNumber(partial.boxHeight, current.boxHeight ?? height, 1, height) })
      : (current.boxHeight === undefined ? {} : { boxHeight: current.boxHeight }),
    overflow: partial.overflow === 'clip' || partial.overflow === 'auto-fit' || partial.overflow === 'visible'
      ? partial.overflow
      : current.overflow ?? 'visible',
  };
}
