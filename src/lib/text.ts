import { graphemeStarts, resolveRunStyle, type ResolvedRunStyle, type TextContent } from '@/model/Layer';

export interface TextLayout {
  effectiveFontSize: number;
  lineHeight: number;
  lines: string[];
  maxLines: number;
  /** x is always the left edge for bounded text; point text preserves its anchor. */
  anchorX: number;
  anchorY: number;
  clipped: boolean;
}

/**
 * One painted span of a line under a single resolved style.
 *
 * A line is cut into fragments at run boundaries, so every fragment can be
 * measured and painted under its own font. A layer with no `runs` always yields
 * exactly one fragment per line whose style is the layer default — which is what
 * makes the pre-CS3a raster reproducible by construction (see `uniform`).
 */
export interface TextFragment {
  /** Source offset, inclusive. */
  readonly start: number;
  /** Source offset, exclusive. Never past the line's `paintEnd`. */
  readonly end: number;
  readonly text: string;
  readonly style: ResolvedRunStyle;
  /** Left offset from the line's own left edge, in px. */
  readonly x: number;
  /** Advance width including this fragment's own tracking. */
  readonly width: number;
}

/** Source-addressable canonical lines shared by rasterization and inline editing. */
export interface TextEditingLine {
  readonly start: number;
  readonly end: number;
  readonly paintEnd: number;
  readonly text: string;
  readonly caretStops: readonly { readonly offset: number; readonly x: number; readonly affinity: 'upstream' | 'downstream' }[];
  /** Painted fragments left to right; always at least one, possibly empty. */
  readonly fragments: readonly TextFragment[];
  /** Total painted advance width, tracking included. */
  readonly width: number;
  /** Top of the line box relative to `anchorY`. */
  readonly top: number;
  /** Vertical advance: `lineHeight × max(fragment font size)`. */
  readonly height: number;
  /** Max ascent over the line's fragments. */
  readonly ascent: number;
  /** Max descent over the line's fragments. */
  readonly descent: number;
  /** Alphabetic baseline relative to `anchorY`: `top + ascent`. */
  readonly baseline: number;
  /**
   * True when every fragment on this line resolves to the same style.
   *
   * This drives the CSS/SVG handoff, which is per line: a uniform line needs no
   * `<span>`/`<tspan>` nesting. It deliberately does **not** drive the paint
   * path — see `TextEditingLayout.uniform` for why that decision is
   * layer-scoped. `.codex/cs3a-rich-text-runs.md` §4.4.
   */
  readonly uniform: boolean;
}

export interface TextEditingLayout extends TextLayout {
  readonly editingLines: readonly TextEditingLine[];
  /**
   * True when *every* painted line is uniform.
   *
   * The uniform/mixed choice is a whole-layer decision, not a per-line one. The
   * two paint paths do not agree: measured on Chromium/Arial, an ascent-derived
   * alphabetic baseline sits `fontSize / 8` below the legacy `'top'` placement
   * (`text.browser.test.ts` records the number). Routing per line would put a
   * line carrying one recoloured character an eighth of an em below its
   * neighbours — changing only a character's *colour* would break the layer's
   * vertical rhythm. So either the whole layer takes the legacy path or the
   * whole layer takes the baseline path, and a run-free layer always takes the
   * legacy one.
   */
  readonly uniform: boolean;
}

type TextMeasure = Pick<CanvasRenderingContext2D, 'measureText'>;

/**
 * Configures the measuring/painting context for one fragment's resolved style.
 *
 * This replaces the pre-CS3a `setFontSize(size: number)` callback. Auto-fit now
 * searches a scale that applies to *every* fragment's size, so a callback that
 * only carries a number cannot describe the state the measurer must be in.
 * Unlike `setFontSize` it is still optional, but omitting it is only correct for
 * a measurer that is genuinely style-independent (a stub); a real canvas context
 * measures whatever font it was last given.
 */
export type TextStyleApplier = (style: ResolvedRunStyle) => void;

/** A contiguous run of `content` that resolves to one style, at one scale. */
interface StyleSegment {
  readonly start: number;
  readonly end: number;
  readonly style: ResolvedRunStyle;
}

/** A wrapped line as source offsets, before any measurement is attached. */
interface LineSpan {
  readonly start: number;
  readonly end: number;
  readonly paintEnd: number;
}

