import { graphemeStarts, MAX_TEXT_RUNS_PER_LAYER, resolveRunStyle, type ResolvedRunStyle, type TextContent, type TextRun, type TextRunStyle } from '@/model/Layer';

export const TEXT_FORMAT_FIELDS = ['fontFamily', 'fontSize', 'bold', 'fontWeight', 'italic', 'fontStretch', 'letterSpacing', 'color'] as const;
export type TextFormatField = typeof TEXT_FORMAT_FIELDS[number];
export type TextFormatPatch = Pick<TextRunStyle, TextFormatField>;
export type TextRunFormatChange = { readonly kind: 'patch'; readonly style: TextFormatPatch } | { readonly kind: 'defaults' };
/** The weight from which text counts as bold, the same line a layer's own Bold flag draws. */
const BOLD_WEIGHT = 600;
export interface TextFormatRange { readonly start: number; readonly end: number }
export type TextRunFormatFailure = 'invalid-range' | 'grapheme-unavailable' | 'non-grapheme-boundary' | 'invalid-style' | 'invalid-runs' | 'run-cap-exceeded';
export type TextRunFormatResult = { readonly ok: true; readonly text: TextContent; readonly changed: boolean }
  | { readonly ok: false; readonly reason: TextRunFormatFailure };
export type TextFormatSummary = { readonly [K in TextFormatField]: ResolvedRunStyle[K] | null };

function stylesEqual(left: TextRunStyle, right: TextRunStyle): boolean {
  const keys = Object.keys(left) as (keyof TextRunStyle)[];
  return keys.length === Object.keys(right).length && keys.every(key => left[key] === right[key]);
}

function authoringGraphemeBoundaries(content: string): Set<number> | null {
  // The model's code-point fallback admits imports, but cannot authorize a
  // selected-range edit through a combining sequence or joined emoji.
  if (typeof Intl === 'undefined' || typeof (Intl as unknown as { Segmenter?: unknown }).Segmenter !== 'function') return null;
  try {
    const boundaries = new Set(graphemeStarts(content));
    boundaries.add(content.length);
    return boundaries;
  } catch {
    return null;
  }
}

export function textFormatRangeFailure(content: string, range: TextFormatRange): TextRunFormatFailure | null {
  if (!Number.isInteger(range.start) || !Number.isInteger(range.end)
    || range.start < 0 || range.end > content.length || range.start >= range.end) return 'invalid-range';
  const boundaries = authoringGraphemeBoundaries(content);
  if (!boundaries) return 'grapheme-unavailable';
  return boundaries.has(range.start) && boundaries.has(range.end) ? null : 'non-grapheme-boundary';
}

export const TEXT_FORMAT_LIMITS = { fontSize: [6, 2000], fontStretch: [50, 200], fontWeight: [1, 1000], letterSpacing: [-20, 80] } as const;

function validPatch(style: TextFormatPatch): boolean {
  return Object.entries(style).every(([key, value]) => {
    switch (key) {
      case 'color': return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
      case 'fontFamily': return typeof value === 'string' && value.trim().length > 0;
      case 'bold': case 'italic': return typeof value === 'boolean';
      case 'fontSize': case 'fontWeight': case 'fontStretch': case 'letterSpacing':
        return typeof value === 'number' && Number.isFinite(value) && value >= TEXT_FORMAT_LIMITS[key][0] && value <= TEXT_FORMAT_LIMITS[key][1];
      default: return false;
    }
  });
}

function partition(text: TextContent, range: TextFormatRange): TextRun[] {
  const runs = text.runs ?? [];
  const boundaries = [...new Set([0, text.content.length, range.start, range.end, ...runs.flatMap(run => [run.start, run.end])])].sort((a, b) => a - b);
  let cursor = 0;
  return boundaries.slice(0, -1).map((start, index) => {
    while (cursor < runs.length && runs[cursor].end <= start) cursor += 1;
    const run = runs[cursor];
    return { start, end: boundaries[index + 1], style: run && run.start <= start ? run.style : {} };
  });
}

/** Complete authoring candidates are admitted before the permissive import normalizer can truncate them. */
export function formatTextRuns(text: TextContent, range: TextFormatRange, change: TextRunFormatChange): TextRunFormatResult {
  const failure = textFormatRangeFailure(text.content, range);
  if (failure) return { ok: false, reason: failure };
  if (change.kind !== 'defaults' && (change.kind !== 'patch' || !validPatch(change.style))) return { ok: false, reason: 'invalid-style' };
  const original = text.runs ?? [];
  if (original.length > MAX_TEXT_RUNS_PER_LAYER) return { ok: false, reason: 'run-cap-exceeded' };
  const boundaries = authoringGraphemeBoundaries(text.content);
  if (!boundaries) return { ok: false, reason: 'grapheme-unavailable' };
  if (original.some((run, index) => !Number.isInteger(run.start) || !Number.isInteger(run.end)
    || run.start < (original[index - 1]?.end ?? 0) || run.end <= run.start
    || !boundaries.has(run.start) || !boundaries.has(run.end))) return { ok: false, reason: 'invalid-runs' };
  const result: TextRun[] = [];
  for (const span of partition(text, range)) {
    let style = span.style;
    if (span.start >= range.start && span.end <= range.end) {
      const next = { ...style };
      if (change.kind === 'defaults') {
        for (const key of TEXT_FORMAT_FIELDS) { if (key !== 'color') delete next[key]; }
      } else {
        Object.assign(next, change.style);
        // A deliberate Bold choice must override an inherited numeric weight too.
        if (change.style.bold !== undefined && change.style.fontWeight === undefined) next.fontWeight = change.style.bold ? 700 : 400;
      }
      style = next;
    }
    if (Object.keys(style).length === 0) continue;
    const previous = result[result.length - 1];
    if (previous?.end === span.start && stylesEqual(previous.style, style)) {
      result[result.length - 1] = { start: previous.start, end: span.end, style: previous.style };
    } else result.push({ ...span, style });
  }
  if (result.length > MAX_TEXT_RUNS_PER_LAYER) return { ok: false, reason: 'run-cap-exceeded' };
  const changed = result.length !== original.length || result.some((run, index) => {
    const previous = original[index];
    return !previous || run.start !== previous.start || run.end !== previous.end || !stylesEqual(run.style, previous.style);
  });
  return { ok: true, changed, text: changed ? { ...text, runs: result.length ? result : undefined } : text };
}

