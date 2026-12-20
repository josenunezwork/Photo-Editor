import { describe, expect, it } from 'vitest';

import { createTextContent, type TextContent } from '@/model/Layer';
import { resolveTextEditingLayout } from './text';
import { textLayerCss, textLayerCssSelector, textLayerHtml, textLayerSvg } from './textCss';
import {
  applyTextDraftMutation,
  beginTextDraftComposition,
  createTextDraftSession,
  finishTextDraftComposition,
  redoTextDraft,
  undoTextDraft,
  updateTextDraftLayout,
} from './textDraft';
import { deriveTextInputSplice } from './textInputSplice';
import { formatTextRuns, summarizeTextFormat } from './textRunFormatting';

const fixedMeasure = {
  measureText: (value: string) => ({ width: Array.from(value).length * 10 } as TextMetrics),
};

describe('text layout, run formatting, input splices, and SVG handoff defects', () => {
  // Defect: src/lib/text/textCss.ts:239-259 (textLayerSvg)
  // Per-paragraph alignment places <tspan x="${line.anchorX}"> at the right edge (text.x + boxWidth)
  // or box center, but never emits text-anchor on <tspan>, so <tspan> inherits the layer's
  // text-anchor="start" and renders right-aligned paragraphs outside the text box.
  it.fails('textLayerSvg emits per-paragraph text-anchor on tspans when paragraph alignment overrides layer alignment', () => {
    const text: TextContent = {
      ...createTextContent(400, 200),
      align: 'left',
      boxWidth: 300,
      content: 'Left paragraph\nRight paragraph\nCentered paragraph',
      x: 20,
      y: 20,
      paragraphs: [
        { index: 1, style: { align: 'right' } },
        { index: 2, style: { align: 'center' } },
      ],
    };

    const svg = textLayerSvg(text, 'Mixed', 400, 200);
    expect(svg).toContain('text-anchor="start"');
    expect(svg).toMatch(/<tspan[^>]*x="320"[^>]*text-anchor="end"[^>]*>Right paragraph<\/tspan>/);
    expect(svg).toMatch(/<tspan[^>]*x="170"[^>]*text-anchor="middle"[^>]*>Centered paragraph<\/tspan>/);
  });

  // Defect: src/lib/text/text.ts:239, 873-889 (scaleRunSize, auto-fit)
  // When fontSize is 0 with a styled run under overflow: 'auto-fit', scaleRunSize divides by 0
  // (target / base = 6 / 0 = Infinity), producing Infinity font sizes and line heights.
  it.fails('resolveTextEditingLayout avoids Infinity font sizes when fontSize is 0 with styled runs under auto-fit', () => {
    const autoFitWithRun: TextContent = {
      ...createTextContent(300, 120),
      content: 'Hello world',
      fontSize: 0,
      boxWidth: 200,
      boxHeight: 100,
      overflow: 'auto-fit',
      runs: [{ start: 0, end: 5, style: { fontSize: 24 } }],
    };
    const layout = resolveTextEditingLayout(autoFitWithRun, fixedMeasure);
    expect(Number.isFinite(layout.effectiveFontSize)).toBe(true);
    expect(Number.isFinite(layout.editingLines[0]!.height)).toBe(true);
    expect(Number.isFinite(layout.editingLines[0]!.fragments[0]!.style.fontSize)).toBe(true);
  });

  // Defect: src/lib/text/text.ts:969 (maxLines under clip with fontSize: 0)
  // Under overflow: 'clip' with fontSize: 0, boxHeight / lineHeight divides by 0 and yields maxLines = Infinity.
  it.fails('resolveTextEditingLayout avoids maxLines = Infinity when fontSize is 0 under clip overflow', () => {
    const clippedZero: TextContent = {
      ...createTextContent(300, 120),
      content: 'Hello',
      fontSize: 0,
      boxWidth: 200,
      boxHeight: 100,
      overflow: 'clip',
    };
    const clippedLayout = resolveTextEditingLayout(clippedZero, fixedMeasure);
    expect(Number.isFinite(clippedLayout.maxLines)).toBe(true);
  });

  // Defect: src/lib/text/text.ts:873-876 (auto-fit binary search)
  // When fontSize is below 6 (e.g. 4) and already fits the box, auto-fit sets high = Math.max(6, Math.floor(4)) = 6,
  // enlarging the text instead of keeping its authored size.
  it.fails('resolveTextEditingLayout auto-fit never enlarges text whose authored fontSize is below 6', () => {
    const small: TextContent = {
      ...createTextContent(300, 120),
      content: 'Tiny',
      fontSize: 4,
      boxWidth: 200,
      boxHeight: 100,
      overflow: 'auto-fit',
    };
    const layout = resolveTextEditingLayout(small, fixedMeasure);
    expect(layout.effectiveFontSize).toBeLessThanOrEqual(4);
  });

  // Defect: src/lib/text/textInputSplice.ts:55-68, 144-151 (deriveTextInputSplice)
  // 'deleteEntireSoftLine' is explicitly whitelisted in DELETE_TYPES, yet on a collapsed caret
  // without targetRange (standard for <textarea>), the delete branch only handles inputTypes
  // ending in 'Backward' or 'Forward', rejecting deleteEntireSoftLine as 'unrepresentable-input'.
  it.fails('deriveTextInputSplice derives a collapsed deleteEntireSoftLine mutation instead of rejecting it', () => {
    const derived = deriveTextInputSplice(
      {
        inputType: 'deleteEntireSoftLine',
        isComposing: false,
        selection: { start: 3, end: 3, direction: 'none' },
        value: 'first line\nsecond',
      },
      '\nsecond',
      { start: 0, end: 0, direction: 'none' },
    );

    expect(derived.ok).toBe(true);
    if (!derived.ok) return;
    expect(derived.mutation.splice).toEqual({ start: 0, end: 10, insert: '' });
  });

  // Defect: src/lib/text/textRunFormatting.ts:112 (summarizeTextFormat)
  // summarizeTextFormat checks style.fontWeight === first.fontWeight instead of uniform boldness,
  // reporting bold: null (mixed) when two selected runs are both bold (700 and 800).
  it.fails('summarizeTextFormat reports uniform bold across adjacent bold runs with weights 700 and 800', () => {
    const twoBoldWeights: TextContent = {
      ...createTextContent(400, 200),
      content: 'BoldHeavy',
      bold: false,
      fontWeight: 400,
      runs: [
        { start: 0, end: 4, style: { fontWeight: 700 } },
        { start: 4, end: 9, style: { fontWeight: 800 } },
      ],
    };
    expect(summarizeTextFormat(twoBoldWeights, { start: 0, end: 9 }).bold).toBe(true);
  });

  // Defect: src/lib/text/textRunFormatting.ts:78-83 (formatTextRuns)
  // Patching fontWeight onto a run that previously had bold: true leaves the stale bold: true key
  // on the run, preventing adjacent runs with identical effective fontWeight from merging.
  it.fails('formatTextRuns clears or syncs stale bold when fontWeight is patched so identical-weight adjacent runs merge', () => {
    const staleBold: TextContent = {
      ...createTextContent(400, 200),
      content: 'ABCDEF',
      bold: false,
      fontWeight: 400,
      runs: [
        { start: 0, end: 3, style: { bold: true, fontWeight: 700 } },
        { start: 3, end: 6, style: { fontWeight: 500 } },
      ],
    };
    const updated = formatTextRuns(staleBold, { start: 0, end: 3 }, { kind: 'patch', style: { fontWeight: 500 } });
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.text.runs).toHaveLength(1);
  });
});

