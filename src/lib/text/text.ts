import {
  graphemeStarts,
  paragraphStyleAt,
  resolveParagraphStyle,
  resolveRunStyle,
  textCarriesRunDecoration,
  type ResolvedParagraphStyle,
  type ResolvedRunStyle,
  type TextAlign,
  type TextCaps,
  type TextContent,
} from '@/model/Layer';
import { activeTextBend, paintTextOnBend, RTL_LETTER } from './textBend';

/**
 * Canvas 2D has no `justify`. Justification is performed by this module — the
 * slack is distributed into the line's word gaps and unstretched lines anchor
 * to their reading-start edge (`left` for LTR, `right` for RTL) — so every
 * `ctx.textAlign` assignment goes through here rather than handing the word
 * "justify" to something that will ignore it.
 */
export function canvasTextAlign(align: TextAlign, rightToLeft = false): 'left' | 'center' | 'right' {
  return align === 'justify' ? (rightToLeft ? 'right' : 'left') : align;
}

/**
 * First-strong direction for one paragraph (the rule of `dir="auto"`): true
 * when its first letter is Hebrew or Arabic (or another RTL script), skipping
 * digits, spaces and punctuation. Worked out on demand, never stored.
 */
export function paragraphRunsRightToLeft(paragraph: string): boolean {
  const first = /\p{L}/u.exec(paragraph)?.[0];
  return first !== undefined && RTL_LETTER.test(first);
}

/**
 * The string actually painted for a source span under its resolved caps.
 *
 * `toUpperCase`, deliberately not `toLocaleUpperCase`: a document's pixels must
 * not depend on the reader's locale. The transform is applied in the *measurer*
 * as well as the painter — measuring lowercase and painting uppercase would wrap
 * short and clip, which is a layout that reports success about text it broke.
 */
function displayValue(value: string, caps: TextCaps): string {
  return caps === 'all' && value ? value.toUpperCase() : value;
}

/**
 * Underline/strikethrough geometry, as fractions of the fragment's own em.
 *
 * Canvas 2D exposes no underline position or thickness (`TextMetrics` carries
 * neither), so these are named approximations of typical Latin font metrics
 * rather than measured values — stated once here instead of sprinkled through
 * the paint loop. `text.browser.test.ts` is where they can be checked against a
 * real engine; node cannot settle them.
 */
const UNDERLINE_OFFSET_EM = 0.12;
const DECORATION_THICKNESS_EM = 0.06;
/** Struck through roughly half the x-height above the baseline. */
const STRIKETHROUGH_OFFSET_EM = 0.28;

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
  /**
   * The string this fragment *paints*, which is `content.slice(start, end)`
   * transformed by the resolved caps — identical to the source for every
   * document written before DT6a, and not the same string once `caps: 'all'` is
   * in play. Consumers that need the author's characters (the CSS/SVG handoff)
   * must slice `content` themselves rather than read this.
   */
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
  /** Painted fragments in logical order (ascending `x` on LTR lines, mirrored descending `x` on RTL lines); always at least one, possibly empty. */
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
   * layer-scoped.
   */
  readonly uniform: boolean;
  /** Ordinal of the `'\n'`-delimited paragraph this line belongs to. */
  readonly paragraph: number;
  /** Resolved alignment of that paragraph. */
  readonly align: TextAlign;
  /**
   * First-line indent actually applied to this line: nonzero only on a
   * paragraph's first line and only under a `left`/`justify` alignment, because
   * an indent is a left-edge concept.
   */
  readonly indent: number;
  /** Absolute x of this line's painted left edge. */
  readonly left: number;
  /** Absolute x to pass to `fillText` under `canvasTextAlign(align)`. */
  readonly anchorX: number;
  /**
   * True when this line actually had word space distributed into it — not
   * "its paragraph asks for justify". A justified paragraph's last line, and any
   * line with no interior gap or no slack, is false.
   */
  readonly justified: boolean;
  /** True when this line's paragraph runs right to left by its first letter. */
  readonly rightToLeft: boolean;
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
  /**
   * True when the whole layer may take the pre-CS3a single-`fillText` paint path.
   *
   * Kept separate from `uniform`, which keeps meaning "every fragment on every
   * line resolves to one style" and is what the CSS/SVG handoff branches on.
   * A uniform layer still cannot take that path once it carries a decoration
   * (there is nowhere to put a `fillRect` rule), a baseline shift, or a
   * justified line (one `fillText` call draws a whole line and has nowhere to
   * put the distributed space). A layer with none of those — every document
   * written before DT6a — is `legacy` exactly when it is `uniform`.
   */
  readonly legacy: boolean;
}