interface LayoutPlan {
  readonly segments: readonly StyleSegment[];
  readonly spans: readonly LineSpan[];
}

/**
 * Which of the two pre-CS3a wrappers a break pass reproduces.
 *
 * `.codex/cs3a-rich-text-runs.md` §4.3 asks for one line breaker and §7 asserts
 * that unifying the two "is behaviour-preserving". Measured, it is not: the two
 * pre-CS3a wrappers disagreed on three points, all of them about a token too
 * wide to fit the box —
 *
 *   1. `wrapTextLines` chopped such a token by code point when it *followed*
 *      other text; `resolveTextEditingLayout` moved it to the next line whole
 *      and let it overflow.
 *   2. When such a token *started* a line, `wrapTextLines` emitted every chunk
 *      and continued from an empty line; the editing wrapper kept the last
 *      chunk open so following words joined it.
 *   3. `wrapTextLines` suppressed a trailing empty line; the editing wrapper
 *      always emitted one.
 *
 * That divergence is load-bearing, not cosmetic. `TextLayout.lines` feeds the
 * auto-fit binary search, so collapsing the two changes the searched font size
 * — on any layer whose text contains a word wider than its box, which is every
 * Studio headline carrying a URL, a hashtag, or a long compound noun
 * (`prepareCandidate.ts` emits `overflow: 'auto-fit'` for all of them). §5.1's
 * byte-identity guarantee outranks §4.3's unification, so the *implementation*
 * is unified — one tokenizer, one measurement contract, one function — while
 * each caller keeps the exact behaviour it had. `src/lib/text.legacyParity.test.ts`
 * pins both modes against the frozen pre-CS3a module.
 *
 * CS3b owns wrapping and should converge these two on data; until it does, the
 * divergence is a recorded pre-existing bug rather than a hidden one.
 */
type BreakMode = 'paint' | 'source';

/**
 * Auto-fit scales every fragment, not just the layer default.
 *
 * A fragment already at the layer's own size takes the searched size *exactly*,
 * rather than `size × (target / base)`, so a run-free layer reproduces the
 * pre-CS3a arithmetic bit for bit instead of within a rounding error.
 */
function scaleRunSize(size: number, base: number, target: number): number {
  if (target === base) {
    return size;
  }

  return size === base ? target : size * (target / base);
}

function scaleStyle(style: ResolvedRunStyle, base: number, target: number): ResolvedRunStyle {
  const fontSize = scaleRunSize(style.fontSize, base, target);

  return fontSize === style.fontSize ? style : { ...style, fontSize };
}

function styleFieldsEqual(a: ResolvedRunStyle, b: ResolvedRunStyle): boolean {
  return a.fontFamily === b.fontFamily && a.fontSize === b.fontSize && a.color === b.color
    && a.bold === b.bold && a.italic === b.italic && a.fontWeight === b.fontWeight
    && a.fontStretch === b.fontStretch && a.letterSpacing === b.letterSpacing;
}

/**
 * Tiles `[0, content.length)` with resolved styles at one scale. Gaps between
 * runs take the layer default, which is the whole string when there are no runs.
 */
function buildStyleSegments(text: TextContent, base: number, target: number): StyleSegment[] {
  const fallback = scaleStyle(resolveRunStyle(text, undefined), base, target);
  const length = text.content.length;
  const runs = text.runs;

  if (!runs || runs.length === 0) {
    return [{ start: 0, end: length, style: fallback }];
  }

  const segments: StyleSegment[] = [];
  let cursor = 0;

  for (const run of runs) {
    const start = Math.max(cursor, Math.min(length, run.start));
    const end = Math.max(start, Math.min(length, run.end));

    if (end <= start) {
      continue;
    }

    if (start > cursor) {
      segments.push({ start: cursor, end: start, style: fallback });
    }

    segments.push({ start, end, style: scaleStyle(resolveRunStyle(text, run.style), base, target) });
    cursor = end;
  }

  if (cursor < length || segments.length === 0) {
    segments.push({ start: cursor, end: length, style: fallback });
  }

  return segments;
}

function styleAt(segments: readonly StyleSegment[], offset: number): ResolvedRunStyle {
  for (const segment of segments) {
    if (offset < segment.end) {
      return segment.style;
    }
  }

  return segments[segments.length - 1]!.style;
}

