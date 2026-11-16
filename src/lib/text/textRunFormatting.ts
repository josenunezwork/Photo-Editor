import { graphemeStarts, MAX_TEXT_RUNS_PER_LAYER, resolveRunStyle, type ResolvedRunStyle, type TextContent, type TextRun, type TextRunStyle } from '@/model/Layer';

export const TEXT_FORMAT_FIELDS = ['fontFamily', 'fontSize', 'bold', 'fontWeight', 'italic', 'fontStretch', 'letterSpacing', 'color'] as const;
export type TextFormatField = typeof TEXT_FORMAT_FIELDS[number];
export type TextFormatPatch = Pick<TextRunStyle, TextFormatField>;
export type TextRunFormatChange = { readonly kind: 'patch'; readonly style: TextFormatPatch } | { readonly kind: 'defaults' };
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

function validPatch(style: TextFormatPatch): boolean {
  return Object.entries(style).every(([key, value]) => {
    switch (key) {
      case 'color': return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
      case 'fontFamily': return typeof value === 'string' && value.trim().length > 0;
      case 'bold': case 'italic': return typeof value === 'boolean';
      case 'fontSize': return typeof value === 'number' && Number.isFinite(value) && value >= 6 && value <= 400;
      case 'fontWeight': return typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 1000;
      case 'fontStretch': return typeof value === 'number' && Number.isFinite(value) && value >= 50 && value <= 200;
      case 'letterSpacing': return typeof value === 'number' && Number.isFinite(value) && value >= -20 && value <= 80;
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

export function summarizeTextFormat(text: TextContent, range: TextFormatRange): TextFormatSummary {
  const styles = partition(text, range).filter(span => span.start >= range.start && span.end <= range.end)
    .map(span => resolveRunStyle(text, span.style));
  const first = styles[0] ?? resolveRunStyle(text, undefined);
  return {
    color: styles.every(style => style.color === first.color) ? first.color : null,
    fontFamily: styles.every(style => style.fontFamily === first.fontFamily) ? first.fontFamily : null,
    fontSize: styles.every(style => style.fontSize === first.fontSize) ? first.fontSize : null,
    bold: styles.every(style => style.fontWeight === first.fontWeight) ? first.fontWeight >= 700 : null,
    fontWeight: styles.every(style => style.fontWeight === first.fontWeight) ? first.fontWeight : null,
    italic: styles.every(style => style.italic === first.italic) ? first.italic : null,
    fontStretch: styles.every(style => style.fontStretch === first.fontStretch) ? first.fontStretch : null,
    letterSpacing: styles.every(style => style.letterSpacing === first.letterSpacing) ? first.letterSpacing : null,
  };
}
