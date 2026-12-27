import { describe, expect, it, vi } from 'vitest';

import { normalizeTextRuns, type ResolvedRunStyle, type TextContent } from '@/model/Layer';

import { resolveTextEditingLayout } from './textEditing';
import { textWrappedAtEdge } from './textBoxGrowth';
import { canvasTextAlign, paintText, paragraphRunsRightToLeft, renderTextToPixels } from './text';

it('renders with the default canvas width without assigning invalid percentage stretch', () => {
  const assignments = vi.fn();
  const context = {
    font: '', textAlign: 'left', textBaseline: 'top', fillStyle: '',
    set fontStretch(value: string) { assignments(value); },
    clearRect: vi.fn(), fillText: vi.fn(),
    measureText: (value: string) => ({ width: value.length * 8, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
    getImageData: () => ({ data: new Uint8ClampedArray(64 * 32 * 4).fill(17) }),
  };
  vi.stubGlobal('document', { createElement: () => ({ width: 64, height: 32, getContext: () => context }) });
  try {
    const text: TextContent = { content: 'Label', fontFamily: 'Arial', fontSize: 12, color: '#fff', align: 'left',
      bold: false, italic: false, letterSpacing: 0, lineHeight: 1, x: 0, y: 0 };
    expect(renderTextToPixels({ ...text, fontStretch: 100 }, 64, 32)).toEqual(renderTextToPixels({ ...text, fontStretch: 82 }, 64, 32));
    expect(assignments).not.toHaveBeenCalled();
    expect(context.fillText).toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});

/**
 * `TextLayout.lines` as plain strings — what the pre-CS3a `wrapTextLines`
 * returned. It is no longer its own export (`src/lib/text/text.ts` is on the install
 * path and it had no production consumer left), but it is still the surface
 * these cases pin.
 */
function wrapTextLines(ctx: Pick<CanvasRenderingContext2D, 'measureText'>, content: string, boxWidth: number | undefined, letterSpacing: number): string[] {
  return resolveTextEditingLayout(
    { content, fontFamily: 'Inter', fontSize: 20, color: '#fff', align: 'left', bold: false, italic: false, letterSpacing, lineHeight: 1, x: 0, y: 0, ...(boxWidth === undefined ? {} : { boxWidth }) },
    ctx,
  ).lines;
}

describe('wrapTextLines', () => {
  const context: Pick<CanvasRenderingContext2D, 'measureText'> = {
    measureText: (value: string) => ({ width: value.length * 10 } as TextMetrics),
  };

  it('wraps greedily at word boundaries while retaining wrap separators and explicit paragraphs', () => {
    expect(wrapTextLines(context, 'Design systems matter\nAlways', 70, 0)).toEqual([
      'Design ', 'systems ', 'matter', 'Always',
    ]);
  });

  it('preserves every explicit whitespace character across a wrap without introducing a leading space', () => {
    const lines = wrapTextLines(context, 'draft  that\texact', 80, 0);
    expect(lines).toEqual(['draft  ', 'that\t', 'exact']);
    expect(lines.join('')).toBe('draft  that\texact');
    expect(lines.slice(1).every((line) => !line.startsWith(' '))).toBe(true);

    const ordinaryWrap = wrapTextLines(context, 'draft that', 60, 0);
    expect(ordinaryWrap).toEqual(['draft ', 'that']);
    expect(ordinaryWrap[1]).not.toMatch(/^\s/);
    expect(ordinaryWrap.join('')).toBe('draft that');
  });

  it('keeps legacy point text line structure when no width is set', () => {
    expect(wrapTextLines(context, 'One\nTwo', undefined, 0)).toEqual(['One', 'Two']);
  });

  it('breaks a long unspaced token and accounts for letter spacing', () => {
    expect(wrapTextLines(context, 'abcdefgh', 30, 0)).toEqual(['abc', 'def', 'gh']);
    expect(wrapTextLines(context, 'abc', 31, 1)).toEqual(['ab', 'c']);
  });

  it('computes a shared bounded layout with box-relative alignment and auto-fit', () => {
    let fontSize = 20;
    const measure = { measureText: (value: string) => ({ width: value.length * fontSize / 2 } as TextMetrics) };
    const layout = resolveTextEditingLayout({ content: 'Long title', fontFamily: 'Inter', fontSize: 20, color: '#fff', align: 'center', bold: false, italic: false, letterSpacing: 0, lineHeight: 1, x: 10, y: 4, boxWidth: 40, boxHeight: 12, overflow: 'auto-fit' }, measure, (style) => { fontSize = style.fontSize; });
    expect(layout).toMatchObject({ anchorX: 30, anchorY: 4, clipped: true });
    expect(layout.effectiveFontSize).toBeGreaterThanOrEqual(6);
    expect(layout.lines.length).toBeGreaterThan(0);
  });

  it('keeps textarea UTF-16 offsets through soft wraps while painting the consumed separator at zero advance', () => {
    const layout = resolveTextEditingLayout({ content: 'draft  that\nA😀B', fontFamily: 'Inter', fontSize: 20, color: '#fff', align: 'right', bold: false, italic: false, letterSpacing: 1, lineHeight: 1, x: 0, y: 0, boxWidth: 70 }, context);
    expect(layout.editingLines.map((line) => [line.start, line.end, line.paintEnd, line.text])).toEqual([
      [0, 7, 5, 'draft'], [7, 11, 11, 'that'], [12, 16, 16, 'A😀B'],
    ]);
    const stops = layout.editingLines[0]!.caretStops;
    expect(stops[stops.length - 1]).toEqual({ offset: 7, x: 55, affinity: 'upstream' });
    expect(layout.editingLines[1]!.caretStops[0]).toEqual({ offset: 7, x: 0, affinity: 'downstream' });
    expect(layout.editingLines[2]!.caretStops.map((stop) => stop.offset)).toEqual([12, 13, 15, 16]);
  });

  it('uses shaped prefix advances for caret stops, preserving a kerned right edge and explicit tracking', () => {
    const kerned = {
      measureText: (value: string) => ({ width: ({ d: 50, dr: 92, dra: 136, draf: 162, draft: 183.109 }[value] ?? value.length * 50) } as TextMetrics),
    };
    const text = { content: 'draft', fontFamily: 'Inter', fontSize: 20, color: '#fff', align: 'right' as const, bold: false, italic: false, letterSpacing: 0, lineHeight: 1, x: 0, y: 0, boxWidth: 200 };
    const line = resolveTextEditingLayout(text, kerned).editingLines[0]!;
    expect(line.caretStops[line.caretStops.length - 1]).toMatchObject({ offset: 5, x: 183.109 });
    const tracked = resolveTextEditingLayout({ ...text, letterSpacing: 2 }, kerned).editingLines[0]!;
    expect(tracked.caretStops[tracked.caretStops.length - 1]).toMatchObject({ offset: 5, x: 193.109 });
  });
});

describe('run-aware layout', () => {
  const base: TextContent = { content: 'AB CD', fontFamily: 'Inter', fontSize: 10, color: '#fff', align: 'left', bold: false, italic: false, letterSpacing: 0, lineHeight: 1, x: 0, y: 0 };

  /** Width scales with the style the engine says it is measuring under. */
  function styled() {
    let size = base.fontSize;
    return {
      measure: { measureText: (value: string) => ({ width: Array.from(value).length * size } as TextMetrics) },
      apply: (style: ResolvedRunStyle) => { size = style.fontSize; },
    };
  }

  it('renders a whole-string run that restates the layer default identically to no runs at all', () => {
    const plain = styled();
    const runs = styled();
    const bounded = { ...base, content: 'draft that wraps  here\n\nand again', boxWidth: 65, boxHeight: 40, overflow: 'clip' as const, align: 'center' as const, letterSpacing: 1.5 };
    // `normalizeTextRuns` drops a run whose style states nothing, so the
    // degenerate case is a run that restates the default field for field.
    const restated = { ...bounded, runs: [{ start: 0, end: bounded.content.length, style: { fontSize: bounded.fontSize, letterSpacing: bounded.letterSpacing, color: bounded.color, fontFamily: bounded.fontFamily } }] };

    expect(resolveTextEditingLayout(restated, runs.measure, runs.apply)).toEqual(resolveTextEditingLayout(bounded, plain.measure, plain.apply));
    expect(resolveTextEditingLayout(bounded, plain.measure, plain.apply).editingLines.every((line) => line.uniform)).toBe(true);
  });

  it('cuts a line into fragments at run boundaries and measures each under its own size', () => {
    const { measure, apply } = styled();
    const line = resolveTextEditingLayout({ ...base, runs: [{ start: 3, end: 5, style: { fontSize: 20 } }] }, measure, apply).editingLines[0]!;

    expect(line.fragments.map((fragment) => [fragment.start, fragment.end, fragment.text, fragment.style.fontSize, fragment.x, fragment.width])).toEqual([
      [0, 3, 'AB ', 10, 0, 30],
      [3, 5, 'CD', 20, 30, 40],
    ]);
    expect(line.width).toBe(70);
    expect(line.uniform).toBe(false);
  });

  it('sums caret stops across a style boundary instead of measuring the prefix under one font', () => {
    const { measure, apply } = styled();
    const line = resolveTextEditingLayout({ ...base, runs: [{ start: 3, end: 5, style: { fontSize: 20 } }] }, measure, apply).editingLines[0]!;

    // A single-font prefix measurement would report 40 and 50 for the last two
    // stops; the caret would sit inside the styled word rather than after it.
    expect(line.caretStops.map((stop) => [stop.offset, stop.x])).toEqual([[0, 0], [1, 10], [2, 20], [3, 30], [4, 50], [5, 70]]);
  });

  it('measures per-run letter spacing rather than the layer tracking', () => {
    const { measure, apply } = styled();
    const line = resolveTextEditingLayout({ ...base, runs: [{ start: 3, end: 5, style: { letterSpacing: 5 } }] }, measure, apply).editingLines[0]!;

    expect(line.fragments.map((fragment) => fragment.width)).toEqual([30, 30]);
    expect(line.caretStops.map((stop) => stop.x)).toEqual([0, 10, 20, 30, 45, 60]);
  });

  it('breaks lines on mixed-metric widths, so a larger run wraps sooner', () => {
    const { measure, apply } = styled();
    const text = { ...base, content: 'AAA BBB', boxWidth: 75 };

    expect(resolveTextEditingLayout(text, measure, apply).lines).toEqual(['AAA BBB']);
    expect(resolveTextEditingLayout({ ...text, runs: [{ start: 4, end: 7, style: { fontSize: 20 } }] }, measure, apply).lines).toEqual(['AAA ', 'BBB']);
  });

  it('auto-fits by a scale applied to every run, not by an absolute size on the default', () => {
    const { measure, apply } = styled();
    const layout = resolveTextEditingLayout({ ...base, content: 'HELLO', fontSize: 20, boxWidth: 1000, boxHeight: 30, overflow: 'auto-fit', runs: [{ start: 0, end: 5, style: { fontSize: 40 } }] }, measure, apply);

    // The run is twice the layer size, so the tallest line is 2× the searched
    // size and the search must stop at 15, not at 30.
    expect(layout.effectiveFontSize).toBe(15);
    expect(layout.editingLines[0]!.fragments[0]!.style.fontSize).toBe(30);
    expect(layout.editingLines[0]!.height).toBe(30);
  });

  it('gives a mixed line one shared baseline at the maximum ascent and stacks by measured heights', () => {
    const { measure, apply } = styled();
    const layout = resolveTextEditingLayout({ ...base, content: 'AB CD\nEF' }, measure, apply);
    const mixed = resolveTextEditingLayout({ ...base, content: 'AB CD\nEF', runs: [{ start: 3, end: 5, style: { fontSize: 20 } }] }, measure, apply);

    // Uniform stacks keep the exact `index * lineHeight` arithmetic.
    expect(layout.editingLines.map((line) => [line.top, line.height, line.baseline, line.uniform])).toEqual([[0, 10, 8, true], [10, 10, 18, true]]);
    // The stub reports no font metrics, so ascent falls back to 0.8em — of the
    // *largest* fragment on the line, which is the whole point.
    expect(mixed.editingLines.map((line) => [line.top, line.height, line.baseline, line.uniform])).toEqual([[0, 20, 16, false], [20, 10, 28, true]]);
  });

  it('derives the wrapped line strings from the same breaker the renderer paints', () => {
    const context: Pick<CanvasRenderingContext2D, 'measureText'> = { measureText: (value: string) => ({ width: value.length * 10 } as TextMetrics) };
    for (const [content, width] of [['Design systems matter\nAlways', 70], ['draft  that\texact', 80], ['abcdefgh', 30], ['abcdefgh xy', 30], ['One\nTwo', undefined]] as const) {
      const text = { ...base, content, boxWidth: width };
      expect(wrapTextLines(context, content, width, 0)).toEqual(resolveTextEditingLayout(text, context).lines);
    }
  });

  it('keeps caret stops on grapheme boundaries when a run lands inside a cluster', () => {
    const context: Pick<CanvasRenderingContext2D, 'measureText'> = { measureText: (value: string) => ({ width: value.length * 10 } as TextMetrics) };
    const content = '\u{1F44D}\u{1F44D}';
    const plain = { ...base, content };
    // Offsets are UTF-16 code units, so `{ start: 0, end: 1 }` is expressible —
    // and would cut a surrogate pair, splitting the fragment mid-cluster and
    // handing `InlineTextEditor` a caret stop inside the pair.
    const runs = normalizeTextRuns(content, [{ start: 0, end: 1, style: { color: '#ff0044' } }]);
    const stops = (text: TextContent) => resolveTextEditingLayout(text, context).editingLines[0]!.caretStops.map((stop) => stop.offset);

    expect(stops({ ...plain, runs })).toEqual(stops(plain));
    expect(stops(plain)).toEqual([0, 2, 4]);
  });

  it('pins the surviving divergence between the source wrapper and the painted lines', () => {
    const context: Pick<CanvasRenderingContext2D, 'measureText'> = { measureText: (value: string) => ({ width: value.length * 10 } as TextMetrics) };
    const text = { ...base, content: 'abcdefgh xy', boxWidth: 30 };

    // Two wrappers, two behaviours, both pre-CS3a and both still live.
    //
    // `wrapTextLines` chops the overlong token and resumes from an empty line,
    // which leaves ' xy' carrying a leading space its own doc comment promised
    // it would never emit. The painted lines keep the tail of the chopped token
    // open, so the space is consumed as a separator instead.
    //
    // This wart is deliberately preserved, not fixed: `TextLayout.lines` is what
    // the auto-fit binary search counts, so "correcting" it changes the searched
    // font size on every layer holding a word wider than its box — which breaks
    // the §5.1 migration guarantee that a pre-CS3a document renders unchanged.
    // `text.legacyParity.test.ts` proves both halves against the frozen old
    // module. CS3b owns wrapping and should converge them on that data.
    expect(wrapTextLines(context, 'abcdefgh xy', 30, 0)).toEqual(['abc', 'def', 'gh', ' xy']);
    expect(resolveTextEditingLayout(text, context).editingLines.map((line) => line.text)).toEqual(['abc', 'def', 'gh', 'xy']);
    expect(resolveTextEditingLayout(text, context).editingLines.slice(1).every((line) => !line.text.startsWith(' '))).toBe(true);
  });
});

describe('right-to-left paragraphs', () => {
  const measure = { measureText: (value: string) => ({ width: Array.from(value).length * 10 } as TextMetrics) };
  const base: TextContent = { content: '', fontFamily: 'Inter', fontSize: 10, color: '#fff', align: 'left', bold: false, italic: false, letterSpacing: 0, lineHeight: 1, x: 0, y: 0 };

  it('derives paragraph direction from the first strong letter, ignoring digits and signs', () => {
    expect(paragraphRunsRightToLeft('שלום, עולם!')).toBe(true);
    expect(paragraphRunsRightToLeft('20% הנחה (היום בלבד).')).toBe(true);
    expect(paragraphRunsRightToLeft('مرحبا، 3 عروض!')).toBe(true);
    expect(paragraphRunsRightToLeft('Hello שלום!')).toBe(false);
    expect(paragraphRunsRightToLeft('12345!')).toBe(false);
    expect(paragraphRunsRightToLeft('')).toBe(false);
  });

  it('mirrors fragment and caret-stop x after justification on right-to-left lines only', () => {
    const rtl = resolveTextEditingLayout({ ...base, content: 'שלום עולם', runs: [{ start: 5, end: 9, style: { bold: true } }] }, measure).editingLines[0]!;
    expect(rtl.rightToLeft).toBe(true);
    expect(rtl.fragments.map((fragment) => [fragment.text, fragment.x, fragment.width])).toEqual([['שלום ', 40, 50], ['עולם', 0, 40]]);
    expect(rtl.caretStops[0]).toMatchObject({ offset: 0, x: 90 });
    expect(rtl.caretStops[rtl.caretStops.length - 1]).toMatchObject({ offset: 9, x: 0 });

    const justified = resolveTextEditingLayout({ ...base, align: 'justify', boxWidth: 100, content: 'אב גד הו זח ט' }, measure).editingLines;
    expect(justified[0]!.justified).toBe(true);
    expect(justified[0]!.fragments.map((fragment) => [fragment.text, fragment.x, fragment.width])).toEqual([['אב ', 70, 30], ['גד ', 30, 30], ['הו', 0, 20]]);
    expect(justified[0]!.caretStops.find((stop) => stop.offset === 0)?.x).toBe(100);
    expect(justified[0]!.caretStops.find((stop) => stop.offset === 3)?.x).toBe(60);
    expect(justified[0]!.caretStops.find((stop) => stop.offset === 8)?.x).toBe(0);
    // Unstretched last line of a justified RTL paragraph anchors flush right in the box.
    expect(justified[1]!.justified).toBe(false);
    expect(justified[1]!.left).toBe(60);
    expect(justified[1]!.anchorX).toBe(100);
    expect(canvasTextAlign('justify', true)).toBe('right');
    expect(canvasTextAlign('justify', false)).toBe('left');

    const mixedParagraphs = resolveTextEditingLayout({ ...base, content: 'Hello\nשלום' }, measure).editingLines;
    expect(mixedParagraphs.map((line) => line.rightToLeft)).toEqual([false, true]);
    expect(mixedParagraphs[0]!.caretStops[0]!.x).toBe(0);
    expect(mixedParagraphs[1]!.caretStops[0]!.x).toBe(40);
  });

  it('sets canvas direction per line in both paint paths and restores ltr afterward', () => {
    const painted: Array<{ value: string; direction: string; align: string }> = [];
    const context = {
      font: '', fillStyle: '', textBaseline: 'top', textAlign: 'left', direction: 'ltr',
      measureText: measure.measureText,
      fillText(value: string) { painted.push({ value, direction: context.direction, align: context.textAlign }); },
      fillRect: vi.fn(),
    };
    const canvasCtx = context as unknown as CanvasRenderingContext2D;
    paintText(canvasCtx, { ...base, content: 'Hello\nשלום!', align: 'right' });
    expect(painted).toEqual([
      { value: 'Hello', direction: 'ltr', align: 'right' },
      { value: 'שלום!', direction: 'rtl', align: 'right' },
    ]);
    expect(context.direction).toBe('ltr');

    painted.length = 0;
    paintText(canvasCtx, { ...base, content: 'שלום עולם', runs: [{ start: 5, end: 9, style: { bold: true } }] });
    expect(painted).toEqual([
      { value: 'שלום ', direction: 'rtl', align: 'left' },
      { value: 'עולם', direction: 'rtl', align: 'left' },
    ]);
    expect(context.direction).toBe('ltr');

    // Without native `ctx.letterSpacing`, RTL lines and fragments paint whole instead of reversing code points.
    painted.length = 0;
    paintText(canvasCtx, { ...base, content: 'שלום, עולם!', letterSpacing: 4, align: 'justify', boxWidth: 200 });
    expect(painted).toEqual([{ value: 'שלום, עולם!', direction: 'rtl', align: 'right' }]);

    painted.length = 0;
    paintText(canvasCtx, { ...base, content: 'שלום עולם', letterSpacing: 4, runs: [{ start: 5, end: 9, style: { bold: true } }] });
    expect(painted).toEqual([
      { value: 'שלום ', direction: 'rtl', align: 'left' },
      { value: 'עולם', direction: 'rtl', align: 'left' },
    ]);
  });

  it('wraps justified right-to-left point text leftward from its click anchor instead of jumping right', () => {
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) });
    try {
      const wrapped = textWrappedAtEdge(
        { ...base, content: 'מבצע 20% הנחה (היום בלבד). שלום, עולם!', align: 'justify', fontSize: 20, x: 300, y: 40 },
        { left: 20, top: 20, right: 580, bottom: 400 },
      );
      expect(wrapped.boxWidth).toBe(280);
      expect(wrapped.x).toBe(20);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