/**
 * The style segments covering `[start, end)`, clipped to it. An empty span still
 * yields one (empty) segment so that a blank line has a style to be measured and
 * caret-placed under.
 */
function segmentsIn(segments: readonly StyleSegment[], start: number, end: number): StyleSegment[] {
  const result: StyleSegment[] = [];

  for (const segment of segments) {
    if (segment.end <= start) {
      continue;
    }

    if (segment.start >= end) {
      break;
    }

    result.push({ start: Math.max(start, segment.start), end: Math.min(end, segment.end), style: segment.style });
  }

  if (result.length === 0) {
    result.push({ start, end, style: styleAt(segments, start) });
  }

  return result;
}

/**
 * Applying a style to a real canvas costs a font reparse, and the line breaker
 * measures every token. Skipping a redundant apply keeps a single-style layer at
 * one font assignment, exactly as the pre-CS3a renderer had.
 */
function createStyleApplier(applyStyle: TextStyleApplier | undefined): TextStyleApplier {
  let last: ResolvedRunStyle | undefined;

  return (style) => {
    if (!applyStyle || last === style) {
      return;
    }

    last = style;
    applyStyle(style);
  };
}

/**
 * Advance width of the source span `[start, end)` under its own runs.
 *
 * Every string the line breaker measures is a contiguous source span, which is
 * what lets one breaker serve both the single-style and the mixed-metric case:
 * for a run-free layer this is exactly `measureTextLine(measure, slice, spacing)`.
 */
function createSpanMeasure(
  content: string,
  segments: readonly StyleSegment[],
  measure: TextMeasure,
  apply: TextStyleApplier,
): (start: number, end: number) => number {
  return (start, end) => {
    if (end <= start) {
      return 0;
    }

    let total = 0;

    for (const segment of segmentsIn(segments, start, end)) {
      const value = content.slice(segment.start, segment.end);

      if (!value) {
        continue;
      }

      apply(segment.style);
      total += measureTextLine(measure, value, segment.style.letterSpacing);
    }

    return total;
  };
}

/**
 * Greedily chop a token that cannot fit the box on its own, from `from` to
 * `to`, emitting every full chunk and returning where the remainder starts.
 *
 * `granularity` is not a detail: `wrapTextLines` cut by UTF-16 code point and
 * the editing wrapper cut by Unicode grapheme, so a flag or a ZWJ sequence
 * could be split by one and not the other. Each mode keeps its own.
 */
function chopToken(
  content: string,
  from: number,
  to: number,
  width: number,
  measureSpan: (start: number, end: number) => number,
  spans: LineSpan[],
  byGrapheme: boolean,
  all: boolean,
): number {
  let start = from;

  while (start < to && (all || measureSpan(start, to) > width)) {
    const glyphs = graphemesWithOffsets(content.slice(start, to), start, byGrapheme);
    let cut = 1;

    while (cut < glyphs.length && measureSpan(start, glyphs[cut]!.end) <= width) {
      cut += 1;
    }

    const end = glyphs[cut - 1]!.end;
    spans.push({ start, end, paintEnd: end });
    start = end;
  }

  return start;
}

/**
 * The single greedy line breaker, in the two modes its two callers need.
 *
 * Pre-CS3a this logic existed twice: `wrapTextLines` returned `string[]` and fed
 * the auto-fit fit test and the CSS/SVG handoff, while `resolveTextEditingLayout`
 * re-tokenized with its own scanner and produced the lines that were actually
 * painted. Both now come from here; see `BreakMode` for why they still differ in
 * behaviour, and `src/lib/text.legacyParity.test.ts` for the proof that each
 * mode reproduces its predecessor exactly.
 *
 * A line is a rendering fragment, not a normalization boundary: the separator
 * that caused the next word to wrap stays inside `[start, end)` but outside
 * `[start, paintEnd)`, so the fragments still spell the original paragraph while
 * the next painted line cannot acquire an accidental leading space.
 */
