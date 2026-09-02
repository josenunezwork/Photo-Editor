import { describe, expect, it } from 'vitest';

import type { TextContent } from '@/model/Layer';

import { resolveTextEditingLayout } from './text';
import {
  resolveTextEditingLayout as legacyResolveTextEditingLayout,
  resolveTextLayout as legacyResolveTextLayout,
} from './text.legacy.fixture';

/**
 * The migration guarantee, proven against the code it claims parity with.
 *
 * `.codex/cs3a-rich-text-runs.md` §5.1 says a run-free document must lay out
 * and render exactly as it did before CS3a. A same-build A/B — run-free layer
 * versus the same layer carrying a whole-string run — cannot show that: a
 * whole-string run resolves to the layer default, so both arms execute the
 * identical code and the comparison is a tautology. The only falsifiable form
 * is old implementation versus new, which is what this file is.
 *
 * `src/lib/text/text.legacy.fixture.ts` is the pre-CS3a module frozen verbatim.
 */

/**
 * A deterministic stand-in for `CanvasRenderingContext2D.measureText`.
 *
 * Advance is proportional to the font size the applier last set, so the
 * measurer is genuinely style-dependent: the legacy `setFontSize(size)`
 * callback and the new `TextStyleApplier` have to steer it to the same widths
 * or the two line breakers disagree immediately.
 */
function createMeasurer(base: number) {
  let size = base;

  return {
    measure: { measureText: (value: string) => ({ width: value.length * size * 0.5 } as TextMetrics) },
    legacySetFontSize: (next: number) => { size = next; },
    applyStyle: (style: { fontSize: number }) => { size = style.fontSize; },
    reset: () => { size = base; },
  };
}

const base = {
  fontFamily: 'Inter, sans-serif',
  fontSize: 40,
  color: '#101010',
  align: 'left' as const,
  bold: false,
  italic: false,
  letterSpacing: 0,
  lineHeight: 1.25,
  x: 12,
  y: 18,
};

/**
 * Every corpus entry is a run-free document. The four `unbreakable*` entries are
 * the case the two pre-CS3a wrappers disagreed about — a long token with no
 * whitespace, arriving after other text — which is the case the unification in
 * §4.3 had to reproduce rather than average.
 */
