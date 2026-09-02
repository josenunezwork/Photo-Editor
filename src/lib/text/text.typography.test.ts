import { describe, expect, it } from 'vitest';

import type { ResolvedRunStyle, TextContent } from '@/model/Layer';

import { canvasTextAlign, resolveTextEditingLayout } from './text';

/**
 * A measurer whose width depends on **case**.
 *
 * This is load-bearing rather than decorative. Under a stub that measured
 * `'aa'` and `'AA'` identically, every assertion about `caps` below would pass
 * whether or not the transform ever reached the measurer — the test would be
 * asserting what the function literally returns instead of measuring anything.
 * Making uppercase twice as wide means a layout that wrapped on the source
 * string cannot produce the same line breaks as one that wrapped on the painted
 * string.
 *
 * Widths do not vary with font size, so the fit search is exercised separately
 * by `createScalingMeasure`.
 */
function createMeasure(upper = 20, lower = 10) {
  const measureText = (value: string): TextMetrics => ({
    width: Array.from(value).reduce(
      (total, character) => total + (character === character.toUpperCase() && character !== character.toLowerCase() ? upper : lower),
      0,
    ),
  } as TextMetrics);

  return { measureText };
}

/** A measurer whose advance tracks the style it was last given, for auto-fit. */
function createScalingMeasure(base: number) {
  let size = base;
  const measure = { measureText: (value: string): TextMetrics => ({ width: value.length * size } as TextMetrics) };
  const applyStyle = (style: ResolvedRunStyle): void => { size = style.fontSize; };
  return { applyStyle, measure };
}

const BASE: TextContent = {
  align: 'left',
  bold: false,
  color: '#ffffff',
  content: '',
  fontFamily: 'Inter',
  fontSize: 20,
  italic: false,
  letterSpacing: 0,
  lineHeight: 1,
  x: 0,
  y: 0,
};

function layoutOf(text: Partial<TextContent>, measure = createMeasure()) {
  return resolveTextEditingLayout({ ...BASE, ...text }, measure);
}

describe('canvasTextAlign', () => {
  it('maps justify onto left, because canvas 2D has no justify', () => {
    expect(canvasTextAlign('justify')).toBe('left');
    expect(canvasTextAlign('center')).toBe('center');
    expect(canvasTextAlign('right')).toBe('right');
    expect(canvasTextAlign('left')).toBe('left');
  });
});

describe('justification', () => {
  // 'aa bb cc dd ee ff' at 10px per lowercase character, in a 100px box:
  // 'aa bb cc' is 80px and the next word would make it 110px, so the first line
  // breaks with 20px of slack and two interior gaps.
  const JUSTIFIED: Partial<TextContent> = { align: 'justify', boxWidth: 100, content: 'aa bb cc dd ee ff' };

  it('distributes real slack into the interior word gaps and fills the measure', () => {
    const [first] = layoutOf(JUSTIFIED).editingLines;

    expect(first?.text).toBe('aa bb cc');
    expect(first?.justified).toBe(true);
    // Three fragments cut at the end of each interior whitespace run, each
    // pushed right by 10px per gap already passed.
    expect(first?.fragments.map((fragment) => fragment.x)).toEqual([0, 40, 80]);
    expect(first?.fragments.map((fragment) => fragment.width)).toEqual([30, 30, 20]);
    // The right edge of the last fragment now reaches the measure. Asserting
    // only `width` would pass for a line that reported 100 while still painting
    // its glyphs inside 80px.
    const last = first!.fragments[first!.fragments.length - 1]!;
    expect(last.x + last.width).toBe(100);
    expect(first?.width).toBe(100);
  });

  it('moves caret stops with the glyphs they address', () => {
    const [first] = layoutOf(JUSTIFIED).editingLines;
    const stopAt = (offset: number) => first!.caretStops.find((stop) => stop.offset === offset)?.x;

    // A stop at a gap end must land exactly where the fragment that starts
    // there was painted, or clicking between two words puts the caret in a
    // different place than the words it sits between.
    expect(stopAt(3)).toBe(first!.fragments[1]!.x);
    expect(stopAt(6)).toBe(first!.fragments[2]!.x);
    // A stop before the first gap is untouched; the end of the line is at the
    // measure.
    expect(stopAt(1)).toBe(10);
    expect(stopAt(8)).toBe(100);
  });

  it('leaves a paragraph\'s last line ragged', () => {
    const lines = layoutOf(JUSTIFIED).editingLines;
    const last = lines[lines.length - 1]!;

    expect(last.text).toBe('dd ee ff');
    expect(last.justified).toBe(false);
    expect(last.width).toBe(80);
  });

  it('does nothing without a box, because there is no measure to fill', () => {
    const layout = layoutOf({ align: 'justify', content: 'aa bb cc\ndd ee ff' });

    expect(layout.editingLines.every((line) => !line.justified)).toBe(true);
    expect(layout.editingLines.map((line) => line.width)).toEqual([80, 80]);
  });

  it('refuses to stretch a line that already fills or overflows the measure', () => {
    // 'aa bb cc' is exactly 80px in an 80px box: no slack, so no distribution.
    const [first] = layoutOf({ align: 'justify', boxWidth: 80, content: 'aa bb cc dd' }).editingLines;

    expect(first?.justified).toBe(false);
    expect(first?.width).toBe(80);
  });

  it('takes the fragment paint path, never the single-fillText one', () => {
    const layout = layoutOf(JUSTIFIED);

    // Every fragment still resolves to one style, so the layer is `uniform` and
    // the CSS/SVG handoff may still emit flat lines. It is emphatically not
    // `legacy`: one `fillText` call draws a whole line and has nowhere to put
    // the distributed space.
    expect(layout.uniform).toBe(true);
    expect(layout.legacy).toBe(false);
  });
});