function breakLines(content: string, boxWidth: number | undefined, measureSpan: (start: number, end: number) => number, mode: BreakMode): LineSpan[] {
  const spans: LineSpan[] = [];
  const width = boxWidth;
  const paint = mode === 'paint';
  let paragraphStart = 0;

  for (const paragraph of content.split('\n')) {
    const explicitEnd = paragraphStart + paragraph.length;

    if (!width || !Number.isFinite(width) || width <= 0 || !paragraph) {
      spans.push({ start: paragraphStart, end: explicitEnd, paintEnd: explicitEnd });
    } else {
      // Keep whitespace as its own token. Combining it with the preceding word
      // lets a regex engine backtrack to a zero-length `\s*`, which recreates
      // the boundary-loss bug this routine is meant to prevent.
      const tokens = Array.from(paragraph.matchAll(/\s+|\S+/g), (match) => ({
        text: match[0]!,
        start: paragraphStart + match.index!,
        end: paragraphStart + match.index! + match[0]!.length,
      }));
      let current = '';
      let currentStart = paragraphStart;
      let currentEnd = paragraphStart;

      for (const token of tokens) {
        if (current && !/^\s+$/u.test(token.text) && measureSpan(currentStart, token.end) > width) {
          const separator = current.match(/\s+$/u)?.[0] ?? '';
          spans.push({ start: currentStart, end: currentEnd, paintEnd: currentEnd - separator.length });
          // Source mode keeps the token inside the box by chopping it; paint
          // mode lets it overflow and be clipped. Both are pre-CS3a behaviour.
          const rest = paint ? token.start : chopToken(content, token.start, token.end, width, measureSpan, spans, false, false);
          current = content.slice(rest, token.end);
          currentStart = rest;
          currentEnd = token.end;
        } else if (!current && measureSpan(token.start, token.end) > width) {
          // A URL or product name with no whitespace must still stay inside a
          // fixed box.
          if (paint) {
            const glyphs = graphemesWithOffsets(token.text, token.start, true);
            let chunkStart = token.start;
            let chunkEnd = token.start;

            for (const glyph of glyphs) {
              if (chunkEnd > chunkStart && measureSpan(chunkStart, glyph.end) > width) {
                spans.push({ start: chunkStart, end: glyph.start, paintEnd: glyph.start });
                chunkStart = glyph.start;
              }

              chunkEnd = glyph.end;
            }

            current = content.slice(chunkStart, chunkEnd);
            currentStart = chunkStart;
            currentEnd = token.end;
          } else {
            // Source mode emits every chunk — including the last, even when it
            // fits — and resumes from an empty line, so the following word does
            // not join the tail of the chopped token.
            chopToken(content, token.start, token.end, width, measureSpan, spans, false, true);
            current = '';
            currentStart = token.end;
            currentEnd = token.end;
          }
        } else {
          if (!current) {
            currentStart = token.start;
          }

          current += token.text;
          currentEnd = token.end;
        }
      }

      // Source mode suppresses the trailing empty line a fully chopped token
      // leaves behind, unless it would emit nothing at all.
      if (paint || current || spans.length === 0) {
        spans.push({ start: currentStart, end: currentEnd, paintEnd: currentEnd });
      }
    }

    paragraphStart = explicitEnd + 1;
  }

  return spans;
}

/**
 * Clusters of `value`, addressed in the source's own offset space.
 *
 * Segmentation comes from `graphemeStarts` in the model, which is also what
 * `normalizeTextRuns` snaps run boundaries to — so a run boundary is always a
 * boundary this function agrees with.
 */
function graphemesWithOffsets(value: string, start: number, byGrapheme = true): Array<{ value: string; start: number; end: number }> {
  const starts = graphemeStarts(value, byGrapheme);

  return starts.map((from, index) => {
    const to = starts[index + 1] ?? value.length;
    return { value: value.slice(from, to), start: start + from, end: start + to };
  });
}

/**
 * Ascent for baseline placement, in the order the platform makes it available:
 * the font's own box, then the measured ink box, then a 0.8em approximation.
 * The node battery's stubbed `measureText` returns width only, so it always
 * takes the last branch — which is why the mixed-line path is exercised in
 * `text.browser.test.ts` rather than trusted from unit tests.
 *
 * Both box ascents are reported *relative to the context's current
 * `textBaseline`*, so a measurer left on `'top'` reports roughly zero and every
 * mixed line collapses onto the top of its box. Callers passing a real canvas
 * must measure under `'alphabetic'`; `renderTextToPixels` does exactly that and
 * only switches to `'top'` when it paints a uniform line.
 */
