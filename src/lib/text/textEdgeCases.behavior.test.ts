import { describe, expect, it } from 'vitest';

import { createTextContent, type TextContent } from '@/model/Layer';
import { resolveTextEditingLayout } from './text';
import { textLayerSvg } from './textCss';
import { deriveTextInputSplice } from './textInputSplice';

const fixedMeasure = {
  measureText: (value: string) => ({ width: Array.from(value).length * 10 } as TextMetrics),
};

describe('text layout, input splices, and SVG handoff defects', () => {
  // Defect: src/lib/text/textCss.ts:273-295 (textLayerSvg)
  // Per-paragraph alignment places <tspan x="${line.anchorX}"> at the right edge (text.x + boxWidth)
  // or box center, but never emits text-anchor on <tspan>, so <tspan> inherits the layer's
  // text-anchor="start" and renders right-aligned paragraphs outside the text box.
  it('textLayerSvg emits per-paragraph text-anchor on tspans when paragraph alignment overrides layer alignment', () => {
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
    expect(svg).toMatch(/<tspan x="20" dy="0px">Left paragraph<\/tspan>/);
    expect(svg).toMatch(/<tspan[^>]*x="320"[^>]*text-anchor="end"[^>]*>Right paragraph<\/tspan>/);
    expect(svg).toMatch(/<tspan[^>]*x="170"[^>]*text-anchor="middle"[^>]*>Centered paragraph<\/tspan>/);

    // Reverse case: right-aligned layer with a left-aligned or justified paragraph emits text-anchor="start".
    const rightBase: TextContent = {
      ...createTextContent(400, 200),
      align: 'right',
      boxWidth: 300,
      content: 'Right base\nLeft override\nJustified override',
      x: 20,
      y: 20,
      paragraphs: [
        { index: 1, style: { align: 'left' } },
        { index: 2, style: { align: 'justify' } },
      ],
    };
    const rightSvg = textLayerSvg(rightBase, 'RightMixed', 400, 200);
    expect(rightSvg).toContain('text-anchor="end"');
    expect(rightSvg).toMatch(/<tspan x="320" dy="0px">Right base<\/tspan>/);
    expect(rightSvg).toMatch(/<tspan[^>]*x="20"[^>]*text-anchor="start"[^>]*>Left override<\/tspan>/);
    expect(rightSvg).toMatch(/<tspan[^>]*x="20"[^>]*text-anchor="start"[^>]*>Justified override<\/tspan>/);
  });

  // Defect: src/lib/text/textInputSplice.ts:65, 142-151 (deriveTextInputSplice)
  // 'deleteEntireSoftLine' is explicitly whitelisted in DELETE_TYPES, yet on a collapsed caret
  // without targetRange (standard for <textarea>), the delete branch only handles inputTypes
  // ending in 'Backward' or 'Forward', rejecting deleteEntireSoftLine as 'unrepresentable-input'.
  it('deriveTextInputSplice derives a collapsed deleteEntireSoftLine mutation instead of rejecting it', () => {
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

    // Middle soft line deletion around the caret.
    const middle = deriveTextInputSplice(
      {
        inputType: 'deleteEntireSoftLine',
        isComposing: false,
        selection: { start: 5, end: 5, direction: 'none' },
        value: 'aaa\nbbb\nccc',
      },
      'aaa\n\nccc',
      { start: 4, end: 4, direction: 'none' },
    );
    expect(middle).toMatchObject({ ok: true, mutation: { splice: { start: 4, end: 7, insert: '' } } });

    // Rejects mismatched or disjoint deletions that do not contain the caret or insert text.
    expect(deriveTextInputSplice(
      {
        inputType: 'deleteEntireSoftLine',
        isComposing: false,
        selection: { start: 3, end: 3, direction: 'none' },
        value: 'aaaa',
      },
      'aaa',
      { start: 0, end: 0, direction: 'none' },
    )).toMatchObject({ ok: false, reason: 'unrepresentable-input' });

    expect(deriveTextInputSplice(
      {
        inputType: 'deleteEntireSoftLine',
        isComposing: false,
        selection: { start: 2, end: 2, direction: 'none' },
        value: 'aaaa',
      },
      'aXaa',
      { start: 2, end: 2, direction: 'none' },
    )).toMatchObject({ ok: false, reason: 'unrepresentable-input' });
  });
});

describe('text wrapping extreme geometry edge cases', () => {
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
});