type TextMeasure = Pick<CanvasRenderingContext2D, 'measureText'>;
type TextCanvas = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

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
  /** Ordinal of the `'\n'`-delimited paragraph this line came out of. */
  readonly paragraph: number;
}

interface LayoutPlan {
  readonly segments: readonly StyleSegment[];
  readonly spans: readonly LineSpan[];
}

/**
 * Which of the two pre-CS3a wrappers a break pass reproduces.
 *
 * One line breaker for both was meant to change nothing a person sees. Measured,
 * it does: the two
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
 * (`prepareCandidate.ts` emits `overflow: 'auto-fit'` for all of them). An old
 * document rendering byte for byte as before outranks one behaviour, so the *implementation*
 * is unified — one tokenizer, one measurement contract, one function — while
 * each caller keeps the exact behaviour it had in the pre-CS3a module.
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
    && a.fontStretch === b.fontStretch && a.letterSpacing === b.letterSpacing
    // A run that differs only by underline is a different style: merging it into
    // its neighbour would draw the rule under both.
    && a.baselineShift === b.baselineShift && a.underline === b.underline
    && a.strikethrough === b.strikethrough && a.caps === b.caps;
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
      const value = displayValue(content.slice(segment.start, segment.end), segment.style.caps);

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
  widthAt: () => number,
  measureSpan: (start: number, end: number) => number,
  spans: LineSpan[],
  paragraph: number,
  byGrapheme: boolean,
  all: boolean,
): number {
  let start = from;

  // `widthAt` is re-read after every push because a paragraph's first line may
  // be indented and therefore narrower (or, hanging, wider) than the rest.
  while (start < to && (all || measureSpan(start, to) > widthAt())) {
    const width = widthAt();
    const glyphs = graphemesWithOffsets(content.slice(start, to), start, byGrapheme);
    let cut = 1;

    while (cut < glyphs.length && measureSpan(start, glyphs[cut]!.end) <= width) {
      cut += 1;
    }

    const end = glyphs[cut - 1]!.end;
    spans.push({ start, end, paintEnd: end, paragraph });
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
 * behaviour; each mode reproduces its predecessor exactly.
 *
 * A line is a rendering fragment, not a normalization boundary: the separator
 * that caused the next word to wrap stays inside `[start, end)` but outside
 * `[start, paintEnd)`, so the fragments still spell the original paragraph while
 * the next painted line cannot acquire an accidental leading space.
 */
