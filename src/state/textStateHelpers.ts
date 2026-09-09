import { normalizeHexColor } from '@/lib/color/color';
import { applyTextSplice, deriveCanonicalTextSplice, type TextSpliceFailureReason } from '@/lib/text/textSplice';
import type { TextCenterAxis } from '@/lib/text/textSelection';
import type { TextLayerOptions } from '@/model/EditorValueTypes';
import {
  normalizeTextParagraphs,
  normalizeTextRuns,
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

export type TextUpdateResult =
  | { readonly ok: true; readonly text: TextContent }
  | { readonly ok: false; readonly reason: TextSpliceFailureReason };

/**
 * Admits a legacy text patch without letting a whole-string content replacement
 * discard styled sidecars.  The inferred splice is deterministic compatibility
 * only; input surfaces pass their ordered splice sequence to the store instead.
 */
export function tryNormalizeTextUpdate(
  current: TextContent,
  partial: Partial<TextContent>,
  width: number,
  height: number,
): TextUpdateResult {
  const maxX = Math.max(0, width - 1);
  const maxY = Math.max(0, height - 1);
  const requestedContent = typeof partial.content === 'string' ? partial.content : null;
  const contentRequested = Object.prototype.hasOwnProperty.call(partial, 'content')
    && requestedContent !== null
    && requestedContent !== current.content;
  const runsRequested = Object.prototype.hasOwnProperty.call(partial, 'runs');
  const paragraphsRequested = Object.prototype.hasOwnProperty.call(partial, 'paragraphs');
  // A supplied sidecar describes the requested content directly.  Rebasing it
  // first can manufacture transient entries (and a false cap refusal) before
  // its explicit replacement is admitted below.  Only sidecars absent from the
  // patch follow the legacy content splice.
  const rebaseSeed = { ...current };
  if (runsRequested) delete rebaseSeed.runs;
  if (paragraphsRequested) delete rebaseSeed.paragraphs;
  const rebased = contentRequested
    ? applyTextSplice(rebaseSeed, deriveCanonicalTextSplice(current.content, requestedContent))
    : { ok: true as const, text: current };

  if (!rebased.ok) {
    return rebased;
  }

  const currentText = rebased.text;
  const content = currentText.content;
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
  const typography = { ...parseTextTypographyDefaults(currentText), ...parseTextTypographyDefaults(partial) };
  // Paragraph ordinals are content-relative, so a content edit that removes a
  // line must drop the entries that no longer address a paragraph. Leaving them
  // would silently move an author's spacing onto a paragraph they never touched.
  const paragraphs = paragraphsRequested
    ? normalizeTextParagraphs(content, partial.paragraphs)
    : currentText.paragraphs;
  const runs = runsRequested
    ? normalizeTextRuns(content, partial.runs)
    : currentText.runs;
  const base = omitTextTypographyKeys(currentText);
  const patch = omitTextTypographyKeys(partial);
  delete base.runs;
  delete patch.content;
  delete patch.runs;

  return {
    ok: true,
    text: {
    ...base,
    ...patch,
    content,
    ...typography,
    ...(runs ? { runs } : {}),
    ...(paragraphs ? { paragraphs } : {}),
    align: parseTextAlign(partial.align) ?? currentText.align,
    color: partial.color === undefined ? currentText.color : normalizeHexColor(partial.color) ?? currentText.color,
    fontFamily: partial.fontFamily === undefined ? currentText.fontFamily : partial.fontFamily.trim() || currentText.fontFamily,
    fontSize: clampFiniteNumber(partial.fontSize, currentText.fontSize, MIN_TEXT_FONT_SIZE, MAX_TEXT_FONT_SIZE),
    fontWeight: clampFiniteNumber(
      partial.fontWeight ?? (partial.bold === undefined ? undefined : partial.bold ? 700 : 400),
      currentText.fontWeight ?? (currentText.bold ? 700 : 400),
      1,
      1000,
    ),
    fontStretch: clampFiniteNumber(partial.fontStretch, currentText.fontStretch ?? 100, 50, 200),
    bold: partial.bold ?? (partial.fontWeight === undefined ? currentText.bold : partial.fontWeight >= 600),
    letterSpacing: clampFiniteNumber(partial.letterSpacing, currentText.letterSpacing, MIN_TEXT_LETTER_SPACING, MAX_TEXT_LETTER_SPACING, 10),
    lineHeight: clampFiniteNumber(partial.lineHeight, currentText.lineHeight, MIN_TEXT_LINE_HEIGHT, MAX_TEXT_LINE_HEIGHT, 100),
    x: clampFiniteNumber(partial.x, currentText.x, 0, maxX),
    y: clampFiniteNumber(partial.y, currentText.y, 0, maxY),
    // `undefined` is a meaningful explicit request from the inspector: it
    // returns a bounded box to legacy point text. Test property presence rather
    // than value equality so ordinary partial edits retain the box.
    ...Object.prototype.hasOwnProperty.call(partial, 'boxWidth')
      ? (partial.boxWidth === undefined ? { boxWidth: undefined } : { boxWidth: clampFiniteNumber(partial.boxWidth, current.boxWidth ?? width, 1, width) })
      : (currentText.boxWidth === undefined ? {} : { boxWidth: currentText.boxWidth }),
    ...Object.prototype.hasOwnProperty.call(partial, 'boxHeight')
      ? (partial.boxHeight === undefined ? { boxHeight: undefined } : { boxHeight: clampFiniteNumber(partial.boxHeight, current.boxHeight ?? height, 1, height) })
      : (currentText.boxHeight === undefined ? {} : { boxHeight: currentText.boxHeight }),
    overflow: partial.overflow === 'clip' || partial.overflow === 'auto-fit' || partial.overflow === 'visible'
      ? partial.overflow
      : currentText.overflow ?? 'visible',
    },
  };
}

/** Existing store callers retain their no-throw, no-op-on-refusal behavior. */
export function normalizeTextUpdate(
  current: TextContent,
  partial: Partial<TextContent>,
  width: number,
  height: number,
): TextContent {
  const result = tryNormalizeTextUpdate(current, partial, width, height);
  return result.ok ? result.text : current;
}
