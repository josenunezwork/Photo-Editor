import { describe, expect, it } from 'vitest';

import { resolveTextLayout, wrapTextLines } from './text';
import { resolveTextEditingLayout } from './textEditing';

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
    const layout = resolveTextLayout({ content: 'Long title', fontFamily: 'Inter', fontSize: 20, color: '#fff', align: 'center', bold: false, italic: false, letterSpacing: 0, lineHeight: 1, x: 10, y: 4, boxWidth: 40, boxHeight: 12, overflow: 'auto-fit' }, measure, (size) => { fontSize = size; });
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