function breakLines(
  content: string,
  boxWidth: number | undefined,
  measureSpan: (start: number, end: number) => number,
  mode: BreakMode,
  indentOf: (ordinal: number) => number,
): LineSpan[] {
  const spans: LineSpan[] = [];
  const box = boxWidth;
  const paint = mode === 'paint';
  let paragraphStart = 0;
  let ordinal = -1;

  for (const paragraph of content.split('\n')) {
    ordinal += 1;
    const explicitEnd = paragraphStart + paragraph.length;
    const indent = indentOf(ordinal);
    const emitted = spans.length;
    /**
     * The wrap width of the line currently being filled. A first-line indent
     * moves the paragraph's opening left edge, so it narrows that line's
     * available width by exactly the indent — and a hanging (negative) indent
     * widens it, which is what a hanging indent is. Every document written
     * before DT6a has `indent === 0`, where this is identically `box`.
     *
     * Floored at 1px: an indent at or beyond the box width leaves no room for a
     * glyph and the greedy chopper would not terminate. That is a degenerate
     * *layout* produced by two individually valid values, not malformed input,
     * so it is bounded here rather than refused at the parser.
     */
    const width = box && Number.isFinite(box) && box > 0 ? box : undefined;
    const widthAt = (): number => (spans.length === emitted && indent !== 0 ? Math.max(1, width! - indent) : width!);

    if (!width || !paragraph) {
      spans.push({ start: paragraphStart, end: explicitEnd, paintEnd: explicitEnd, paragraph: ordinal });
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
        if (current && !/^\s+$/u.test(token.text) && measureSpan(currentStart, token.end) > widthAt()) {
          const separator = current.match(/\s+$/u)?.[0] ?? '';
          spans.push({ start: currentStart, end: currentEnd, paintEnd: currentEnd - separator.length, paragraph: ordinal });
          // Source mode keeps the token inside the box by chopping it; paint
          // mode lets it overflow and be clipped. Both are pre-CS3a behaviour.
          const rest = paint ? token.start : chopToken(content, token.start, token.end, widthAt, measureSpan, spans, ordinal, false, false);
          current = content.slice(rest, token.end);
          currentStart = rest;
          currentEnd = token.end;
        } else if (!current && measureSpan(token.start, token.end) > widthAt()) {
          // A URL or product name with no whitespace must still stay inside a
          // fixed box.
          if (paint) {
            const glyphs = graphemesWithOffsets(token.text, token.start, true);
            let chunkStart = token.start;
            let chunkEnd = token.start;

            for (const glyph of glyphs) {
              if (chunkEnd > chunkStart && measureSpan(chunkStart, glyph.end) > widthAt()) {
                spans.push({ start: chunkStart, end: glyph.start, paintEnd: glyph.start, paragraph: ordinal });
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
            chopToken(content, token.start, token.end, widthAt, measureSpan, spans, ordinal, false, true);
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
        spans.push({ start: currentStart, end: currentEnd, paintEnd: currentEnd, paragraph: ordinal });
      }
    }

    paragraphStart = explicitEnd + 1;
  }

  return spans;
}

const WHITESPACE = /\s/u;

/**
 * End offsets of the whitespace runs strictly *interior* to a painted line —
 * the gaps justification distributes slack into.
 *
 * Leading and trailing whitespace is excluded: stretching those would move the
 * line's own edges rather than spread its words, which is not justification.
 */
function justifyGapEnds(content: string, span: LineSpan): number[] {
  const ends: number[] = [];
  let index = span.start;

  while (index < span.paintEnd) {
    if (!WHITESPACE.test(content.charAt(index))) {
      index += 1;
      continue;
    }

    const from = index;

    while (index < span.paintEnd && WHITESPACE.test(content.charAt(index))) {
      index += 1;
    }

    if (from > span.start && index < span.paintEnd) {
      ends.push(index);
    }
  }

  return ends;
}

/** How many gap ends sit at or before `offset` — the number of stretches already passed. */
function gapsPassed(gapEnds: readonly number[], offset: number): number {
  let count = 0;

  while (count < gapEnds.length && gapEnds[count]! <= offset) {
    count += 1;
  }

  return count;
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

type MutableLine = Omit<TextEditingLine, 'top' | 'baseline' | 'paragraph' | 'align' | 'indent' | 'left' | 'anchorX' | 'justified' | 'rightToLeft'>;

/**
 * Cuts style segments at additional source offsets.
 *
 * Justification needs a fragment boundary at the end of every interior
 * whitespace run, so that after measurement each fragment can be shifted by the
 * slack credited to the gaps before it. With no cuts this returns its input, so
 * every unjustified line is fragmented exactly as it was before DT6a.
 */
function splitSegmentsAt(segments: readonly StyleSegment[], cuts: readonly number[]): readonly StyleSegment[] {
  if (cuts.length === 0) {
    return segments;
  }

  const result: StyleSegment[] = [];

  for (const segment of segments) {
    let start = segment.start;

    for (const cut of cuts) {
      if (cut > start && cut < segment.end) {
        result.push({ start, end: cut, style: segment.style });
        start = cut;
      }
    }

    result.push({ start, end: segment.end, style: segment.style });
  }

  return result;
}

function buildLine(
  content: string,
  span: LineSpan,
  segments: readonly StyleSegment[],
  measure: TextMeasure,
  apply: TextStyleApplier,
  lineHeightMultiplier: number,
  cuts: readonly number[] = [],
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

  for (const segment of splitSegmentsAt(segmentsIn(segments, span.start, span.paintEnd), cuts)) {
    const value = displayValue(content.slice(segment.start, segment.end), segment.style.caps);
    apply(segment.style);
    const metrics = measure.measureText(value);
    const width = value ? metrics.width + Array.from(value).length * segment.style.letterSpacing : 0;
    fragments.push({ start: segment.start, end: segment.end, text: value, style: segment.style, x, width });
    graphemeWidths.push(value ? metrics.width + graphemesWithOffsets(value, 0).length * segment.style.letterSpacing : 0);
    x += width;
    // A raised run makes its line taller instead of being clipped by a box
    // measured without it; a lowered one deepens the descent the same way.
    ascent = Math.max(ascent, styleAscent(metrics, segment.style) + segment.style.baselineShift);
    descent = Math.max(descent, styleDescent(metrics, segment.style) - segment.style.baselineShift);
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
    // Stops are walked over the *source* graphemes and measured over the
    // *transformed* prefix. Iterating the painted string instead would put the
    // stop at a painted offset, and a case mapping that changes length
    // (`ß` → `SS`) would then hand the caret an offset that does not exist in
    // the document.
    const source = content.slice(fragment.start, fragment.end);
    let glyphIndex = 0;

    for (const glyph of graphemesWithOffsets(source, fragment.start)) {
      glyphIndex += 1;
      stops.push({
        offset: glyph.end,
        x: base + measure.measureText(displayValue(source.slice(0, glyph.end - fragment.start), fragment.style.caps)).width + glyphIndex * fragment.style.letterSpacing,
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
 *
 * Paragraph spacing is **added to the searched height**. Omitting it would let
 * the binary search report a font size that "fits" a box the spaced text
 * overflows — a number claiming success about text it broke, which is the defect
 * class this lane exists to delete. Spacing is absolute px and deliberately does
 * not scale with the fitted size; it is a document distance, not a glyph one.
 */
function planHeight(
  plan: LayoutPlan,
  candidate: number,
  lineHeightMultiplier: number,
  spacingFor: (ordinal: number) => ResolvedParagraphStyle,
): number {
  const sizes = plan.spans.map((span) => spanMaxFontSize(plan.segments, span));
  const spacing = paragraphSpacingTotal(plan.spans, spacingFor);

  if (sizes.every((size) => size === candidate)) {
    return sizes.length * candidate * lineHeightMultiplier + spacing;
  }

  return sizes.reduce((total, size) => total + size * lineHeightMultiplier, 0) + spacing;
}

/** Total vertical px paragraph spacing contributes to a stack of spans. */
function paragraphSpacingTotal(
  spans: readonly LineSpan[],
  spacingFor: (ordinal: number) => ResolvedParagraphStyle,
): number {
  let total = 0;

  for (const [index, span] of spans.entries()) {
    if (index === 0 || spans[index - 1]!.paragraph !== span.paragraph) {
      total += spacingFor(span.paragraph).spaceBefore;
    }

    if (index === spans.length - 1 || spans[index + 1]!.paragraph !== span.paragraph) {
      total += spacingFor(span.paragraph).spaceAfter;
    }
  }

  return total;
}

/**
 * Absolute left edge and `fillText` anchor for one line.
 *
 * For every alignment already shipped this reproduces the pre-DT6a pair exactly:
 * `anchorX` comes out as `text.x + boxWidth/2` under `center` and
 * `text.x + boxWidth` under `right`, which is what `TextLayout.anchorX` has
 * always been, and `left` as `anchorX - width/2` / `anchorX - width`, which is
 * what the mixed paint path has always computed.
 */
function lineAnchor(text: TextContent, align: TextAlign, indent: number, width: number, rightToLeft = false): { anchorX: number; left: number } {
  const box = text.boxWidth && Number.isFinite(text.boxWidth) && text.boxWidth > 0 ? text.boxWidth : undefined;
  const effectiveAlign = align === 'justify' && rightToLeft ? 'right' : align;
  const left = effectiveAlign === 'center'
    ? (box === undefined ? text.x - width / 2 : text.x + box / 2 - width / 2)
    : effectiveAlign === 'right'
      ? (box === undefined ? text.x - indent - width : text.x + box - indent - width)
      // Indent is a start-edge concept, so it only ever moves the start-anchored branch.
      : text.x + indent;

  return { left, anchorX: effectiveAlign === 'center' ? left + width / 2 : effectiveAlign === 'right' ? left + width : left };
}

function computeLayout(text: TextContent, measure: TextMeasure, applyStyle: TextStyleApplier | undefined): TextEditingLayout {
  const content = text.content;
  const lineHeightMultiplier = text.lineHeight || 1.25;
  const base = Number.isFinite(text.fontSize) ? text.fontSize : 48;
  // Paragraph resolution is pure and hit once per line per plan, and the fit
  // search builds a plan per binary-search step; memoize by ordinal.
  const resolvedParagraphs = new Map<number, ResolvedParagraphStyle>();
  const spacingFor = (ordinal: number): ResolvedParagraphStyle => {
    const cached = resolvedParagraphs.get(ordinal);

    if (cached) {
      return cached;
    }

    const resolved = resolveParagraphStyle(text, paragraphStyleAt(text, ordinal));
    resolvedParagraphs.set(ordinal, resolved);
    return resolved;
  };
  const indentOf = (ordinal: number): number => {
    const paragraph = spacingFor(ordinal);
    return paragraph.align === 'center' || paragraph.align === 'right' ? 0 : paragraph.firstLineIndent;
  };

  const plan = (target: number, mode: BreakMode): LayoutPlan => {
    const segments = buildStyleSegments(text, base, target);
    const apply = createStyleApplier(applyStyle);
    return { segments, spans: breakLines(content, text.boxWidth, createSpanMeasure(content, segments, measure, apply), mode, indentOf) };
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

      if (planHeight(plan(candidate, 'source'), candidate, lineHeightMultiplier, spacingFor) <= text.boxHeight) {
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
  const spans = painted.spans;
  const paragraphRtl = content.split('\n').map(paragraphRunsRightToLeft);
  const boxWidth = text.boxWidth && Number.isFinite(text.boxWidth) && text.boxWidth > 0 ? text.boxWidth : undefined;
  const firstOfParagraph = (index: number): boolean => index === 0 || spans[index - 1]!.paragraph !== spans[index]!.paragraph;
  const lastOfParagraph = (index: number): boolean => index === spans.length - 1 || spans[index + 1]!.paragraph !== spans[index]!.paragraph;

  const mirrorLine = (line: MutableLine): MutableLine => ({
    ...line,
    fragments: line.fragments.map((fragment) => ({ ...fragment, x: line.width - fragment.x - fragment.width })),
    caretStops: line.caretStops.map((stop) => ({ ...stop, x: line.width - stop.x })),
  });

  const measured = spans.map((span, index) => {
    const paragraph = spacingFor(span.paragraph);
    const rightToLeft = paragraphRtl[span.paragraph] ?? false;
    const indent = firstOfParagraph(index) ? indentOf(span.paragraph) : 0;
    // A line can only be justified against a finite box, and never as the last
    // line of its paragraph — a justified last line is the ragged-right one
    // every typographic tradition asks for.
    const gaps = paragraph.align === 'justify' && boxWidth !== undefined && !lastOfParagraph(index)
      ? justifyGapEnds(content, span)
      : [];
    const line = buildLine(content, span, painted.segments, measure, apply, lineHeightMultiplier, gaps);

    if (gaps.length === 0) {
      return { line: rightToLeft ? mirrorLine(line) : line, paragraph: paragraph.align, indent, justified: false, rightToLeft };
    }

    const available = Math.max(1, boxWidth! - indent);
    const slack = available - line.width;

    if (slack <= 0) {
      // The line already fills (or overflows) the measure; there is nothing to
      // distribute, and stretching backwards is not justification.
      return { line: rightToLeft ? mirrorLine(line) : line, paragraph: paragraph.align, indent, justified: false, rightToLeft };
    }

    const extra = slack / gaps.length;
    const justifiedLine: MutableLine = {
      ...line,
      fragments: line.fragments.map((fragment) => ({ ...fragment, x: fragment.x + extra * gapsPassed(gaps, fragment.start) })),
      caretStops: line.caretStops.map((stop) => ({ ...stop, x: stop.x + extra * gapsPassed(gaps, stop.offset) })),
      // The line now measures the full available width, because that is what
      // it now is. Reporting the natural width here would let alignment,
      // selection rects and the overflow check all read a line that is no
      // longer on the canvas.
      width: available,
    };

    return {
      line: rightToLeft ? mirrorLine(justifiedLine) : justifiedLine,
      paragraph: paragraph.align,
      indent,
      justified: true,
      rightToLeft,
    };
  });

  // A stack whose lines all advance by the document line height AND carries no
  // paragraph spacing keeps the exact `index * lineHeight` arithmetic rather
  // than a running sum, so no accumulated rounding can move a single-style
  // layer's baselines. Spacing makes the running sum the only correct answer.
  const spacing = paragraphSpacingTotal(spans, spacingFor);
  const uniformHeights = measured.every(({ line }) => line.height === lineHeight);
  const evenStack = uniformHeights && spacing === 0;
  const editingLines: TextEditingLine[] = [];
  let top = 0;

  for (const [index, { line, paragraph, indent, justified, rightToLeft }] of measured.entries()) {
    if (firstOfParagraph(index)) {
      top += spacingFor(spans[index]!.paragraph).spaceBefore;
    }

    const lineTop = evenStack ? index * lineHeight : top;
    const { anchorX, left } = lineAnchor(text, paragraph, indent, line.width, rightToLeft);
    editingLines.push({
      ...line,
      top: lineTop,
      baseline: lineTop + line.ascent,
      paragraph: spans[index]!.paragraph,
      align: paragraph,
      indent,
      anchorX,
      left,
      justified,
      rightToLeft,
    });
    top = lineTop + line.height;

    if (lastOfParagraph(index)) {
      top += spacingFor(spans[index]!.paragraph).spaceAfter;
    }
  }

  // `lines.length`, not `editingLines.length`: the pre-CS3a expression counted
  // the source wrapper's lines here too.
  let maxLines = current.spans.length;

  if (text.boxHeight && text.overflow !== 'visible') {
    if (evenStack) {
      maxLines = Math.max(1, Math.floor(text.boxHeight / lineHeight));
    } else {
      let fits = 0;
      while (fits < editingLines.length && editingLines[fits]!.top + editingLines[fits]!.height <= text.boxHeight) fits += 1;
      maxLines = Math.max(1, fits);
    }
  }

  const uniform = editingLines.every((line) => line.uniform);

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
    uniform,
    legacy: uniform && !textCarriesRunDecoration(text) && !editingLines.some((line) => line.justified),
  };
}

/**
 * The canonical source-indexed layout; eager because raster pixels require it too.
 *
 * This is the single entry point. The pre-CS3a module also exported
 * `resolveTextLayout` (the same object without `editingLines`) and
 * `wrapTextLines` (`TextLayout.lines` as plain strings); both lost their last
 * production consumer when the CSS/SVG handoff moved to fragments, and
 * `src/lib/text/text.ts` sits on the install path, so they were removed rather than
 * shipped for tests to call.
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

/**
 * Canvas `font` shorthand for one resolved style — the one place it is spelled.
 *
 * `small-caps` rides in the CSS shorthand's `font-variant` slot (style, variant,
 * weight, size, family), which is the only channel canvas 2D offers for it.
 * `smallCaps: false` produces the pre-DT6a string byte for byte.
 */
export function fragmentFontShorthand(style: ResolvedRunStyle, smallCaps = style.caps === 'small'): string {
  return (style.italic ? 'italic' : 'normal') + ' ' + (smallCaps ? 'small-caps ' : '')
    + Math.round(style.fontWeight).toString() + ' ' + Math.max(1, style.fontSize).toString() + 'px ' + style.fontFamily;
}

/** Canvas can ignore an unsupported shorthand; measurement and painting must share its plain-font fallback. */
export function applyTextCanvasFont(context: Pick<CanvasRenderingContext2D, 'font'>, style: ResolvedRunStyle): void {
  context.font = fragmentFontShorthand(style);
  if (style.caps === 'small' && !context.font.includes('small-caps')) {
    context.font = fragmentFontShorthand(style, false);
  }
}

/**
 * Paints a fragment's underline and/or strikethrough as filled rules.
 *
 * `baselineY` is the fragment's own baseline, already shifted. Rules are drawn
 * in the fragment's colour because the caller has just set `fillStyle` to it.
 */
function drawDecorations(ctx: TextCanvas, style: ResolvedRunStyle, x: number, baselineY: number, width: number): void {
  if (width <= 0 || (!style.underline && !style.strikethrough)) {
    return;
  }

  const em = Math.max(1, style.fontSize);
  const thickness = Math.max(1, em * DECORATION_THICKNESS_EM);

  if (style.underline) {
    ctx.fillRect(x, baselineY + em * UNDERLINE_OFFSET_EM, width, thickness);
  }

  if (style.strikethrough) {
    ctx.fillRect(x, baselineY - em * STRIKETHROUGH_OFFSET_EM, width, thickness);
  }
}

/**
 * Render a text layer's content to straight-alpha sRGB RGBA pixels (source-sized), via canvas2d.
 * The result is uploaded to the layer texture (the editor treats paint/place bytes as sRGB on import).
 *
 * Canvas 2D here is a source-pixel producer, not layer compositing — the same
 * class as `renderVectorToPixels`. `AGENTS.md` bans canvas2d for compositing and
 * filters, which this is not.
 */
export function renderTextToContext(ctx: CanvasRenderingContext2D, text: TextContent): void {
  paintText(ctx, text);
}

export function renderTextToPixels(text: TextContent, width: number, height: number): Uint8Array {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext('2d');

  if (!ctx) {
    return new Uint8Array(canvas.width * canvas.height * 4);
  }

  ctx.clearRect(0, 0, width, height);
  paintText(ctx, text);

  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  // Its memory goes back now, not when the browser next clears up: a large text's canvas is as large as its pixels.
  canvas.width = 0;
  canvas.height = 0;
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

/** Shares the exact paint calls with measurement, including tracking and run decorations. */
export function paintText(ctx: TextCanvas, text: TextContent): void {
  ctx.fillStyle = text.color;
  // Layout measures first and paints second. Ascent metrics are baseline-relative,
  // so the measuring pass must sit on the alphabetic baseline; the uniform paint
  // path restores `'top'` per line, which is what keeps its output unchanged.
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = canvasTextAlign(text.align);

  // CanvasFontStretch accepts keywords rather than the stored percentage;
  // retain the default raster width while CSS and SVG carry that metadata.
  let lastFont = '';
  const applyStyle: TextStyleApplier = (style) => {
    const font = fragmentFontShorthand(style);

    if (font !== lastFont) {
      lastFont = font;
      applyTextCanvasFont(ctx, style);
    }

  };

  const bend = activeTextBend(text);
  // A bent text leaves its straight box, so the box does not cut it: the letters follow the curve wherever it goes.
  const boxClips = !bend && (text.overflow === 'clip' || text.overflow === 'auto-fit') && text.boxWidth && text.boxHeight;
  if (boxClips) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(text.x, text.y, text.boxWidth!, text.boxHeight!);
    ctx.clip();
  }

  const layout = resolveTextEditingLayout(text, ctx, applyStyle);

  if (bend) {
    paintTextOnBend(ctx, bend, layout, text, applyStyle, (style, x, y, width) => drawDecorations(ctx, style, x, y, width));
    return;
  }

  for (const line of layout.editingLines.slice(0, layout.maxLines)) {
    ctx.direction = line.rightToLeft ? 'rtl' : 'ltr';
    if (layout.legacy) {
      // The pre-CS3a path, unchanged: one font, one fill, `textBaseline = 'top'`
      // and the anchor advanced by whole line heights. A layer with no runs and
      // no DT6a typography can only ever take this branch, which is what makes
      // the migration contract structural instead of empirical. `line.anchorX`
      // and `line.align` equal `layout.anchorX` and `text.align` for every such
      // layer; they differ only once a paragraph states its own alignment or
      // indent, which nothing on disk does.
      const style = line.fragments[0]!.style;
      applyStyle(style);
      ctx.fillStyle = style.color;
      ctx.textBaseline = 'top';
      const effectiveAlign = canvasTextAlign(line.align, line.rightToLeft);
      ctx.textAlign = effectiveAlign;
      drawTextLine(ctx, line.text, line.anchorX, layout.anchorY + line.top, effectiveAlign, style.letterSpacing);
      continue;
    }

    // Mixed metrics on one line have to share an alphabetic baseline; 'top'
    // would stagger differently-sized runs by their own em boxes.
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    const baselineY = layout.anchorY + line.baseline;

    // Fragment `x` already carries any justification slack credited to the gaps
    // before it, so the cursor is `left + fragment.x` rather than a running sum
    // of widths — the two agree exactly on an unjustified line.
    for (const fragment of line.fragments) {
      applyStyle(fragment.style);
      ctx.fillStyle = fragment.style.color;
      const fragmentX = line.left + fragment.x;
      const fragmentBaseline = baselineY - fragment.style.baselineShift;
      drawFragment(ctx, fragment.text, fragmentX, fragmentBaseline, fragment.style.letterSpacing);
      drawDecorations(ctx, fragment.style, fragmentX, fragmentBaseline, fragment.width);
    }
  }

  if (boxClips) ctx.restore();
  ctx.direction = 'ltr';

}

/** Measures paint commands on a tiny canvas, without allocating a photograph-sized pixel buffer. */
export function measureTextInkBounds(text: TextContent, fringe = 1): { left: number; top: number; right: number; bottom: number } | null {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d');
    if (!context) return null;
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    const include = (x1: number, y1: number, x2: number, y2: number) => {
      if (![x1, y1, x2, y2].every(Number.isFinite)) throw new Error('Text ink metrics are unavailable.');
      // Bent letters are painted turned: their corners count where the turn puts them.
      const turn = typeof context.getTransform === 'function' ? context.getTransform() : null;
      for (const corner of !turn || turn.isIdentity ? [{ x: x1, y: y1 }, { x: x2, y: y2 }] : [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }].map((point) => turn.transformPoint(point))) {
        left = Math.min(left, corner.x); top = Math.min(top, corner.y);
        right = Math.max(right, corner.x); bottom = Math.max(bottom, corner.y);
      }
    };
    context.fillText = (value, x, y) => {
      const metrics = context.measureText(value);
      const { actualBoundingBoxLeft: l, actualBoundingBoxRight: r, actualBoundingBoxAscent: a, actualBoundingBoxDescent: d } = metrics;
      if ([l, r, a, d].every(value => value === 0)) return;
      include(x - l, y - a, x + r, y + d);
    };
    context.fillRect = (x, y, w, h) => include(x, y, x + w, y + h);
    paintText(context, text);
    return left === Infinity ? { left: 0, top: 0, right: 0, bottom: 0 }
      : { left: left - fringe, top: top - fringe, right: right + fringe, bottom: bottom + fringe };
  } catch {
    return null;
  }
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
function drawFragment(ctx: TextCanvas, value: string, x: number, y: number, letterSpacing: number): void {
  if (!value) {
    return;
  }

  if (letterSpacing === 0) {
    ctx.fillText(value, x, y);
    return;
  }

  const tracked = ctx as { letterSpacing?: string };

  if (typeof tracked.letterSpacing === 'string') {
    const previous = tracked.letterSpacing;
    tracked.letterSpacing = letterSpacing.toString() + 'px';
    ctx.fillText(value, x, y);
    tracked.letterSpacing = previous;
    return;
  }

  if (ctx.direction === 'rtl') {
    // Splitting RTL code points left-to-right reverses word order and breaks Arabic joining.
    ctx.fillText(value, x, y);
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
  ctx: TextCanvas,
  line: string,
  x: number,
  y: number,
  // `justify` reaches here only as a justified paragraph's LAST line, which is
  // ragged by definition and therefore left-anchored — the same branch `left`
  // takes below.
  align: TextAlign,
  letterSpacing: number,
): void {
  if (letterSpacing === 0) {
    ctx.fillText(line, x, y);
    return;
  }

  // Modern canvas exposes native tracking.  It shapes and paints one run,
  // exactly like the source-size editor contract, rather than losing kerning
  // by issuing one fillText call per grapheme.
  const tracked = ctx as { letterSpacing?: string };
  if (typeof tracked.letterSpacing === 'string') {
    const previous = tracked.letterSpacing;
    tracked.letterSpacing = letterSpacing.toString() + 'px';
    ctx.fillText(line, x, y);
    tracked.letterSpacing = previous;
    return;
  }

  if (ctx.direction === 'rtl') {
    // Splitting RTL code points left-to-right reverses word order and breaks Arabic joining.
    ctx.fillText(line, x, y);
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
