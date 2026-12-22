import { describe, expect, it } from 'vitest';
import { createTextContent } from '@/model/Layer';
import { formatTextRuns, partialTextRange, summarizeTextFormat, textStyleSummary, wholeTextStyle } from './textRunFormatting';

describe('selected text color', () => {
  const text = { ...createTextContent(400, 200), content: 'Bold color\nTwo lines', color: '#ffffff',
    runs: [{ start: 0, end: 4, style: { fontWeight: 700 } }] };

  it('changes color and size together while preserving neighboring weight and layer defaults', () => {
    const result = formatTextRuns(text, { start: 5, end: 10 }, { kind: 'patch', style: { color: '#ff304f', fontSize: 60 } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.text.runs).toEqual([
      text.runs[0], { start: 5, end: 10, style: { color: '#ff304f', fontSize: 60 } },
    ]);
    expect(result.text.color).toBe('#ffffff');
    expect(summarizeTextFormat(result.text, { start: 5, end: 10 }).color).toBe('#ff304f');
    expect(summarizeTextFormat(result.text, { start: 0, end: 10 }).color).toBeNull();
    const defaults = formatTextRuns(result.text, { start: 5, end: 10 }, { kind: 'defaults' });
    expect(defaults.ok && defaults.text.runs).toEqual([text.runs[0], { start: 5, end: 10, style: { color: '#ff304f' } }]);
  });

  it.each(['red', '#fff', '#ff0000ff', 'url(https://example.com)', ''])('rejects unsupported color %s before changing runs', color => {
    expect(formatTextRuns(text, { start: 5, end: 10 }, { kind: 'patch', style: { color } }))
      .toEqual({ ok: false, reason: 'invalid-style' });
  });
});

describe('style choices for part of a text, or all of it', () => {
  it('takes a bare caret and a full selection as all of the text, and never splits a character', () => {
    expect(partialTextRange('Big sale', { start: 4, end: 4 })).toBeNull();
    expect(partialTextRange('Big sale', { start: 0, end: 8 })).toBeNull();
    expect(partialTextRange('Big sale', { start: 0, end: 3 })).toEqual({ start: 0, end: 3 });
    // The second half of the emoji's surrogate pair.
    expect(partialTextRange('a😀b', { start: 2, end: 4 })).toEqual({ start: 1, end: 4 });
  });

  it('reads differing letters as mixed, and two bold weights as bold', () => {
    const text = { ...createTextContent(400, 200), content: 'Big sale', bold: false, fontWeight: 400, italic: false,
      runs: [{ start: 0, end: 3, style: { fontWeight: 700 } }, { start: 3, end: 6, style: { fontWeight: 900 } }] };
    expect(textStyleSummary(text, null)).toMatchObject({ bold: null, fontWeight: null, italic: false });
    expect(textStyleSummary(text, { start: 0, end: 6 })).toMatchObject({ bold: true, fontWeight: null });
  });

  it('clears only the overridden fields a whole-text choice sets', () => {
    const text = { ...createTextContent(400, 200), content: 'Big sale',
      runs: [{ start: 0, end: 3, style: { fontWeight: 700, color: '#ff0000' } }, { start: 4, end: 8, style: { bold: true } }] };
    expect(wholeTextStyle(text, { bold: false })).toEqual({ bold: false, runs: [{ start: 0, end: 3, style: { color: '#ff0000' } }] });
    const untouched = { fontSize: 20 };
    expect(wholeTextStyle(text, untouched)).toBe(untouched);
  });
});