function styleAscent(metrics: TextMetrics, style: ResolvedRunStyle): number {
  const box = (metrics as Partial<TextMetrics>).fontBoundingBoxAscent;

  if (typeof box === 'number' && Number.isFinite(box) && box > 0) {
    return box;
  }

  const ink = (metrics as Partial<TextMetrics>).actualBoundingBoxAscent;

  if (typeof ink === 'number' && Number.isFinite(ink) && ink > 0) {
    return ink;
  }

  return Math.max(1, style.fontSize) * 0.8;
}

function styleDescent(metrics: TextMetrics, style: ResolvedRunStyle): number {
  const box = (metrics as Partial<TextMetrics>).fontBoundingBoxDescent;

  if (typeof box === 'number' && Number.isFinite(box) && box > 0) {
    return box;
  }

  const ink = (metrics as Partial<TextMetrics>).actualBoundingBoxDescent;

  if (typeof ink === 'number' && Number.isFinite(ink) && ink > 0) {
    return ink;
  }

  return Math.max(1, style.fontSize) * 0.2;
}

type MutableLine = Omit<TextEditingLine, 'top' | 'baseline'>;

function buildLine(
  content: string,
  span: LineSpan,
  segments: readonly StyleSegment[],
  measure: TextMeasure,
  apply: TextStyleApplier,
  lineHeightMultiplier: number,
): MutableLine {
  const fragments: TextFragment[] = [];
  // Widths counted by grapheme, used only by the caret. `measureTextLine`
  // counts tracking by code point, and the caret has always counted it by
  // grapheme; keeping both preserves each behaviour exactly rather than
  // silently changing one of them here.
  const graphemeWidths: number[] = [];
  let x = 0;
  let ascent = 0;
  let descent = 0;
  let maxFontSize = 0;

  for (const segment of segmentsIn(segments, span.start, span.paintEnd)) {
    const value = content.slice(segment.start, segment.end);
    apply(segment.style);
    const metrics = measure.measureText(value);
    const width = value ? metrics.width + Array.from(value).length * segment.style.letterSpacing : 0;
    fragments.push({ start: segment.start, end: segment.end, text: value, style: segment.style, x, width });
    graphemeWidths.push(value ? metrics.width + graphemesWithOffsets(value, 0).length * segment.style.letterSpacing : 0);
    x += width;
    ascent = Math.max(ascent, styleAscent(metrics, segment.style));
    descent = Math.max(descent, styleDescent(metrics, segment.style));
    maxFontSize = Math.max(maxFontSize, segment.style.fontSize);
  }

  const stops: Array<{ offset: number; x: number; affinity: 'upstream' | 'downstream' }> = [{ offset: span.start, x: 0, affinity: 'downstream' }];

  // Caret x is a running sum of per-fragment prefix advances. Measuring the
  // whole line prefix under one font — what this did before runs existed — is
  // wrong the instant a prefix crosses a style boundary, and it takes caret
  // placement, click-to-position, arrow motion and selection rects with it.
  let base = 0;

  for (const [index, fragment] of fragments.entries()) {
    apply(fragment.style);
    let glyphIndex = 0;

    for (const glyph of graphemesWithOffsets(fragment.text, fragment.start)) {
      glyphIndex += 1;
      stops.push({
        offset: glyph.end,
        x: base + measure.measureText(fragment.text.slice(0, glyph.end - fragment.start)).width + glyphIndex * fragment.style.letterSpacing,
        affinity: 'upstream',
      });
    }

    base += graphemeWidths[index]!;
  }

  for (let offset = span.paintEnd; offset <= span.end; offset += 1) if (stops[stops.length - 1]?.offset !== offset) stops.push({ offset, x: stops[stops.length - 1]?.x ?? 0, affinity: 'upstream' });

  const first = fragments[0]!;

  return {
    start: span.start,
    end: span.end,
    paintEnd: span.paintEnd,
    text: content.slice(span.start, span.paintEnd),
    caretStops: stops,
    fragments,
    width: x,
    height: maxFontSize * lineHeightMultiplier,
    ascent,
    descent,
    uniform: fragments.every((fragment) => styleFieldsEqual(fragment.style, first.style)),
  };
}

