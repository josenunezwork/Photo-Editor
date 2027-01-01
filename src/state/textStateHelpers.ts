import { normalizeHexColor } from '@/lib/color/color';
import { applyTextSplice, deriveCanonicalTextSplice, type TextSpliceFailureReason } from '@/lib/text/textSplice';
import type { TextDraftLayout } from '@/lib/text/textDraft';
import type { TextCenterAxis } from '@/lib/text/textSelection';
import { vectorPathMapped } from '@/lib/vector/shapeSourcePlan';
import type { TextLayerOptions } from '@/model/EditorValueTypes';
import {
  isTextBendActive,
  layerSourceSize,
  MAX_TEXT_BASELINE_SHIFT_PX,
  MAX_TEXT_PARAGRAPH_METRIC_PX,
  normalizeTextParagraphs,
  normalizeTextRuns,
  parseTextAlign,
  parseTextBend,
  parseTextTypographyDefaults,
  sameTextBend,
  TEXT_TYPOGRAPHY_DEFAULT_FIELDS,
  type Layer,
  type TextContent,
  type TextParagraph,
  type TextRun,
} from '@/model/Layer';
import type { SelectionCombineMode } from '@/model/Selection';
import type { Point } from '@/model/types';
import { MAX_TEXT_FONT_SIZE, MIN_TEXT_FONT_SIZE } from './textFontSizeLimits';

