import type { TextContent } from '@/model/Layer';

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

/** A source-addressable line used by the inline editor.  Unlike the legacy
 * string-only wrapping helper, this keeps UTF-16 textarea offsets all the way
 * to the painted glyphs.  A whitespace run consumed by a soft wrap remains in
 * the source range but has no painted advance on either line. */
export interface TextEditingLine {
  readonly start: number;
  readonly end: number;
  readonly paintEnd: number;
  readonly text: string;
  readonly caretStops: readonly { readonly offset: number; readonly x: number; readonly affinity: 'upstream' | 'downstream' }[];
}

export interface TextEditingLayout extends TextLayout {
  readonly editingLines: readonly TextEditingLine[];
}

type TextMeasure = Pick<CanvasRenderingContext2D, 'measureText'>;

/** Shared layout contract for raster rendering and all editable handoffs. */
export function resolveTextLayout(text: TextContent, measure: TextMeasure, setFontSize?: (size: number) => void): TextLayout {
  const letterSpacing = Number.isFinite(text.letterSpacing) ? text.letterSpacing : 0;
  const lineHeightMultiplier = text.lineHeight || 1.25;
  let effectiveFontSize = text.fontSize;
  let lines = wrapTextLines(measure, text.content, text.boxWidth, letterSpacing);
  if (text.overflow === 'auto-fit' && text.boxWidth && text.boxHeight) {
    let low = 6;
    let high = Math.max(low, Math.floor(text.fontSize));
    let best = low;
    while (low <= high) {
      const candidate = Math.floor((low + high) / 2);
      setFontSize?.(candidate);
      const candidateLines = wrapTextLines(measure, text.content, text.boxWidth, letterSpacing);
      if (candidateLines.length * candidate * lineHeightMultiplier <= text.boxHeight) { best = candidate; low = candidate + 1; } else high = candidate - 1;
    }
    effectiveFontSize = best;
    setFontSize?.(effectiveFontSize);
    lines = wrapTextLines(measure, text.content, text.boxWidth, letterSpacing);
  }
  const lineHeight = effectiveFontSize * lineHeightMultiplier;
  const maxLines = text.boxHeight && text.overflow !== 'visible' ? Math.max(1, Math.floor(text.boxHeight / lineHeight)) : lines.length;
  const anchorX = text.boxWidth
    ? text.x + (text.align === 'center' ? text.boxWidth / 2 : text.align === 'right' ? text.boxWidth : 0)
    : text.x;
  return { effectiveFontSize, lineHeight, lines, maxLines, anchorX, anchorY: text.y, clipped: Boolean(text.boxWidth && text.boxHeight && text.overflow !== 'visible') };
}

/**
 * The single layout used by the on-canvas input.  It deliberately does not
 * ask the browser textarea to wrap: browser wrapping is neither stable across
 * engines nor addressable in the document's UTF-16 selection space.
 */
export function resolveTextEditingLayout(text: TextContent, measure: TextMeasure, setFontSize?: (size: number) => void): TextEditingLayout {
  const base = resolveTextLayout(text, measure, setFontSize);
  const width = text.boxWidth;
  const spacing = Number.isFinite(text.letterSpacing) ? text.letterSpacing : 0;
  const lines: TextEditingLine[] = [];
  let paragraphStart = 0;
  const paragraphs = text.content.split('\n');
  for (let paragraphIndex = 0; paragraphIndex < paragraphs.length; paragraphIndex += 1) {
    const paragraph = paragraphs[paragraphIndex]!;
    const explicitEnd = paragraphStart + paragraph.length;
    if (!width || !Number.isFinite(width) || width <= 0) {
      lines.push(editingLine(paragraph, paragraphStart, explicitEnd, explicitEnd, measure, spacing));
    } else if (paragraph.length === 0) {
      lines.push(editingLine('', paragraphStart, explicitEnd, explicitEnd, measure, spacing));
    } else {
      const tokens = Array.from(paragraph.matchAll(/\s+|\S+/g), (match) => ({ text: match[0]!, start: paragraphStart + match.index!, end: paragraphStart + match.index! + match[0]!.length }));
      let current = '';
      let currentStart = paragraphStart;
      let currentEnd = paragraphStart;
      for (const token of tokens) {
        const candidate = current + token.text;
        if (current && !/^\s+$/u.test(token.text) && lineWidth(measure as CanvasRenderingContext2D, candidate, spacing) > width) {
          const separator = current.match(/\s+$/u)?.[0] ?? '';
          const paintEnd = currentEnd - separator.length;
          lines.push(editingLine(current, currentStart, currentEnd, paintEnd, measure, spacing));
          current = token.text;
          currentStart = token.start;
          currentEnd = token.end;
        } else if (!current && lineWidth(measure as CanvasRenderingContext2D, candidate, spacing) > width) {
          // Long unbroken tokens are split at grapheme boundaries.
          const glyphs = graphemesWithOffsets(candidate, token.start);
          let chunk = '';
          let chunkStart = token.start;
          for (const glyph of glyphs) {
            if (chunk && lineWidth(measure as CanvasRenderingContext2D, chunk + glyph.value, spacing) > width) {
              lines.push(editingLine(chunk, chunkStart, glyph.start, glyph.start, measure, spacing));
              chunk = glyph.value;
              chunkStart = glyph.start;
            } else chunk += glyph.value;
          }
          current = chunk;
          currentStart = chunkStart;
          currentEnd = token.end;
        } else {
          if (!current) currentStart = token.start;
          current = candidate;
          currentEnd = token.end;
        }
      }
      lines.push(editingLine(current, currentStart, currentEnd, currentEnd, measure, spacing));
    }
    paragraphStart = explicitEnd + 1;
  }
  return { ...base, editingLines: lines };
}