function spanMaxFontSize(segments: readonly StyleSegment[], span: LineSpan): number {
  let max = 0;

  for (const segment of segmentsIn(segments, span.start, span.paintEnd)) {
    max = Math.max(max, segment.style.fontSize);
  }

  return max;
}

/**
 * Total stack height of a candidate plan.
 *
 * When every line resolves to the searched size — always true for a run-free
 * layer — this is literally the pre-CS3a expression
 * `lines.length * candidate * lineHeightMultiplier`, in that association, so the
 * auto-fit search takes the same branch at the same boundary. Mixed plans fall
 * back to summing per-line advances, which is the only correct answer once lines
 * have different heights.
 */
function planHeight(plan: LayoutPlan, candidate: number, lineHeightMultiplier: number): number {
  const sizes = plan.spans.map((span) => spanMaxFontSize(plan.segments, span));

  if (sizes.every((size) => size === candidate)) {
    return sizes.length * candidate * lineHeightMultiplier;
  }

  return sizes.reduce((total, size) => total + size * lineHeightMultiplier, 0);
}

function computeLayout(text: TextContent, measure: TextMeasure, applyStyle: TextStyleApplier | undefined): TextEditingLayout {
  const content = text.content;
  const lineHeightMultiplier = text.lineHeight || 1.25;
  const base = Number.isFinite(text.fontSize) ? text.fontSize : 48;

  const plan = (target: number, mode: BreakMode): LayoutPlan => {
    const segments = buildStyleSegments(text, base, target);
    const apply = createStyleApplier(applyStyle);
    return { segments, spans: breakLines(content, text.boxWidth, createSpanMeasure(content, segments, measure, apply), mode) };
  };

  let effectiveFontSize = base;
  // The fit search reads the source wrapper, exactly as `resolveTextLayout` did
  // before CS3a. Measuring it with the paint wrapper instead changes the chosen
  // size on any layer holding a word wider than its box.
  let current = plan(base, 'source');

  if (text.overflow === 'auto-fit' && text.boxWidth && text.boxHeight) {
    let low = 6;
    let high = Math.max(low, Math.floor(base));
    let best = low;

    while (low <= high) {
      const candidate = Math.floor((low + high) / 2);

      if (planHeight(plan(candidate, 'source'), candidate, lineHeightMultiplier) <= text.boxHeight) {
        best = candidate;
        low = candidate + 1;
      } else {
        high = candidate - 1;
      }
    }

    effectiveFontSize = best;
    current = plan(best, 'source');
  }

  const lineHeight = effectiveFontSize * lineHeightMultiplier;
  const apply = createStyleApplier(applyStyle);
  const painted = plan(effectiveFontSize, 'paint');
  const measured = painted.spans.map((span) => buildLine(content, span, painted.segments, measure, apply, lineHeightMultiplier));
  // A stack whose lines all advance by the document line height keeps the exact
  // `index * lineHeight` arithmetic rather than a running sum, so no accumulated
  // rounding can move a single-style layer's baselines.
  const uniformHeights = measured.every((line) => line.height === lineHeight);
  const editingLines: TextEditingLine[] = [];
  let top = 0;

  for (const [index, line] of measured.entries()) {
    const lineTop = uniformHeights ? index * lineHeight : top;
    editingLines.push({ ...line, top: lineTop, baseline: lineTop + line.ascent });
    top = lineTop + line.height;
  }

  // `lines.length`, not `editingLines.length`: the pre-CS3a expression counted
  // the source wrapper's lines here too.
  let maxLines = current.spans.length;

  if (text.boxHeight && text.overflow !== 'visible') {
    if (uniformHeights) {
      maxLines = Math.max(1, Math.floor(text.boxHeight / lineHeight));
    } else {
      let fits = 0;
      while (fits < editingLines.length && editingLines[fits]!.top + editingLines[fits]!.height <= text.boxHeight) fits += 1;
      maxLines = Math.max(1, fits);
    }
  }

  return {
    effectiveFontSize,
    lineHeight,
    lines: current.spans.map((span) => content.slice(span.start, span.end)),
    maxLines,
    anchorX: text.boxWidth
      ? text.x + (text.align === 'center' ? text.boxWidth / 2 : text.align === 'right' ? text.boxWidth : 0)
      : text.x,
    anchorY: text.y,
    clipped: Boolean(text.boxWidth && text.boxHeight && text.overflow !== 'visible'),
    editingLines,
    uniform: editingLines.every((line) => line.uniform),
  };
}

