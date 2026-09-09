import {
  graphemeStarts,
  MAX_TEXT_PARAGRAPHS_PER_LAYER,
  MAX_TEXT_RUNS_PER_LAYER,
  normalizeTextParagraphs,
  normalizeTextRuns,
  type TextContent,
  type TextParagraph,
  type TextParagraphStyle,
  type TextRun,
  type TextRunStyle,
} from '@/model/Layer';

/** A UTF-16 replacement range in a text layer's current content. */
export interface TextSplice {
  readonly start: number;
  readonly end: number;
  readonly insert: string;
}

export type TextSpliceFailureReason =
  | 'invalid-range'
  | 'non-grapheme-boundary'
  | 'run-cap-exceeded'
  | 'paragraph-cap-exceeded';

export type TextSpliceResult =
  | { readonly ok: true; readonly text: TextContent }
  | { readonly ok: false; readonly reason: TextSpliceFailureReason };

function isGraphemeBoundary(content: string, offset: number): boolean {
  const boundaries = new Set(graphemeStarts(content));
  boundaries.add(content.length);
  return boundaries.has(offset);
}

/**
 * Derives the one canonical splice that takes `currentContent` to `nextContent`
 * for legacy whole-string callers: the longest unchanged UTF-16 prefix followed
 * by the longest non-overlapping unchanged suffix. The inferred replacement is
 * widened until its start and suffix boundary are grapheme boundaries in both
 * strings, so applying it cannot cut either old or inserted text mid-cluster.
 *
 * This is a compatibility bridge, not evidence of user intent. For example,
 * `aaaa` to `aaa` describes a rightmost deletion even when a user deleted an
 * earlier repeated character; exact editing needs ordered input deltas instead.
 */
export function deriveCanonicalTextSplice(currentContent: string, nextContent: string): TextSplice {
  let prefixLength = 0;
  const prefixLimit = Math.min(currentContent.length, nextContent.length);

  while (prefixLength < prefixLimit && currentContent.charCodeAt(prefixLength) === nextContent.charCodeAt(prefixLength)) {
    prefixLength += 1;
  }

  while (prefixLength > 0
    && (!isGraphemeBoundary(currentContent, prefixLength) || !isGraphemeBoundary(nextContent, prefixLength))) {
    prefixLength -= 1;
  }

  let suffixLength = 0;
  const suffixLimit = Math.min(currentContent.length - prefixLength, nextContent.length - prefixLength);

  while (suffixLength < suffixLimit
    && currentContent.charCodeAt(currentContent.length - suffixLength - 1) === nextContent.charCodeAt(nextContent.length - suffixLength - 1)) {
    suffixLength += 1;
  }

  while (suffixLength > 0
    && (!isGraphemeBoundary(currentContent, currentContent.length - suffixLength)
      || !isGraphemeBoundary(nextContent, nextContent.length - suffixLength))) {
    suffixLength -= 1;
  }

  return {
    start: prefixLength,
    end: currentContent.length - suffixLength,
    insert: nextContent.slice(prefixLength, nextContent.length - suffixLength),
  };
}

function copyRunStyle(style: TextRunStyle): TextRunStyle {
  return { ...style };
}

function copyParagraphStyle(style: TextParagraphStyle): TextParagraphStyle {
  return { ...style };
}

function runStylesEqual(a: TextRunStyle, b: TextRunStyle): boolean {
  return a.fontFamily === b.fontFamily
    && a.fontSize === b.fontSize
    && a.color === b.color
    && a.bold === b.bold
    && a.italic === b.italic
    && a.fontWeight === b.fontWeight
    && a.fontStretch === b.fontStretch
    && a.letterSpacing === b.letterSpacing
    && a.baselineShift === b.baselineShift
    && a.underline === b.underline
    && a.strikethrough === b.strikethrough
    && a.caps === b.caps;
}

function paragraphAt(content: string, offset: number): number {
  let paragraph = 0;

  for (let index = 0; index < offset; index += 1) {
    if (content.charCodeAt(index) === 10) {
      paragraph += 1;
    }
  }

  return paragraph;
}

function newlineCount(value: string): number {
  let count = 0;

  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) === 10) {
      count += 1;
    }
  }

  return count;
}

function runAt(runs: readonly TextRun[], offset: number): TextRunStyle | undefined {
  return runs.find((run) => run.start <= offset && offset < run.end)?.style;
}

function precedingGraphemeStart(content: string, offset: number): number | undefined {
  const starts = graphemeStarts(content);
  let previous: number | undefined;

  for (const start of starts) {
    if (start >= offset) {
      return previous;
    }
    previous = start;
  }

  return previous;
}

