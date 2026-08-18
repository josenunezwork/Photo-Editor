import { resolveRunStyle, type ResolvedRunStyle, type TextContent } from '@/model/Layer';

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
   * True when every fragment resolves to the same style. Uniform lines take the
   * legacy `textBaseline = 'top'` paint path unchanged; only mixed lines switch
   * to a shared alphabetic baseline. See `.codex/cs3a-rich-text-runs.md` §4.4.
   */
  readonly uniform: boolean;
}

export interface TextEditingLayout extends TextLayout {
  readonly editingLines: readonly TextEditingLine[];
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
 * The single greedy line breaker.
 *
 * Pre-CS3a this logic existed twice: `wrapTextLines` returned `string[]` and fed
 * the auto-fit fit test and the CSS/SVG handoff, while `resolveTextEditingLayout`
 * re-tokenized with its own scanner and produced the lines that were actually
 * painted. The two disagreed — a long unbreakable token followed by more text
 * wrapped differently — so the fit decision and the paint could measure
 * different line counts. Both now come from here.
 *
 * A line is a rendering fragment, not a normalization boundary: the separator
 * that caused the next word to wrap stays inside `[start, end)` but outside
 * `[start, paintEnd)`, so the fragments still spell the original paragraph while
 * the next painted line cannot acquire an accidental leading space.
 */
function breakLines(content: string, boxWidth: number | undefined, measureSpan: (start: number, end: number) => number): LineSpan[] {
  const spans: LineSpan[] = [];
  const width = boxWidth;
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
          current = token.text;
          currentStart = token.start;
          currentEnd = token.end;
        } else if (!current && measureSpan(token.start, token.end) > width) {
          // A URL or product name with no whitespace must still stay inside a
          // fixed box. Split by Unicode grapheme rather than UTF-16 code unit.
          const glyphs = graphemesWithOffsets(token.text, token.start);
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
          if (!current) {
            currentStart = token.start;
          }

          current += token.text;
          currentEnd = token.end;
        }
      }

      spans.push({ start: currentStart, end: currentEnd, paintEnd: currentEnd });
    }

    paragraphStart = explicitEnd + 1;
  }

  return spans;
}

function graphemesWithOffsets(value: string, start: number): Array<{ value: string; start: number; end: number }> {
  type Segment = { readonly segment: string; readonly index: number };
  type Segmenter = { segment(value: string): Iterable<Segment> };
  type SegmenterConstructor = new (locales?: string | string[], options?: { granularity: 'grapheme' }) => Segmenter;
  const Segmenter = (Intl as unknown as { Segmenter?: SegmenterConstructor }).Segmenter;
  if (Segmenter) return Array.from(new Segmenter(undefined, { granularity: 'grapheme' }).segment(value), (entry) => ({ value: entry.segment, start: start + entry.index, end: start + entry.index + entry.segment.length }));
  const result: Array<{ value: string; start: number; end: number }> = []; let offset = start;
  for (const glyph of Array.from(value)) { result.push({ value: glyph, start: offset, end: offset + glyph.length }); offset += glyph.length; }
  return result;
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

  const plan = (target: number): LayoutPlan => {
    const segments = buildStyleSegments(text, base, target);
    const apply = createStyleApplier(applyStyle);
    return { segments, spans: breakLines(content, text.boxWidth, createSpanMeasure(content, segments, measure, apply)) };
  };

  let effectiveFontSize = base;
  let current = plan(base);

  if (text.overflow === 'auto-fit' && text.boxWidth && text.boxHeight) {
    let low = 6;
    let high = Math.max(low, Math.floor(base));
    let best = low;

    while (low <= high) {
      const candidate = Math.floor((low + high) / 2);

      if (planHeight(plan(candidate), candidate, lineHeightMultiplier) <= text.boxHeight) {
        best = candidate;
        low = candidate + 1;
      } else {
        high = candidate - 1;
      }
    }

    effectiveFontSize = best;
    current = plan(best);
  }

  const lineHeight = effectiveFontSize * lineHeightMultiplier;
  const apply = createStyleApplier(applyStyle);
  const measured = current.spans.map((span) => buildLine(content, span, current.segments, measure, apply, lineHeightMultiplier));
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

  let maxLines = editingLines.length;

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
  };
}

/**
 * Shared layout contract for raster rendering and all editable handoffs.
 *
 * `lines` are the source slices of the same wrapped spans the renderer paints —
 * separators included, as before — so CSS/SVG handoff and the raster can no
 * longer disagree about where a line broke.
 */
export function resolveTextLayout(text: TextContent, measure: TextMeasure, applyStyle?: TextStyleApplier): TextLayout {
  const { editingLines: _editingLines, ...layout } = computeLayout(text, measure, applyStyle);
  return layout;
}

/** The canonical source-indexed layout; eager because raster pixels require it too. */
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

  const applyStyle: TextStyleApplier = (style) => {
    ctx.font = fragmentFontShorthand(style);
    if ('fontStretch' in ctx) {
      (ctx as unknown as { fontStretch: string }).fontStretch = style.fontStretch.toString() + '%';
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
    if (line.uniform) {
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

/**
 * Greedy, whitespace-preserving word wrapping as plain strings.
 *
 * Retained as the single-style measurement surface — it is the shape the wrap
 * tests pin — but it is no longer a second implementation: it delegates to the
 * one breaker and slices the source, separators included.
 */
export function wrapTextLines(ctx: TextMeasure, content: string, boxWidth: number | undefined, letterSpacing: number): string[] {
  return breakLines(content, boxWidth, (start, end) => measureTextLine(ctx, content.slice(start, end), letterSpacing))
    .map((span) => content.slice(span.start, span.end));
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