describe('first-line indent', () => {
  const CONTENT = 'aa bb cc dd';

  it('narrows the first line\'s wrap width, changing where the text breaks', () => {
    // Without an indent 'aa bb cc' (80px) fits the 100px box; with a 30px
    // indent only 'aa bb' (50px) fits the remaining 70px.
    expect(layoutOf({ boxWidth: 100, content: CONTENT }).editingLines.map((line) => line.text))
      .toEqual(['aa bb cc', 'dd']);
    expect(layoutOf({ boxWidth: 100, content: CONTENT, firstLineIndent: 30 }).editingLines.map((line) => line.text))
      .toEqual(['aa bb', 'cc dd']);
  });

  it('widens the first line when it hangs, which is what a hanging indent is', () => {
    const layout = layoutOf({ boxWidth: 100, content: CONTENT, firstLineIndent: -20 });

    // 110px of text now fits the 120px the hang opens up.
    expect(layout.editingLines.map((line) => line.text)).toEqual([CONTENT]);
    expect(layout.editingLines[0]?.left).toBe(-20);
  });

  it('applies only to a paragraph\'s first line, and only under a left edge', () => {
    const layout = layoutOf({ boxWidth: 100, content: CONTENT, firstLineIndent: 30 });

    expect(layout.editingLines.map((line) => line.indent)).toEqual([30, 0]);
    expect(layout.editingLines[0]?.left).toBe(30);
    expect(layout.editingLines[1]?.left).toBe(0);

    // Centred and right-aligned paragraphs have no left edge to indent from, so
    // the indent must not move them — and must not narrow their wrap either.
    for (const align of ['center', 'right'] as const) {
      const aligned = layoutOf({ align, boxWidth: 100, content: CONTENT, firstLineIndent: 30 });
      expect(aligned.editingLines.map((line) => line.indent)).toEqual([0, 0]);
      expect(aligned.editingLines.map((line) => line.text)).toEqual(['aa bb cc', 'dd']);
    }
  });
});