/**
 * The canonical source-indexed layout; eager because raster pixels require it too.
 *
 * This is the single entry point. The pre-CS3a module also exported
 * `resolveTextLayout` (the same object without `editingLines`) and
 * `wrapTextLines` (`TextLayout.lines` as plain strings); both lost their last
 * production consumer when the CSS/SVG handoff moved to fragments, and
 * `src/lib/text.ts` sits on the install path, so they were removed rather than
 * shipped for tests to call. `text.legacyParity.test.ts` reaches the same values
 * through `lines` and through this object minus its two new keys.
 */
export function resolveTextEditingLayout(text: TextContent, measure: TextMeasure, applyStyle?: TextStyleApplier): TextEditingLayout {
  return computeLayout(text, measure, applyStyle);
}

/** Shared bounded-text anchor calculation for pixels, inline editing, CSS and SVG. */
export function textLayoutAnchor(text: TextContent): { x: number; y: number } {
  return {
    x: text.boxWidth ? text.x + (text.align === 'center' ? text.boxWidth / 2 : text.align === 'right' ? text.boxWidth : 0) : text.x,
    y: text.y,
  };
}

/** Canvas `font` shorthand for one resolved style — the one place it is spelled. */
export function fragmentFontShorthand(style: ResolvedRunStyle): string {
  return (style.italic ? 'italic' : 'normal') + ' ' + Math.round(style.fontWeight).toString() + ' ' + Math.max(1, style.fontSize).toString() + 'px ' + style.fontFamily;
}

/**
 * Render a text layer's content to straight-alpha sRGB RGBA pixels (doc-sized), via canvas2d.
 * The result is uploaded to the layer texture (the editor treats paint/place bytes as sRGB on import).
 *
 * Canvas 2D here is a source-pixel producer, not layer compositing — the same
 * class as `renderVectorToPixels`. `AGENTS.md` bans canvas2d for compositing and
 * filters, which this is not.
 */
export function renderTextToPixels(text: TextContent, width: number, height: number): Uint8Array {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext('2d');

  if (!ctx) {
    return new Uint8Array(canvas.width * canvas.height * 4);
  }

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = text.color;
  // Layout measures first and paints second. Ascent metrics are baseline-relative,
  // so the measuring pass must sit on the alphabetic baseline; the uniform paint
  // path restores `'top'` per line, which is what keeps its output unchanged.
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = text.align;

  // Applying a style costs a font reparse, and `applyStyle` is called once per
  // measured span *and* once per painted fragment. Memoizing by the strings
  // actually assigned keeps a single-style layer at one assignment, as the
  // pre-CS3a renderer had — and keeps `fontStretch` from re-emitting its
  // console warning once per fragment.
  //
  // That warning is real and pre-existing: `CanvasFontStretch` is a keyword
  // enum (`condensed`, `expanded`, …), so a percentage string is rejected and
  // ignored. Per-run `fontStretch` therefore reaches the CSS/SVG handoff, where
  // `font-stretch: 87%` is valid, but not the raster — exactly as it did at
  // layer level before CS3a. Mapping percentages onto the nearest keyword would
  // change the pixels of every existing stretched layer, so it is a CS3b
  // decision, not a silent one taken here.
  let lastFont = '';
  let lastStretch = '';
  const applyStyle: TextStyleApplier = (style) => {
    const font = fragmentFontShorthand(style);

    if (font !== lastFont) {
      lastFont = font;
      ctx.font = font;
    }

    if ('fontStretch' in ctx) {
      const stretch = style.fontStretch.toString() + '%';

      if (stretch !== lastStretch) {
        lastStretch = stretch;
        (ctx as unknown as { fontStretch: string }).fontStretch = stretch;
      }
    }
  };

  if ((text.overflow === 'clip' || text.overflow === 'auto-fit') && text.boxWidth && text.boxHeight) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(text.x, text.y, text.boxWidth, text.boxHeight);
    ctx.clip();
  }

  const layout = resolveTextEditingLayout(text, ctx, applyStyle);

  for (const line of layout.editingLines.slice(0, layout.maxLines)) {
    if (layout.uniform) {
      // The pre-CS3a path, unchanged: one font, one fill, `textBaseline = 'top'`
      // and the anchor advanced by whole line heights. A layer with no runs can
      // only ever take this branch, which is what makes the migration contract
      // structural instead of empirical.
      const style = line.fragments[0]!.style;
      applyStyle(style);
      ctx.fillStyle = style.color;
      ctx.textBaseline = 'top';
      ctx.textAlign = text.align;
      drawTextLine(ctx, line.text, layout.anchorX, layout.anchorY + line.top, text.align, style.letterSpacing);
      continue;
    }

    // Mixed metrics on one line have to share an alphabetic baseline; 'top'
    // would stagger differently-sized runs by their own em boxes.
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    const baselineY = layout.anchorY + line.baseline;
    let cursor = layout.anchorX - (text.align === 'center' ? line.width / 2 : text.align === 'right' ? line.width : 0);

    for (const fragment of line.fragments) {
      applyStyle(fragment.style);
      ctx.fillStyle = fragment.style.color;
      drawFragment(ctx, fragment.text, cursor, baselineY, fragment.style.letterSpacing);
      cursor += fragment.width;
    }
  }

  if ((text.overflow === 'clip' || text.overflow === 'auto-fit') && text.boxWidth && text.boxHeight) ctx.restore();

  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  return new Uint8Array(data.buffer.slice(0));
}