function graphemesWithOffsets(value: string, start: number): Array<{ value: string; start: number; end: number }> {
  type Segment = { readonly segment: string; readonly index: number };
  type Segmenter = { segment(value: string): Iterable<Segment> };
  type SegmenterConstructor = new (locales?: string | string[], options?: { granularity: 'grapheme' }) => Segmenter;
  const segmenterConstructor = (Intl as unknown as { Segmenter?: SegmenterConstructor }).Segmenter;
  const segmenter = segmenterConstructor ? new segmenterConstructor(undefined, { granularity: 'grapheme' }) : null;
  if (segmenter) return Array.from(segmenter.segment(value), (entry) => ({ value: entry.segment, start: start + entry.index, end: start + entry.index + entry.segment.length }));
  const result: Array<{ value: string; start: number; end: number }> = [];
  let offset = start;
  for (const glyph of Array.from(value)) { result.push({ value: glyph, start: offset, end: offset + glyph.length }); offset += glyph.length; }
  return result;
}

function editingLine(value: string, start: number, end: number, paintEnd: number, measure: TextMeasure, letterSpacing: number): TextEditingLine {
  const painted = value.slice(0, Math.max(0, paintEnd - start));
  const stops: Array<{ offset: number; x: number; affinity: 'upstream' | 'downstream' }> = [{ offset: start, x: 0, affinity: 'downstream' }];
  let x = 0;
  const glyphs = graphemesWithOffsets(painted, start);
  for (let index = 0; index < glyphs.length; index += 1) {
    const glyph = glyphs[index]!;
    // Canvas paints a whole string with kerning.  Measuring isolated glyphs
    // made the visible right edge and the custom caret diverge for pairs such
    // as "ft". Prefix advances are the identical shaped run plus the explicit
    // CSS/canvas tracking contract between graphemes.
    const prefixEnd = glyph.end - start;
    x = measure.measureText(painted.slice(0, prefixEnd)).width + (index + 1) * letterSpacing;
    stops.push({ offset: glyph.end, x, affinity: 'upstream' });
  }
  // Soft-wrap source separators have a stable, zero-advance caret position.
  for (let offset = paintEnd; offset <= end; offset += 1) {
    if (stops[stops.length - 1]?.offset !== offset) stops.push({ offset, x, affinity: 'upstream' });
  }
  return { start, end, paintEnd, text: painted, caretStops: stops };
}

/** Shared bounded-text anchor calculation for pixels, inline editing, CSS and SVG. */
export function textLayoutAnchor(text: TextContent): { x: number; y: number } {
  return {
    x: text.boxWidth ? text.x + (text.align === 'center' ? text.boxWidth / 2 : text.align === 'right' ? text.boxWidth : 0) : text.x,
    y: text.y,
  };
}