describe('paragraph spacing', () => {
  it('opens real vertical space between paragraphs, not blank glyphs', () => {
    const plain = layoutOf({ content: 'aa\nbb' });
    const spaced = layoutOf({ content: 'aa\nbb', paragraphs: [{ index: 1, style: { spaceBefore: 25 } }] });

    expect(plain.editingLines.map((line) => line.top)).toEqual([0, 20]);
    expect(spaced.editingLines.map((line) => line.top)).toEqual([0, 45]);
    // The glyph stream is untouched: spacing is not typed blank lines.
    expect(spaced.editingLines.map((line) => line.text)).toEqual(['aa', 'bb']);
  });

  it('resolves a paragraph entry over the layer default, one level deep', () => {
    const layout = layoutOf({
      content: 'aa\nbb\ncc',
      spaceBefore: 5,
      paragraphs: [{ index: 2, style: { spaceBefore: 30 } }],
    });

    // Layer default 5px before every paragraph; paragraph 2 states 30 instead.
    expect(layout.editingLines.map((line) => line.top)).toEqual([5, 30, 80]);
  });

  it('counts spacing in the auto-fit search instead of reporting a fit it broke', () => {
    const boxHeight = 40;
    const content = 'aa\nbb';
    const spacing = 10;
    const unspaced = resolveTextEditingLayout(
      { ...BASE, boxHeight, boxWidth: 400, content, fontSize: 40, overflow: 'auto-fit' },
      createScalingMeasure(40).measure,
      createScalingMeasure(40).applyStyle,
    );
    const scaling = createScalingMeasure(40);
    const spaced = resolveTextEditingLayout(
      { ...BASE, boxHeight, boxWidth: 400, content, fontSize: 40, overflow: 'auto-fit', paragraphs: [{ index: 1, style: { spaceBefore: spacing } }] },
      scaling.measure,
      scaling.applyStyle,
    );

    expect(unspaced.effectiveFontSize).toBe(20);
    // The chain that makes this a measurement and not a restatement: at the
    // size the unspaced search chose, the SPACED stack would be 50px in a 40px
    // box. A search that ignored spacing would return 20 and report a fit.
    expect(unspaced.effectiveFontSize * 2 + spacing).toBeGreaterThan(boxHeight);
    expect(spaced.effectiveFontSize).toBe(15);

    const last = spaced.editingLines[spaced.editingLines.length - 1]!;
    expect(last.top + last.height).toBeLessThanOrEqual(boxHeight);
  });

  it('counts the lines that actually fit rather than dividing the box by a line height', () => {
    // Three 10px lines in a 30px box: `floor(30 / 10)` says 3. With 10px before
    // the middle paragraph only two are inside the box, and painting the third
    // would put it below the clip. This is the "at most N lines" defect the
    // measured branch exists to prevent.
    const layout = layoutOf({
      boxHeight: 30,
      boxWidth: 400,
      content: 'a\nb\nc',
      fontSize: 10,
      overflow: 'clip',
      paragraphs: [{ index: 1, style: { spaceBefore: 10 } }],
    });

    expect(Math.floor(30 / layout.lineHeight)).toBe(3);
    expect(layout.maxLines).toBe(2);
    expect(layout.editingLines[layout.maxLines - 1]!.top + layout.editingLines[layout.maxLines - 1]!.height)
      .toBeLessThanOrEqual(30);
    expect(layout.editingLines[layout.maxLines]!.top + layout.editingLines[layout.maxLines]!.height)
      .toBeGreaterThan(30);
  });
});