export function measureTextLine(ctx: TextMeasure, line: string, letterSpacing: number): number {
  const glyphs = Array.from(line);

  if (glyphs.length === 0) {
    return 0;
  }

  return ctx.measureText(line).width + glyphs.length * letterSpacing;
}

/**
 * Paint one fragment starting at `x`, left to right.
 *
 * The caller owns alignment and has already set `ctx.textAlign = 'left'`, so
 * both the native-tracking fast path and the per-glyph fallback advance from the
 * same cursor. Giving them different cursor logic is how tracked mixed-style
 * text drifts between browser engines.
 */
function drawFragment(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, letterSpacing: number): void {
  if (!value) {
    return;
  }

  if (letterSpacing === 0) {
    ctx.fillText(value, x, y);
    return;
  }

  const tracked = ctx as unknown as { letterSpacing?: string };

  if (typeof tracked.letterSpacing === 'string') {
    const previous = tracked.letterSpacing;
    tracked.letterSpacing = letterSpacing.toString() + 'px';
    ctx.fillText(value, x, y);
    tracked.letterSpacing = previous;
    return;
  }

  const glyphs = Array.from(value);
  let cursor = x;

  for (let index = 0; index < glyphs.length; index += 1) {
    ctx.fillText(glyphs[index]!, cursor, y);
    cursor = x + ctx.measureText(glyphs.slice(0, index + 1).join('')).width + (index + 1) * letterSpacing;
  }
}

function drawTextLine(
  ctx: CanvasRenderingContext2D,
  line: string,
  x: number,
  y: number,
  align: TextContent['align'],
  letterSpacing: number,
): void {
  if (letterSpacing === 0) {
    ctx.fillText(line, x, y);
    return;
  }

  // Modern canvas exposes native tracking.  It shapes and paints one run,
  // exactly like the source-size editor contract, rather than losing kerning
  // by issuing one fillText call per grapheme.
  const tracked = ctx as unknown as { letterSpacing?: string };
  if (typeof tracked.letterSpacing === 'string') {
    const previous = tracked.letterSpacing;
    tracked.letterSpacing = letterSpacing.toString() + 'px';
    ctx.fillText(line, x, y);
    tracked.letterSpacing = previous;
    return;
  }

  const glyphs = Array.from(line);

  if (glyphs.length === 0) {
    return;
  }

  const width = measureTextLine(ctx, line, letterSpacing);
  let cursor = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x;
  const priorAlign = ctx.textAlign;
  ctx.textAlign = 'left';

  for (let index = 0; index < glyphs.length; index += 1) {
    const glyph = glyphs[index]!;
    ctx.fillText(glyph, cursor, y);
    cursor = (align === 'center' ? x - width / 2 : align === 'right' ? x - width : x)
      + ctx.measureText(glyphs.slice(0, index + 1).join('')).width + (index + 1) * letterSpacing;
  }
  ctx.textAlign = priorAlign;
}