function insertionStyle(content: string, runs: readonly TextRun[], splice: TextSplice): TextRunStyle | undefined {
  const replacementStartsWithNewline = splice.start < splice.end && content.charCodeAt(splice.start) === 10;

  if (splice.start < splice.end && !replacementStartsWithNewline) {
    return runAt(runs, splice.start);
  }

  // A leading deleted newline has no character style to lend. At a document or
  // empty-paragraph start, neither its own run nor the next paragraph may leak
  // into the replacement; the layer default is the only unambiguous fallback.
  if (replacementStartsWithNewline && (splice.start === 0 || content.charCodeAt(splice.start - 1) === 10)) {
    return undefined;
  }

  const atParagraphStart = splice.start === 0 || content.charCodeAt(splice.start - 1) === 10;
  if (atParagraphStart && splice.start < content.length && content.charCodeAt(splice.start) !== 10) {
    // Undefined is meaningful here: the first character belongs to the layer
    // default, and must not fall back to a styled newline in the prior paragraph.
    return runAt(runs, splice.start);
  }

  const previousStart = precedingGraphemeStart(content, splice.start);
  return previousStart === undefined ? undefined : runAt(runs, previousStart);
}

function normalizeCurrent(text: TextContent): TextContent {
  const runs = normalizeTextRuns(text.content, text.runs);
  const paragraphs = normalizeTextParagraphs(text.content, text.paragraphs);
  const { runs: _runs, paragraphs: _paragraphs, ...base } = text;

  return {
    ...base,
    ...(runs ? { runs } : {}),
    ...(paragraphs ? { paragraphs } : {}),
  };
}

function canonicalizeRuns(candidates: readonly TextRun[]): TextRun[] {
  const sorted = [...candidates].sort((a, b) => a.start - b.start || a.end - b.end);
  const canonical: TextRun[] = [];

  for (const candidate of sorted) {
    const previous = canonical[canonical.length - 1];
    if (previous && previous.end === candidate.start && runStylesEqual(previous.style, candidate.style)) {
      canonical[canonical.length - 1] = { start: previous.start, end: candidate.end, style: previous.style };
    } else {
      canonical.push(candidate);
    }
  }

  return canonical;
}

function rebasedRuns(content: string, runs: readonly TextRun[], splice: TextSplice): TextRun[] {
  const removedLength = splice.end - splice.start;
  const offsetDelta = splice.insert.length - removedLength;
  const candidates: TextRun[] = [];

  for (const run of runs) {
    const leftEnd = Math.min(run.end, splice.start);
    if (run.start < leftEnd) {
      candidates.push({ start: run.start, end: leftEnd, style: copyRunStyle(run.style) });
    }

    const rightStart = Math.max(run.start, splice.end);
    if (rightStart < run.end) {
      candidates.push({ start: rightStart + offsetDelta, end: run.end + offsetDelta, style: copyRunStyle(run.style) });
    }
  }

  const style = insertionStyle(content, runs, splice);
  if (style && splice.insert.length > 0) {
    candidates.push({
      start: splice.start,
      end: splice.start + splice.insert.length,
      style: copyRunStyle(style),
    });
  }

  return canonicalizeRuns(candidates);
}

function outputGraphemesCrossingSeams(content: string, seams: readonly number[]): Array<{ readonly start: number; readonly end: number }> {
  const starts = graphemeStarts(content);
  const ranges: Array<{ readonly start: number; readonly end: number }> = [];

  for (let index = 0; index < starts.length; index += 1) {
    const start = starts[index]!;
    const end = starts[index + 1] ?? content.length;
    if (seams.some((seam) => start < seam && seam < end)) {
      ranges.push({ start, end });
    }
  }

  return ranges;
}

function oldOffsetForOutputOffset(offset: number, splice: TextSplice): number | undefined {
  if (offset < splice.start) {
    return offset;
  }
  if (offset >= splice.start + splice.insert.length) {
    return offset - splice.insert.length + (splice.end - splice.start);
  }
  return undefined;
}

function graphemeStartAt(content: string, offset: number): number {
  let start = 0;

  for (const candidate of graphemeStarts(content)) {
    if (candidate > offset) {
      break;
    }
    start = candidate;
  }

  return start;
}

function styleOwningOutputGrapheme(
  oldContent: string,
  oldRuns: readonly TextRun[],
  outputRange: { readonly start: number; readonly end: number },
  splice: TextSplice,
  fallback: TextRunStyle | undefined,
): TextRunStyle | undefined {
  for (let offset = outputRange.start; offset < outputRange.end; offset += 1) {
    const oldOffset = oldOffsetForOutputOffset(offset, splice);
    if (oldOffset !== undefined) {
      return runAt(oldRuns, graphemeStartAt(oldContent, oldOffset));
    }
  }

  return fallback;
}