/**
 * Each letter's style made from the one it has now, so large and small letters change side by side. Without a range that
 * is the layer's own style, and the same fields wherever letters have their own.
 */
export function formatEachTextRun(text: TextContent, range: TextFormatRange | null, each: (style: ResolvedRunStyle) => TextFormatPatch): TextRunFormatResult {
  let result: TextRunFormatResult = { ok: true, changed: false, text };
  for (const span of partition(text, range ?? { start: 0, end: text.content.length })) {
    if (range && (span.start < range.start || span.end > range.end)) continue;
    const style = Object.fromEntries(Object.entries(each(resolveRunStyle(text, span.style)))
      .filter(([key]) => range || span.style[key as TextFormatField] !== undefined)) as TextFormatPatch;
    if (Object.keys(style).length === 0) continue;
    const next = formatTextRuns(result.text, span, { kind: 'patch', style });
    if (!next.ok) return next;
    result = { ...next, changed: result.changed || next.changed };
  }
  return range ? result : { ok: true, changed: true, text: { ...result.text, ...each(resolveRunStyle(text, undefined)) } };
}

export function summarizeTextFormat(text: TextContent, range: TextFormatRange): TextFormatSummary {
  const styles = partition(text, range).filter(span => span.start >= range.start && span.end <= range.end)
    .map(span => resolveRunStyle(text, span.style));
  const first = styles[0] ?? resolveRunStyle(text, undefined);
  return {
    color: styles.every(style => style.color === first.color) ? first.color : null,
    fontFamily: styles.every(style => style.fontFamily === first.fontFamily) ? first.fontFamily : null,
    fontSize: styles.every(style => style.fontSize === first.fontSize) ? first.fontSize : null,
    bold: styles.every(style => (style.fontWeight >= BOLD_WEIGHT) === (first.fontWeight >= BOLD_WEIGHT)) ? first.fontWeight >= BOLD_WEIGHT : null,
    fontWeight: styles.every(style => style.fontWeight === first.fontWeight) ? first.fontWeight : null,
    italic: styles.every(style => style.italic === first.italic) ? first.italic : null,
    fontStretch: styles.every(style => style.fontStretch === first.fontStretch) ? first.fontStretch : null,
    letterSpacing: styles.every(style => style.letterSpacing === first.letterSpacing) ? first.letterSpacing : null,
  };
}

/**
 * The part of the text a style choice is for, or null when it is for all of it: a bare caret, or everything selected.
 * An end inside a character grows to hold the whole character, so a choice is never refused for where the caret fell.
 */
export function partialTextRange(content: string, selection: TextFormatRange): TextFormatRange | null {
  let start = Math.max(0, Math.min(selection.start, selection.end));
  let end = Math.min(content.length, Math.max(selection.start, selection.end));
  if (start >= end || (start === 0 && end === content.length)) return null;
  const boundaries = [...graphemeStarts(content), content.length];
  start = boundaries.filter(offset => offset <= start).at(-1) ?? 0;
  end = boundaries.find(offset => offset >= end) ?? content.length;
  return start === 0 && end === content.length ? null : { start, end };
}

/** The style shown for a range, or for all of the text without one. A field whose letters differ is null. */
export function textStyleSummary(text: TextContent, range: TextFormatRange | null): TextFormatSummary {
  return summarizeTextFormat(text, range ?? { start: 0, end: text.content.length });
}

/**
 * A style patch for all of the text. Letters styled on their own would keep that style over the layer's, so their
 * overrides of the patched fields go too; `runs` joins the patch only when there was something to clear.
 */
export function wholeTextStyle<Patch extends Partial<TextContent>>(text: TextContent, patch: Patch): Patch & Pick<Partial<TextContent>, 'runs'> {
  const cleared = new Set<keyof TextRunStyle>(TEXT_FORMAT_FIELDS.filter(field => patch[field] !== undefined));
  // Bold and Weight are one property with two controls.
  if (cleared.has('bold') || cleared.has('fontWeight')) { cleared.add('bold'); cleared.add('fontWeight'); }
  if (!text.runs?.some(run => Object.keys(run.style).some(key => cleared.has(key as keyof TextRunStyle)))) return patch;
  const runs = text.runs.flatMap(run => {
    const style = Object.fromEntries(Object.entries(run.style).filter(([key]) => !cleared.has(key as keyof TextRunStyle))) as TextRunStyle;
    return Object.keys(style).length ? [{ ...run, style }] : [];
  });
  return { ...patch, runs: runs.length ? runs : undefined };
}