/**
 * Render a text layer's content to straight-alpha sRGB RGBA pixels (doc-sized), via canvas2d.
 * The result is uploaded to the layer texture (the editor treats paint/place bytes as sRGB on import).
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
  ctx.textBaseline = 'top';
  ctx.textAlign = text.align;
  const weightValue = typeof text.fontWeight === 'number' && Number.isFinite(text.fontWeight)
    ? Math.min(1000, Math.max(1, text.fontWeight))
    : text.bold ? 700 : 400;
  const weight = Math.round(weightValue).toString();
  const style = text.italic ? 'italic' : 'normal';
  const setFontSize = (fontSize: number) => {
    ctx.font = `${style} ${weight} ${Math.max(1, fontSize)}px ${text.fontFamily}`;
  };
  setFontSize(text.fontSize);
  if ('fontStretch' in ctx) {
    (ctx as unknown as { fontStretch: string }).fontStretch = `${Math.min(200, Math.max(50, text.fontStretch || 100)).toString()}%`;
  }

  const letterSpacing = Number.isFinite(text.letterSpacing) ? text.letterSpacing : 0;

  if ((text.overflow === 'clip' || text.overflow === 'auto-fit') && text.boxWidth && text.boxHeight) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(text.x, text.y, text.boxWidth, text.boxHeight);
    ctx.clip();
  }
  const editingLayout = resolveTextEditingLayout(text, ctx, setFontSize);
  editingLayout.editingLines.slice(0, editingLayout.maxLines).forEach((line, index) => {
    drawTextLine(ctx, line.text, editingLayout.anchorX, editingLayout.anchorY + index * editingLayout.lineHeight, text.align, letterSpacing);
  });
  if ((text.overflow === 'clip' || text.overflow === 'auto-fit') && text.boxWidth && text.boxHeight) ctx.restore();

  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  return new Uint8Array(data.buffer.slice(0));
}

/**
 * Greedy, whitespace-preserving word wrapping used for pixels and previews.
 *
 * A line is a rendering fragment, not a normalization boundary: a separator
 * that caused the next word to wrap remains at the end of the preceding
 * fragment.  That means the fragments still spell the original paragraph when
 * concatenated, while the next painted line cannot acquire an accidental
 * leading space.
 */
export function wrapTextLines(ctx: Pick<CanvasRenderingContext2D, 'measureText'>, content: string, boxWidth: number | undefined, letterSpacing: number): string[] {
  if (!boxWidth || !Number.isFinite(boxWidth) || boxWidth <= 0) return content.split('\n');
  const result: string[] = [];
  for (const paragraph of content.split('\n')) {
    if (!paragraph) { result.push(''); continue; }
    let line = '';
    // Keep whitespace as its own token.  Combining it with the preceding word
    // lets a regex engine backtrack to a zero-length `\\s*`, which recreates
    // the boundary-loss bug this routine is meant to prevent.
    for (const token of paragraph.match(/\s+|\S+/g) ?? ['']) {
      const candidate = line + token;
      if (line && token.trimStart().length > 0 && lineWidth(ctx as CanvasRenderingContext2D, candidate, letterSpacing) > boxWidth) {
        // Keep the exact separator with the preceding rendered fragment.  The
        // next fragment only loses leading whitespace which is already present
        // in the fragment we just retained.
        result.push(line);
        line = token.trimStart();
        // A URL or product name with no whitespace must still stay inside a
        // fixed box. Split by Unicode glyph rather than UTF-16 code unit.
        while (line && lineWidth(ctx as CanvasRenderingContext2D, line, letterSpacing) > boxWidth) {
          let cut = 1;
          const glyphs = Array.from(line);
          while (cut < glyphs.length && lineWidth(ctx as CanvasRenderingContext2D, glyphs.slice(0, cut + 1).join(''), letterSpacing) <= boxWidth) cut += 1;
          result.push(glyphs.slice(0, cut).join(''));
          line = glyphs.slice(cut).join('');
        }
      } else if (!line && lineWidth(ctx as CanvasRenderingContext2D, candidate, letterSpacing) > boxWidth) {
        const glyphs = Array.from(candidate);
        let remaining = glyphs;
        while (remaining.length > 0) {
          let cut = 1;
          while (cut < remaining.length && lineWidth(ctx as CanvasRenderingContext2D, remaining.slice(0, cut + 1).join(''), letterSpacing) <= boxWidth) cut += 1;
          result.push(remaining.slice(0, cut).join(''));
          remaining = remaining.slice(cut);
        }
        line = '';
      } else line = candidate;
    }
    if (line || result.length === 0 || paragraph === '') result.push(line);
  }
  return result;
}

function lineWidth(ctx: CanvasRenderingContext2D, line: string, letterSpacing: number): number {
  const glyphs = Array.from(line);

  if (glyphs.length === 0) {
    return 0;
  }

  return ctx.measureText(line).width + glyphs.length * letterSpacing;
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

  const width = lineWidth(ctx, line, letterSpacing);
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