describe('text wrapping, draft history, and handoff edge cases', () => {
  it('produces valid finite layouts for empty text, single character, 50 paragraphs, and extreme box dimensions', () => {
    const cases: TextContent[] = [
      { ...createTextContent(200, 100), content: '' },
      { ...createTextContent(200, 100), content: 'X', boxWidth: 1, boxHeight: 1, overflow: 'clip' },
      { ...createTextContent(200, 100), content: Array.from({ length: 50 }, (_, i) => `Line ${i}`).join('\n'), boxWidth: 80, boxHeight: 100_000 },
      { ...createTextContent(200, 100), content: 'Supercalifragilisticexpialidocious', boxWidth: 25, overflow: 'visible' },
    ];

    for (const candidate of cases) {
      const layout = resolveTextEditingLayout(candidate, fixedMeasure);
      expect(layout.editingLines.length).toBeGreaterThanOrEqual(1);
      for (const line of layout.editingLines) {
        expect(Number.isFinite(line.top)).toBe(true);
        expect(Number.isFinite(line.height)).toBe(true);
        expect(Number.isFinite(line.width)).toBe(true);
        expect(line.caretStops.length).toBeGreaterThanOrEqual(1);
        for (let i = 1; i < line.caretStops.length; i += 1) {
          expect(line.caretStops[i]!.offset).toBeGreaterThanOrEqual(line.caretStops[i - 1]!.offset);
        }
      }
    }
  });

  it('interleaves typing, layout edits, cancelled IME composition, undo/redo, and a second edit cleanly in textDraft', () => {
    const initial: TextContent = {
      ...createTextContent(300, 150),
      content: 'Hi',
      runs: [{ start: 0, end: 2, style: { color: '#ff0000' } }],
    };
    let session = createTextDraftSession(initial, { start: 2, end: 2, direction: 'forward' });

    // First edit: type "!" then change font size.
    const typed = applyTextDraftMutation(session, {
      afterValue: 'Hi!',
      inputType: 'insertText',
      isComposing: false,
      selectionBefore: { start: 2, end: 2, direction: 'forward' },
      selectionAfter: { start: 3, end: 3, direction: 'forward' },
      splice: { start: 2, end: 2, insert: '!' },
    });
    expect(typed.ok).toBe(true);
    if (!typed.ok) return;
    session = updateTextDraftLayout(typed.session, { fontSize: 64 });

    // Start IME composition, type provisional text, then cancel back to 'Hi!'.
    session = beginTextDraftComposition(session);
    const provisional = applyTextDraftMutation(session, {
      afterValue: 'Hi!あ',
      inputType: 'insertCompositionText',
      isComposing: true,
      selectionBefore: { start: 3, end: 3, direction: 'forward' },
      selectionAfter: { start: 4, end: 4, direction: 'forward' },
      splice: { start: 3, end: 3, insert: 'あ' },
    });
    expect(provisional.ok).toBe(true);
    if (!provisional.ok) return;
    // Undo and layout edits are ignored while composing.
    expect(undoTextDraft(provisional.session)).toBe(provisional.session);
    expect(updateTextDraftLayout(provisional.session, { fontSize: 12 })).toBe(provisional.session);

    const reverted = applyTextDraftMutation(provisional.session, {
      afterValue: 'Hi!',
      inputType: 'insertCompositionText',
      isComposing: true,
      selectionBefore: { start: 3, end: 4, direction: 'forward' },
      selectionAfter: { start: 3, end: 3, direction: 'forward' },
      splice: { start: 3, end: 4, insert: '' },
    });
    expect(reverted.ok).toBe(true);
    if (!reverted.ok) return;
    session = finishTextDraftComposition(reverted.session);
    expect(session.composition).toBeNull();
    expect(session.current.currentText.content).toBe('Hi!');
    expect(session.current.currentText.fontSize).toBe(64);

    // Undo layout -> Undo typing -> Redo typing -> Redo layout.
    session = undoTextDraft(session);
    expect(session.current.currentText.fontSize).toBe(initial.fontSize);
    expect(session.current.currentText.content).toBe('Hi!');
    session = undoTextDraft(session);
    expect(session.current.currentText.content).toBe('Hi');
    session = redoTextDraft(redoTextDraft(session));
    expect(session.current.currentText.content).toBe('Hi!');
    expect(session.current.currentText.fontSize).toBe(64);
  });

  it('produces safe CSS, HTML, and SVG handoff for odd layer names, empty content, and justified paragraphs', () => {
    expect(textLayerCssSelector('日本語 🏷️')).toBe('.gimpshop-text');
    expect(textLayerCssSelector('007 <script> "quote"')).toBe('.gimpshop-text-007-script-quote');

    const empty: TextContent = { ...createTextContent(300, 120), content: '', align: 'justify', boxWidth: 200 };
    expect(textLayerCss(empty, textLayerCssSelector('007 <script>'))).toContain('text-align: justify;');
    expect(textLayerHtml(empty, '007 <script>')).toContain('class="gimpshop-text-007-script"');
    const svg = textLayerSvg(empty, '007 <script>', 300, 120);
    expect(svg).toContain('text-anchor="start"');
    expect(svg).not.toContain('<script>');
  });
});