describe('caps', () => {
  it('wraps against the painted string, not the source one', () => {
    // 'aa bb' is 50px as typed and 90px in capitals under this measurer, so a
    // 60px box holds it on one line only if the measurer never saw the
    // transform. `line.text` stays the SOURCE slice — that contract predates
    // DT6a and the inline editor depends on it — so the break itself is what
    // this measures, and the painted capitals are read off the fragment.
    expect(layoutOf({ boxWidth: 60, content: 'aa bb' }).editingLines.map((line) => line.text)).toEqual(['aa bb']);

    const capped = layoutOf({ boxWidth: 60, caps: 'all', content: 'aa bb' }).editingLines;

    expect(capped.map((line) => line.text)).toEqual(['aa', 'bb']);
    expect(capped.map((line) => line.fragments.map((fragment) => fragment.text).join(''))).toEqual(['AA', 'BB']);
  });

  it('paints capitals while keeping the fragment addressed in source offsets', () => {
    const [line] = layoutOf({ caps: 'all', content: 'ab' }).editingLines;
    const fragment = line!.fragments[0]!;

    expect(fragment.text).toBe('AB');
    expect([fragment.start, fragment.end]).toEqual([0, 2]);
    expect(fragment.width).toBe(40);
  });

  it('keeps source offsets and painted advances in agreement across a length-changing mapping', () => {
    // 'ß'.toUpperCase() is 'SS' — one source character, two painted ones.
    const [line] = layoutOf({ caps: 'all', content: 'ßx' }).editingLines;

    expect(line?.text).toBe('ßx');
    expect(line?.fragments[0]?.text).toBe('SSX');
    // Offsets address the DOCUMENT: 0, 1, 2. Walking the painted string instead
    // would produce 0, 2, 3 and hand the caret an offset that does not exist.
    expect(line?.caretStops.map((stop) => stop.offset)).toEqual([0, 1, 2]);
    // And the advance for that one source character is 'SS' wide (40), not 'ß'
    // wide (10) — the prefix was measured after the transform.
    expect(line?.caretStops.map((stop) => stop.x)).toEqual([0, 40, 60]);
  });

  it('leaves the document untouched — caps is a paint, not an edit', () => {
    const text: TextContent = { ...BASE, caps: 'all', content: 'ab' };
    resolveTextEditingLayout(text, createMeasure());
    expect(text.content).toBe('ab');
  });
});

describe('baseline shift', () => {
  it('grows the line box so a raised run is not clipped by it', () => {
    // The node stub reports width only, so ascent falls back to 0.8em = 16px.
    expect(layoutOf({ content: 'ab' }).editingLines[0]?.ascent).toBe(16);
    expect(layoutOf({ baselineShift: 5, content: 'ab' }).editingLines[0]?.ascent).toBe(21);
  });

  it('grows it for a single raised run on an otherwise flat line', () => {
    const layout = layoutOf({ content: 'abcd', runs: [{ start: 2, end: 4, style: { baselineShift: 8 } }] });

    expect(layout.editingLines[0]?.ascent).toBe(24);
    expect(layout.uniform).toBe(false);
  });
});

describe('the legacy paint path', () => {
  it('is taken by a plain layer and refused by a decorated one', () => {
    expect(layoutOf({ content: 'ab' }).legacy).toBe(true);

    for (const decoration of [{ underline: true }, { strikethrough: true }, { caps: 'all' as const }, { baselineShift: 3 }]) {
      const layout = layoutOf({ content: 'ab', ...decoration });
      // Still uniform — every fragment resolves to the same style — but the
      // single-`fillText` path has nowhere to put a rule or a shifted baseline.
      expect(layout.uniform).toBe(true);
      expect(layout.legacy).toBe(false);
    }
  });

  it('treats a run that differs only by underline as a different style', () => {
    const layout = layoutOf({ content: 'abcd', runs: [{ start: 0, end: 2, style: { underline: true } }] });

    expect(layout.editingLines[0]?.fragments).toHaveLength(2);
    expect(layout.uniform).toBe(false);
    expect(layout.legacy).toBe(false);
  });
});

describe('line anchors', () => {
  it('reproduce the shipped anchor arithmetic for every pre-DT6a alignment', () => {
    for (const [align, anchorX, left] of [['left', 10, 10], ['center', 60, 50], ['right', 110, 90]] as const) {
      const layout = layoutOf({ align, boxWidth: 100, content: 'ab', x: 10 });
      const [line] = layout.editingLines;

      expect(line?.width).toBe(20);
      expect(line?.anchorX).toBe(anchorX);
      expect(line?.left).toBe(left);
      // The layer-level anchor the CSS/SVG handoff reads is unchanged.
      expect(layout.anchorX).toBe(anchorX);
    }
  });

  it('anchors a justified line at its left edge', () => {
    const [line] = layoutOf({ align: 'justify', boxWidth: 100, content: 'aa bb cc dd ee ff', x: 10 }).editingLines;

    expect(line?.justified).toBe(true);
    expect(line?.left).toBe(10);
    expect(line?.anchorX).toBe(10);
  });
});