const corpus: Array<{ name: string; text: TextContent }> = [
  { name: 'point text', text: { ...base, content: 'Point text' } },
  { name: 'point text centered', text: { ...base, content: 'Point text', align: 'center' } },
  { name: 'point text right', text: { ...base, content: 'Point text', align: 'right' } },
  { name: 'tracked point text', text: { ...base, content: 'Tracked point text', letterSpacing: 2.5 } },
  { name: 'negative tracking', text: { ...base, content: 'Tight tracking here', letterSpacing: -1.5 } },
  { name: 'multi paragraph point text', text: { ...base, content: 'First\n\nThird' } },
  { name: 'bounded clip', text: { ...base, content: 'A bounded title that wraps', boxWidth: 120, boxHeight: 70, overflow: 'clip' } },
  { name: 'bounded visible', text: { ...base, content: 'A bounded title that wraps', boxWidth: 120, boxHeight: 70, overflow: 'visible' } },
  { name: 'bounded auto-fit', text: { ...base, content: 'A bounded title that wraps', boxWidth: 120, boxHeight: 70, overflow: 'auto-fit' } },
  { name: 'bounded auto-fit centered', text: { ...base, content: 'A bounded title that wraps', boxWidth: 120, boxHeight: 40, overflow: 'auto-fit', align: 'center' } },
  { name: 'bounded auto-fit right tracked', text: { ...base, content: 'A bounded title that wraps', boxWidth: 120, boxHeight: 40, overflow: 'auto-fit', align: 'right', letterSpacing: 1.5 } },
  { name: 'bounded multi paragraph', text: { ...base, content: 'First paragraph\n\nThird paragraph', boxWidth: 150, boxHeight: 90, overflow: 'clip', letterSpacing: 1 } },
  { name: 'bounded trailing newline', text: { ...base, content: 'Trailing break\n', boxWidth: 150, boxHeight: 90, overflow: 'clip' } },
  { name: 'bounded leading whitespace', text: { ...base, content: '   indented start of a wrapped line', boxWidth: 130, boxHeight: 90, overflow: 'clip' } },
  { name: 'unbreakable alone, clip', text: { ...base, content: 'supercalifragilisticexpialidocious', boxWidth: 100, boxHeight: 120, overflow: 'clip' } },
  { name: 'unbreakable alone, auto-fit', text: { ...base, content: 'supercalifragilisticexpialidocious', boxWidth: 100, boxHeight: 120, overflow: 'auto-fit' } },
  { name: 'unbreakable after text, clip', text: { ...base, content: 'Hi supercalifragilisticexpialidocious', boxWidth: 100, boxHeight: 120, overflow: 'clip' } },
  { name: 'unbreakable after text, auto-fit', text: { ...base, content: 'Hi supercalifragilisticexpialidocious', boxWidth: 100, boxHeight: 120, overflow: 'auto-fit' } },
  { name: 'url after text, auto-fit', text: { ...base, content: 'Read https://example.com/a/very/long/path/indeed now', boxWidth: 110, boxHeight: 140, overflow: 'auto-fit' } },
  { name: 'url after text, clip', text: { ...base, content: 'Read https://example.com/a/very/long/path/indeed now', boxWidth: 110, boxHeight: 140, overflow: 'clip' } },
  { name: 'hashtag headline, auto-fit', text: { ...base, content: 'Launch #TheLongestHashtagWeCouldPossiblyShip today', boxWidth: 96, boxHeight: 120, overflow: 'auto-fit', align: 'center' } },
  { name: 'unbreakable then more, auto-fit', text: { ...base, content: 'Hi supercalifragilisticexpialidocious and then some more words', boxWidth: 100, boxHeight: 200, overflow: 'auto-fit' } },
  { name: 'empty content bounded', text: { ...base, content: '', boxWidth: 120, boxHeight: 60, overflow: 'clip' } },
  { name: 'whitespace only bounded', text: { ...base, content: '     ', boxWidth: 40, boxHeight: 60, overflow: 'clip' } },
  { name: 'zero box width', text: { ...base, content: 'No box width here', boxWidth: 0, boxHeight: 60, overflow: 'clip' } },
];

describe('pre-CS3a layout parity for run-free documents', () => {
  for (const entry of corpus) {
    it('lays out "' + entry.name + '" exactly as the pre-CS3a build did', () => {
      const legacyMeasurer = createMeasurer(entry.text.fontSize);
      const legacy = legacyResolveTextLayout(entry.text, legacyMeasurer.measure, legacyMeasurer.legacySetFontSize);
      const measurer = createMeasurer(entry.text.fontSize);
      // `resolveTextLayout` is gone; the same object is this one minus the two
      // keys CS3a added and the one DT6a added.
      const { editingLines: _editingLines, uniform: _uniform, legacy: takesLegacyPaint, ...next } = resolveTextEditingLayout(entry.text, measurer.measure, measurer.applyStyle);

      expect(next).toEqual(legacy);
      // Not a formality: `legacy` is what routes this document to the
      // single-`fillText` paint path the fixture above is frozen from. If DT6a
      // ever flipped it false for a pre-DT6a document, the numbers here would
      // still match while the pixels moved by an eighth of an em.
      expect(takesLegacyPaint).toBe(true);
    });

    it('breaks and caret-indexes "' + entry.name + '" exactly as the pre-CS3a build did', () => {
      const legacyMeasurer = createMeasurer(entry.text.fontSize);
      const legacy = legacyResolveTextEditingLayout(entry.text, legacyMeasurer.measure, legacyMeasurer.legacySetFontSize);
      const measurer = createMeasurer(entry.text.fontSize);
      const next = resolveTextEditingLayout(entry.text, measurer.measure, measurer.applyStyle);

      // The painted lines and every caret stop on them. `fragments`, `top`,
      // `height`, `ascent`, `descent`, `baseline`, `uniform` and `width` are
      // new keys; the pre-CS3a keys must be untouched.
      expect(next.editingLines.map((line) => ({
        start: line.start,
        end: line.end,
        paintEnd: line.paintEnd,
        text: line.text,
        caretStops: line.caretStops,
      }))).toEqual(legacy.editingLines.map((line) => ({
        start: line.start,
        end: line.end,
        paintEnd: line.paintEnd,
        text: line.text,
        caretStops: line.caretStops,
      })));
    });
  }
});