export { MAX_TEXT_FONT_SIZE, MIN_TEXT_FONT_SIZE };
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
  /** How large a box may be, for a layer that grows with it. */
  room: Readonly<{ w: number; h: number }> = { w: width, h: height },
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
  // A bend is checked like a stored one. Straight is no key at all, and an equal bend keeps the current object: the
  // store compares by identity, and a new object for the same bend would write an empty History step.
  const bendAsked = parseTextBend(Object.prototype.hasOwnProperty.call(partial, 'bend') ? partial.bend : currentText.bend);
  const bend = !isTextBendActive(bendAsked) ? undefined
    : sameTextBend(bendAsked, currentText.bend) ? currentText.bend : bendAsked;
  delete base.bend;
  delete patch.bend;

  return {
    ok: true,
    text: {
    ...base,
    ...patch,
    content,
    ...typography,
    ...(runs ? { runs } : {}),
    ...(paragraphs ? { paragraphs } : {}),
    ...(bend ? { bend } : {}),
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
      ? (partial.boxWidth === undefined ? { boxWidth: undefined } : { boxWidth: clampFiniteNumber(partial.boxWidth, current.boxWidth ?? width, 1, room.w) })
      : (currentText.boxWidth === undefined ? {} : { boxWidth: currentText.boxWidth }),
    ...Object.prototype.hasOwnProperty.call(partial, 'boxHeight')
      ? (partial.boxHeight === undefined ? { boxHeight: undefined } : { boxHeight: clampFiniteNumber(partial.boxHeight, current.boxHeight ?? height, 1, room.h) })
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
  room?: Readonly<{ w: number; h: number }>,
): TextContent {
  const result = tryNormalizeTextUpdate(current, partial, width, height, room);
  return result.ok ? result.text : current;
}

const TEXT_LAYOUT_FIELDS = ['align', 'bend', 'bold', 'boxHeight', 'boxWidth', 'caps', 'color', 'fontFamily', 'fontSize', 'fontWeight', 'italic', 'letterSpacing', 'lineHeight', 'overflow', 'x', 'y'] as const satisfies readonly (keyof TextDraftLayout)[];

/**
 * What a finished draft changed of a text's layout. Admission rounds sizes, spacing and places, so what nobody changed is
 * left out: words from a file, opened and closed again, would otherwise be drawn anew with other numbers.
 */
export function changedTextLayout(current: TextContent, layout: TextDraftLayout): TextDraftLayout {
  const changed = (field: typeof TEXT_LAYOUT_FIELDS[number]) => Object.prototype.hasOwnProperty.call(layout, field) && !Object.is(layout[field], current[field]);
  // Bold and weight say one thing between them.
  const isWeight = (field: string) => field === 'bold' || field === 'fontWeight';
  return Object.fromEntries(TEXT_LAYOUT_FIELDS.filter((field) => changed(field) || (isWeight(field) && (changed('bold') || changed('fontWeight'))))
    .map((field) => [field, layout[field]]));
}

function roundTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Scales every pixel-sized metric on a `TextContent` uniformly by `scale`.
 * Returns `null` if `scale` is invalid or if the layer or any styled run's
 * `fontSize` would leave `[MIN_TEXT_FONT_SIZE, MAX_TEXT_FONT_SIZE]`.
 */
export function scaleTextContentUniformly(text: TextContent, scale: number): TextContent | null {
  if (!Number.isFinite(scale) || scale <= 0) {
    return null;
  }

  const rawFontSize = text.fontSize * scale;
  if (!Number.isFinite(rawFontSize) || rawFontSize < MIN_TEXT_FONT_SIZE || rawFontSize > MAX_TEXT_FONT_SIZE) {
    return null;
  }
  const fontSize = roundTenth(rawFontSize);
  if (fontSize < MIN_TEXT_FONT_SIZE || fontSize > MAX_TEXT_FONT_SIZE) {
    return null;
  }

  const rawLetterSpacing = text.letterSpacing * scale;
  if (!Number.isFinite(rawLetterSpacing)) {
    return null;
  }
  const letterSpacing = clampFiniteNumber(
    rawLetterSpacing,
    text.letterSpacing,
    MIN_TEXT_LETTER_SPACING,
    MAX_TEXT_LETTER_SPACING,
    10,
  );

  let baselineShift = text.baselineShift;
  if (baselineShift !== undefined) {
    const raw = baselineShift * scale;
    if (!Number.isFinite(raw)) return null;
    baselineShift = clampFiniteNumber(raw, baselineShift, -MAX_TEXT_BASELINE_SHIFT_PX, MAX_TEXT_BASELINE_SHIFT_PX, 10);
  }

  let spaceBefore = text.spaceBefore;
  if (spaceBefore !== undefined) {
    const raw = spaceBefore * scale;
    if (!Number.isFinite(raw)) return null;
    spaceBefore = clampFiniteNumber(raw, spaceBefore, 0, MAX_TEXT_PARAGRAPH_METRIC_PX, 10);
  }

  let spaceAfter = text.spaceAfter;
  if (spaceAfter !== undefined) {
    const raw = spaceAfter * scale;
    if (!Number.isFinite(raw)) return null;
    spaceAfter = clampFiniteNumber(raw, spaceAfter, 0, MAX_TEXT_PARAGRAPH_METRIC_PX, 10);
  }

  let firstLineIndent = text.firstLineIndent;
  if (firstLineIndent !== undefined) {
    const raw = firstLineIndent * scale;
    if (!Number.isFinite(raw)) return null;
    firstLineIndent = clampFiniteNumber(raw, firstLineIndent, -MAX_TEXT_PARAGRAPH_METRIC_PX, MAX_TEXT_PARAGRAPH_METRIC_PX, 10);
  }

  let boxWidth = text.boxWidth;
  if (boxWidth !== undefined) {
    const raw = boxWidth * scale;
    if (!Number.isFinite(raw) || raw <= 0) return null;
    boxWidth = Math.max(1, Math.round(raw));
  }

  let boxHeight = text.boxHeight;
  if (boxHeight !== undefined) {
    const raw = boxHeight * scale;
    if (!Number.isFinite(raw) || raw <= 0) return null;
    boxHeight = Math.max(1, Math.round(raw));
  }

  let runs: TextRun[] | undefined;
  if (text.runs) {
    runs = [];
    for (const run of text.runs) {
      let nextStyle = run.style;
      if (run.style.fontSize !== undefined) {
        const raw = run.style.fontSize * scale;
        if (!Number.isFinite(raw) || raw < MIN_TEXT_FONT_SIZE || raw > MAX_TEXT_FONT_SIZE) {
          return null;
        }
        const scaledRunSize = roundTenth(raw);
        if (scaledRunSize < MIN_TEXT_FONT_SIZE || scaledRunSize > MAX_TEXT_FONT_SIZE) {
          return null;
        }
        nextStyle = { ...nextStyle, fontSize: scaledRunSize };
      }
      if (run.style.letterSpacing !== undefined) {
        const raw = run.style.letterSpacing * scale;
        if (!Number.isFinite(raw)) return null;
        nextStyle = {
          ...nextStyle,
          letterSpacing: clampFiniteNumber(raw, run.style.letterSpacing, MIN_TEXT_LETTER_SPACING, MAX_TEXT_LETTER_SPACING, 10),
        };
      }
      if (run.style.baselineShift !== undefined) {
        const raw = run.style.baselineShift * scale;
        if (!Number.isFinite(raw)) return null;
        nextStyle = {
          ...nextStyle,
          baselineShift: clampFiniteNumber(raw, run.style.baselineShift, -MAX_TEXT_BASELINE_SHIFT_PX, MAX_TEXT_BASELINE_SHIFT_PX, 10),
        };
      }
      runs.push(nextStyle === run.style ? run : { ...run, style: nextStyle });
    }
  }

  let paragraphs: TextParagraph[] | undefined;
  if (text.paragraphs) {
    paragraphs = [];
    for (const paragraph of text.paragraphs) {
      let nextStyle = paragraph.style;
      if (paragraph.style.spaceBefore !== undefined) {
        const raw = paragraph.style.spaceBefore * scale;
        if (!Number.isFinite(raw)) return null;
        nextStyle = {
          ...nextStyle,
          spaceBefore: clampFiniteNumber(raw, paragraph.style.spaceBefore, 0, MAX_TEXT_PARAGRAPH_METRIC_PX, 10),
        };
      }
      if (paragraph.style.spaceAfter !== undefined) {
        const raw = paragraph.style.spaceAfter * scale;
        if (!Number.isFinite(raw)) return null;
        nextStyle = {
          ...nextStyle,
          spaceAfter: clampFiniteNumber(raw, paragraph.style.spaceAfter, 0, MAX_TEXT_PARAGRAPH_METRIC_PX, 10),
        };
      }
      if (paragraph.style.firstLineIndent !== undefined) {
        const raw = paragraph.style.firstLineIndent * scale;
        if (!Number.isFinite(raw)) return null;
        nextStyle = {
          ...nextStyle,
          firstLineIndent: clampFiniteNumber(raw, paragraph.style.firstLineIndent, -MAX_TEXT_PARAGRAPH_METRIC_PX, MAX_TEXT_PARAGRAPH_METRIC_PX, 10),
        };
      }
      paragraphs.push(nextStyle === paragraph.style ? paragraph : { ...paragraph, style: nextStyle });
    }
  }

  return {
    ...text,
    fontSize,
    letterSpacing,
    ...(baselineShift !== undefined ? { baselineShift } : {}),
    ...(spaceBefore !== undefined ? { spaceBefore } : {}),
    ...(spaceAfter !== undefined ? { spaceAfter } : {}),
    ...(firstLineIndent !== undefined ? { firstLineIndent } : {}),
    ...(boxWidth !== undefined ? { boxWidth } : {}),
    ...(boxHeight !== undefined ? { boxHeight } : {}),
    ...(runs ? { runs } : {}),
    ...(paragraphs ? { paragraphs } : {}),
    // The path a text runs on is drawn in the same pixels as its letters.
    ...(text.bend?.style === 'path' ? { bend: { ...text.bend, path: vectorPathMapped(text.bend.path, ({ x, y }) => ({ x: x * scale, y: y * scale })) } } : {}),
  };
}

/**
 * Extracts a uniform corner scale and scaled top-left origin when a Free Transform
 * corner drag leaves an unlocked, unwarped text layer proportionally scaled.
 */
export function detectUniformTextCornerScale(
  beforeLayer: Layer,
  beforeCorners: readonly [Point, Point, Point, Point],
  afterCorners: readonly [Point, Point, Point, Point],
): { readonly scale: number; readonly nextOffset: Point } | null {
  if (!beforeLayer.text || beforeLayer.locked || beforeLayer.quad || beforeLayer.hasMask || beforeLayer.clipToBelow) {
    return null;
  }

  const sourceSize = layerSourceSize(beforeLayer);
  if (sourceSize.w <= 0 || sourceSize.h <= 0 || beforeLayer.size.w <= 0 || beforeLayer.size.h <= 0) {
    return null;
  }

  const priorScaleX = beforeLayer.size.w / sourceSize.w;
  const priorScaleY = beforeLayer.size.h / sourceSize.h;
  if (!Number.isFinite(priorScaleX) || !Number.isFinite(priorScaleY) || Math.abs(priorScaleX - priorScaleY) > 1e-3) {
    return null;
  }

  const [b0, b1, , b3] = beforeCorners;
  const bux = b1.x - b0.x;
  const buy = b1.y - b0.y;
  const bvx = b3.x - b0.x;
  const bvy = b3.y - b0.y;
  const buLen = Math.hypot(bux, buy);
  const bvLen = Math.hypot(bvx, bvy);
  if (!(buLen > 1e-6) || !(bvLen > 1e-6)) {
    return null;
  }

  const ux = bux / buLen;
  const uy = buy / buLen;
  const vx = bvx / bvLen;
  const vy = bvy / bvLen;
  const [a0, a1, a2, a3] = afterCorners;
  const topX = a1.x - a0.x;
  const topY = a1.y - a0.y;
  const bottomX = a2.x - a3.x;
  const bottomY = a2.y - a3.y;
  const leftX = a3.x - a0.x;
  const leftY = a3.y - a0.y;
  const rightX = a2.x - a1.x;
  const rightY = a2.y - a1.y;
  const topLen = Math.hypot(topX, topY);
  const leftLen = Math.hypot(leftX, leftY);
  if (!(topLen > 1e-6) || !(leftLen > 1e-6)) {
    return null;
  }
  if (Math.hypot(topX - bottomX, topY - bottomY) > 1e-3 * Math.max(1, topLen)
    || Math.hypot(leftX - rightX, leftY - rightY) > 1e-3 * Math.max(1, leftLen)) {
    return null;
  }

  const dotTop = topX * ux + topY * uy;
  const crossTop = topX * uy - topY * ux;
  const dotLeft = leftX * vx + leftY * vy;
  const crossLeft = leftX * vy - leftY * vx;
  if (dotTop <= 0 || dotLeft <= 0
    || Math.abs(crossTop) > 1e-3 * Math.max(1, topLen)
    || Math.abs(crossLeft) > 1e-3 * Math.max(1, leftLen)) {
    return null;
  }

  const scaleX = dotTop / buLen;
  const scaleY = dotLeft / bvLen;
  if (!Number.isFinite(scaleX) || !Number.isFinite(scaleY) || scaleX <= 0 || scaleY <= 0
    || Math.abs(scaleX - scaleY) > 1e-3 * Math.max(scaleX, scaleY)) {
    return null;
  }

  return {
    scale: (scaleX + scaleY) / 2,
    nextOffset: { x: a0.x, y: a0.y },
  };
}
