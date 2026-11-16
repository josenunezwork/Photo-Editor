import { describe, expect, it } from 'vitest';
import { createTextContent } from '@/model/Layer';
import { formatTextRuns, summarizeTextFormat } from './textRunFormatting';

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