function assignOutputGraphemeStyle(
  runs: readonly TextRun[],
  range: { readonly start: number; readonly end: number },
  style: TextRunStyle | undefined,
): TextRun[] {
  const candidates: TextRun[] = [];

  for (const run of runs) {
    if (run.end <= range.start || run.start >= range.end) {
      candidates.push(run);
      continue;
    }
    if (run.start < range.start) {
      candidates.push({ start: run.start, end: range.start, style: run.style });
    }
    if (range.end < run.end) {
      candidates.push({ start: range.end, end: run.end, style: run.style });
    }
  }

  if (style) {
    candidates.push({ start: range.start, end: range.end, style: copyRunStyle(style) });
  }

  return canonicalizeRuns(candidates);
}

function rebasedParagraphs(content: string, paragraphs: readonly TextParagraph[], splice: TextSplice): TextParagraph[] {
  const startParagraph = paragraphAt(content, splice.start);
  const deleted = content.slice(splice.start, splice.end);
  const deletedNewlines = newlineCount(deleted);
  // If the deleted range consumes a newline, the remaining right-hand paragraph
  // joins the left/start paragraph and is structurally touched too.
  const lastTouchedParagraph = deletedNewlines > 0 ? paragraphAt(content, splice.end) : startParagraph;
  const insertedNewlines = newlineCount(splice.insert);
  const paragraphDelta = insertedNewlines - deletedNewlines;
  const startStyle = paragraphs.find((paragraph) => paragraph.index === startParagraph)?.style;
  const candidates: TextParagraph[] = [];

  for (const paragraph of paragraphs) {
    if (paragraph.index < startParagraph) {
      candidates.push({ index: paragraph.index, style: copyParagraphStyle(paragraph.style) });
    } else if (paragraph.index > lastTouchedParagraph) {
      candidates.push({ index: paragraph.index + paragraphDelta, style: copyParagraphStyle(paragraph.style) });
    }
  }

  if (startStyle) {
    for (let index = 0; index <= insertedNewlines; index += 1) {
      candidates.push({ index: startParagraph + index, style: copyParagraphStyle(startStyle) });
    }
  }

  return candidates.sort((a, b) => a.index - b.index);
}

function isValidRange(content: string, splice: TextSplice): boolean {
  return typeof splice.insert === 'string'
    && Number.isInteger(splice.start)
    && Number.isInteger(splice.end)
    && splice.start >= 0
    && splice.start <= splice.end
    && splice.end <= content.length;
}

/**
 * Applies one explicit UTF-16 splice while preserving character and paragraph
 * sidecars. Invalid endpoints are refused rather than snapped: callers own the
 * caret/range that produced the splice and must not edit a different grapheme.
 */
export function applyTextSplice(current: TextContent, splice: TextSplice): TextSpliceResult {
  if (!isValidRange(current.content, splice)) {
    return { ok: false, reason: 'invalid-range' };
  }

  if (!isGraphemeBoundary(current.content, splice.start) || !isGraphemeBoundary(current.content, splice.end)) {
    return { ok: false, reason: 'non-grapheme-boundary' };
  }

  if (splice.start === splice.end && splice.insert.length === 0) {
    return { ok: true, text: current };
  }

  const normalized = normalizeCurrent(current);
  const content = normalized.content.slice(0, splice.start) + splice.insert + normalized.content.slice(splice.end);
  let runs = rebasedRuns(normalized.content, normalized.runs ?? [], splice);
  const fallbackStyle = insertionStyle(normalized.content, normalized.runs ?? [], splice);
  for (const outputRange of outputGraphemesCrossingSeams(content, [splice.start, splice.start + splice.insert.length])) {
    runs = assignOutputGraphemeStyle(
      runs,
      outputRange,
      styleOwningOutputGrapheme(normalized.content, normalized.runs ?? [], outputRange, splice, fallbackStyle),
    );
  }
  if (runs.length > MAX_TEXT_RUNS_PER_LAYER) {
    return { ok: false, reason: 'run-cap-exceeded' };
  }

  const paragraphs = rebasedParagraphs(normalized.content, normalized.paragraphs ?? [], splice);
  if (paragraphs.length > MAX_TEXT_PARAGRAPHS_PER_LAYER) {
    return { ok: false, reason: 'paragraph-cap-exceeded' };
  }

  const normalizedRuns = normalizeTextRuns(content, runs);
  const normalizedParagraphs = normalizeTextParagraphs(content, paragraphs);
  const { runs: _runs, paragraphs: _paragraphs, ...base } = normalized;

  return {
    ok: true,
    text: {
      ...base,
      content,
      ...(normalizedRuns ? { runs: normalizedRuns } : {}),
      ...(normalizedParagraphs ? { paragraphs: normalizedParagraphs } : {}),
    },
  };
}

/** Applies splices in order, returning no partial result when any one fails. */
export function applyTextSplices(current: TextContent, splices: readonly TextSplice[]): TextSpliceResult {
  let result: TextContent = current;

  for (const splice of splices) {
    const applied = applyTextSplice(result, splice);
    if (!applied.ok) {
      return applied;
    }
    result = applied.text;
  }

  return { ok: true, text: result };
}
