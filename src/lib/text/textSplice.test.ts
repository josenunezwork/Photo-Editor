import { describe, expect, it } from 'vitest';

import { MAX_TEXT_PARAGRAPHS_PER_LAYER, MAX_TEXT_RUNS_PER_LAYER, type TextContent } from '@/model/Layer';
import { applyTextSplice, applyTextSplices, deriveCanonicalTextSplice } from './textSplice';

function textFixture(overrides: Partial<TextContent> = {}): TextContent {
  return {
    align: 'left',
    bold: false,
    color: '#ffffff',
    content: 'abcd',
    fontFamily: 'Inter',
    fontSize: 16,
    italic: false,
    letterSpacing: 0,
    lineHeight: 1.25,
    x: 0,
    y: 0,
    ...overrides,
  };
}

function applied(text: TextContent, start: number, end: number, insert: string): TextContent {
  const result = applyTextSplice(text, { start, end, insert });
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.text;
}

describe('applyTextSplice', () => {
  it('derives one canonical whole-content compatibility splice on shared grapheme boundaries', () => {
    expect(deriveCanonicalTextSplice('aaaa', 'aaa')).toEqual({ start: 3, end: 4, insert: '' });
    expect(deriveCanonicalTextSplice('👍', '👎')).toEqual({ start: 0, end: 2, insert: '👎' });
    expect(deriveCanonicalTextSplice('e\u0301', 'e\u0300')).toEqual({ start: 0, end: 2, insert: 'e\u0300' });
    expect(deriveCanonicalTextSplice('👨‍👩', '👨‍👧')).toEqual({ start: 0, end: '👨‍👩'.length, insert: '👨‍👧' });

    const current = textFixture({ content: 'a👍b' });
    const splice = deriveCanonicalTextSplice(current.content, 'a👎b');
    expect(applyTextSplice(current, splice)).toMatchObject({ ok: true, text: { content: 'a👎b' } });
  });

  it('keeps surviving run fragments and applies ordinary-caret upstream affinity', () => {
    const text = textFixture({
      runs: [
        { start: 0, end: 2, style: { bold: true } },
        { start: 2, end: 4, style: { italic: true } },
      ],
    });

    expect(applied(text, 1, 1, 'X')).toMatchObject({
      content: 'aXbcd',
      runs: [
        { start: 0, end: 3, style: { bold: true } },
        { start: 3, end: 5, style: { italic: true } },
      ],
    });
    expect(applied(text, 2, 2, 'X')).toMatchObject({
      content: 'abXcd',
      runs: [
        { start: 0, end: 3, style: { bold: true } },
        { start: 3, end: 5, style: { italic: true } },
      ],
    });
    expect(applied(text, 4, 4, 'X')).toMatchObject({
      content: 'abcdX',
      runs: [
        { start: 0, end: 2, style: { bold: true } },
        { start: 2, end: 5, style: { italic: true } },
      ],
    });
  });

  it('uses downstream affinity at document and paragraph starts', () => {
    const documentStart = textFixture({ runs: [{ start: 0, end: 4, style: { italic: true } }] });
    expect(applied(documentStart, 0, 0, 'X')).toMatchObject({
      content: 'Xabcd',
      runs: [{ start: 0, end: 5, style: { italic: true } }],
    });

    const paragraphStart = textFixture({
      content: 'a\nb',
      runs: [
        { start: 0, end: 2, style: { bold: true } },
        { start: 2, end: 3, style: { italic: true } },
      ],
    });
    expect(applied(paragraphStart, 2, 2, 'X')).toMatchObject({
      content: 'a\nXb',
      runs: [
        { start: 0, end: 2, style: { bold: true } },
        { start: 2, end: 4, style: { italic: true } },
      ],
    });
  });

  it('keeps paragraph-start default gaps default and never inherits a leading deleted newline', () => {
    const defaultParagraph = textFixture({
      content: 'a\nb',
      runs: [{ start: 0, end: 2, style: { bold: true } }],
    });
    expect(applied(defaultParagraph, 2, 2, 'X')).toMatchObject({
      content: 'a\nXb',
      runs: [{ start: 0, end: 2, style: { bold: true } }],
    });

    const documentLeadingNewline = textFixture({
      content: '\nb',
      runs: [{ start: 0, end: 1, style: { bold: true } }],
    });
    const documentReplacement = applied(documentLeadingNewline, 0, 1, 'X');
    expect(documentReplacement).toMatchObject({ content: 'Xb' });
    expect(documentReplacement).not.toHaveProperty('runs');

    const emptyParagraphNewline = textFixture({
      content: 'a\n\nb',
      runs: [{ start: 1, end: 2, style: { italic: true } }],
    });
    const emptyReplacement = applied(emptyParagraphNewline, 2, 3, 'X');
    expect(emptyReplacement).toMatchObject({ content: 'a\nXb' });
    expect(emptyReplacement).toMatchObject({ runs: [{ start: 1, end: 2, style: { italic: true } }] });
  });

  it('uses the first deleted grapheme style for replacement, except a leading newline', () => {
    const text = textFixture({
      content: 'ab\ncd',
      runs: [
        { start: 0, end: 2, style: { bold: true } },
        { start: 2, end: 5, style: { italic: true } },
      ],
    });

    expect(applied(text, 1, 3, 'X')).toMatchObject({
      content: 'aXcd',
      runs: [
        { start: 0, end: 2, style: { bold: true } },
        { start: 2, end: 4, style: { italic: true } },
      ],
    });
    expect(applied(text, 2, 3, 'X')).toMatchObject({
      content: 'abXcd',
      runs: [
        { start: 0, end: 3, style: { bold: true } },
        { start: 3, end: 5, style: { italic: true } },
      ],
    });
  });

  it('removes sidecars when no styled fragments remain and keeps no-op identity', () => {
    const text = textFixture({ runs: [{ start: 0, end: 4, style: { bold: true } }] });
    const deleted = applied(text, 0, 4, '');

    expect(deleted).toMatchObject({ content: '' });
    expect(deleted).not.toHaveProperty('runs');
    const noOp = applyTextSplice(text, { start: 2, end: 2, insert: '' });
    expect(noOp).toEqual({ ok: true, text });
    if (noOp.ok) {
      expect(noOp.text).toBe(text);
    }
  });

  it('deletes across two runs while retaining each surviving outer fragment', () => {
    const text = textFixture({
      runs: [
        { start: 0, end: 2, style: { bold: true } },
        { start: 2, end: 4, style: { italic: true } },
      ],
    });

    expect(applied(text, 1, 3, '')).toMatchObject({
      content: 'ad',
      runs: [
        { start: 0, end: 1, style: { bold: true } },
        { start: 1, end: 2, style: { italic: true } },
      ],
    });
  });

  it('keeps a content-identical replacement when its inherited style changes', () => {
    const text = textFixture({
      content: 'ab',
      runs: [
        { start: 0, end: 1, style: { bold: true } },
        { start: 1, end: 2, style: { italic: true } },
      ],
    });

    expect(applied(text, 0, 2, 'ab')).toMatchObject({
      content: 'ab',
      runs: [{ start: 0, end: 2, style: { bold: true } }],
    });
  });

  it('rejects non-integer, out-of-bounds, and non-grapheme ranges without snapping', () => {
    const text = textFixture({ content: 'a👍e\u0301👨‍👩‍👧b' });

    expect(applyTextSplice(text, { start: 1.5, end: 2, insert: 'X' })).toEqual({ ok: false, reason: 'invalid-range' });
    expect(applyTextSplice(text, { start: -1, end: 0, insert: 'X' })).toEqual({ ok: false, reason: 'invalid-range' });
    expect(applyTextSplice(text, { start: 2, end: 2, insert: 'X' })).toEqual({ ok: false, reason: 'non-grapheme-boundary' });
    expect(applyTextSplice(text, { start: 4, end: 4, insert: 'X' })).toEqual({ ok: false, reason: 'non-grapheme-boundary' });
    expect(applyTextSplice(text, { start: 7, end: 7, insert: 'X' })).toEqual({ ok: false, reason: 'non-grapheme-boundary' });
  });

  it('assigns seam-crossing output graphemes to their leftmost surviving source style', () => {
    const combining = textFixture({
      content: 'ab',
      runs: [
        { start: 0, end: 1, style: { bold: true } },
        { start: 1, end: 2, style: { italic: true } },
      ],
    });
    expect(applyTextSplice(combining, { start: 1, end: 2, insert: '\u0301' }))
      .toMatchObject({ ok: true, text: { content: 'a\u0301', runs: [{ start: 0, end: 2, style: { bold: true } }] } });

    const zwj = textFixture({
      content: '👨👩',
      runs: [
        { start: 0, end: 2, style: { bold: true } },
        { start: 2, end: 4, style: { italic: true } },
      ],
    });
    expect(applyTextSplice(zwj, { start: 2, end: 2, insert: '\u200d' }))
      .toMatchObject({ ok: true, text: { content: '👨‍👩', runs: [{ start: 0, end: 5, style: { bold: true } }] } });

    const deletionJoin = textFixture({
      content: '🇦x🇧',
      runs: [
        { start: 0, end: 2, style: { bold: true } },
        { start: 3, end: 5, style: { italic: true } },
      ],
    });
    expect(applyTextSplice(deletionJoin, { start: 2, end: 3, insert: '' }))
      .toMatchObject({ ok: true, text: { content: '🇦🇧', runs: [{ start: 0, end: 4, style: { bold: true } }] } });

    const defaultOwner = textFixture({
      content: 'ab',
      runs: [{ start: 1, end: 2, style: { italic: true } }],
    });
    const defaultJoined = applied(defaultOwner, 1, 2, '\u0301');
    expect(defaultJoined).toMatchObject({ content: 'a\u0301' });
    expect(defaultJoined).not.toHaveProperty('runs');

    const rightOnly = textFixture({ content: 'a', runs: [{ start: 0, end: 1, style: { italic: true } }] });
    expect(applyTextSplice(rightOnly, { start: 0, end: 0, insert: '\u0600' }))
      .toMatchObject({ ok: true, text: { content: '\u0600a', runs: [{ start: 0, end: 2, style: { italic: true } }] } });
  });

  it('preserves source ownership through regional-indicator re-pairing beyond the splice seam', () => {
    const text = textFixture({
      content: '🇦🇧🇨🇩',
      runs: [{ start: 4, end: 8, style: { italic: true } }],
    });

    expect(applyTextSplice(text, { start: 0, end: 0, insert: '🇽' }))
      .toMatchObject({
        ok: true,
        text: {
          content: '🇽🇦🇧🇨🇩',
          runs: [{ start: 8, end: 10, style: { italic: true } }],
        },
      });
  });

  it('rebases paragraph entries through inserts, splits, joins, and later shifts', () => {
    const text = textFixture({
      content: 'one\ntwo\nthree',
      paragraphs: [
        { index: 0, style: { align: 'center' } },
        { index: 1, style: { spaceBefore: 4 } },
        { index: 2, style: { firstLineIndent: 9 } },
      ],
    });

    expect(applied(text, 1, 1, '\n')).toMatchObject({
      content: 'o\nne\ntwo\nthree',
      paragraphs: [
        { index: 0, style: { align: 'center' } },
        { index: 1, style: { align: 'center' } },
        { index: 2, style: { spaceBefore: 4 } },
        { index: 3, style: { firstLineIndent: 9 } },
      ],
    });
    expect(applied(text, 3, 4, '')).toMatchObject({
      content: 'onetwo\nthree',
      paragraphs: [
        { index: 0, style: { align: 'center' } },
        { index: 1, style: { firstLineIndent: 9 } },
      ],
    });
    expect(applied(text, 1, 7, 'X\nY')).toMatchObject({
      content: 'oX\nY\nthree',
      paragraphs: [
        { index: 0, style: { align: 'center' } },
        { index: 1, style: { align: 'center' } },
        { index: 2, style: { firstLineIndent: 9 } },
      ],
    });
  });

  it('keeps a legal at-cap insertion whose temporary fragments canonically merge', () => {
    const runContent = 'x'.repeat(MAX_TEXT_RUNS_PER_LAYER + 1);
    const runs = Array.from({ length: MAX_TEXT_RUNS_PER_LAYER - 1 }, (_value, index) => ({
      start: index,
      end: index + 1,
      style: { fontSize: index + 10 },
    }));
    runs.push({ start: MAX_TEXT_RUNS_PER_LAYER - 1, end: MAX_TEXT_RUNS_PER_LAYER + 1, style: { fontSize: 999 } });
    const atCap = applyTextSplice(textFixture({ content: runContent, runs }), {
      start: MAX_TEXT_RUNS_PER_LAYER,
      end: MAX_TEXT_RUNS_PER_LAYER,
      insert: 'X',
    });
    expect(atCap.ok).toBe(true);
    if (atCap.ok) {
      expect(atCap.text.runs).toHaveLength(MAX_TEXT_RUNS_PER_LAYER);
      expect(atCap.text.runs?.[MAX_TEXT_RUNS_PER_LAYER - 2]).toEqual({
        start: MAX_TEXT_RUNS_PER_LAYER - 2,
        end: MAX_TEXT_RUNS_PER_LAYER - 1,
        style: { fontSize: MAX_TEXT_RUNS_PER_LAYER + 8 },
      });
      expect(atCap.text.runs?.[MAX_TEXT_RUNS_PER_LAYER - 1]).toEqual({
        start: MAX_TEXT_RUNS_PER_LAYER - 1,
        end: MAX_TEXT_RUNS_PER_LAYER + 2,
        style: { fontSize: 999 },
      });
    }

  });

  it('rejects paragraph caps rather than truncating surviving sidecars', () => {
    const paragraphContent = Array.from({ length: MAX_TEXT_PARAGRAPHS_PER_LAYER }, () => 'x').join('\n');
    const paragraphs = Array.from({ length: MAX_TEXT_PARAGRAPHS_PER_LAYER }, (_value, index) => ({ index, style: { spaceBefore: 1 } }));
    expect(applyTextSplice(textFixture({ content: paragraphContent, paragraphs }), { start: 1, end: 1, insert: '\n' }))
      .toEqual({ ok: false, reason: 'paragraph-cap-exceeded' });
  });

  it('applies repeated-content edits sequentially and rolls back the whole batch on failure', () => {
    const text = textFixture({ content: 'aaaa', runs: [{ start: 1, end: 3, style: { bold: true } }] });
    const success = applyTextSplices(text, [
      { start: 1, end: 1, insert: 'X' },
      { start: 3, end: 4, insert: 'Y' },
    ]);
    expect(success).toMatchObject({ ok: true, text: { content: 'aXaYa' } });

    const failed = applyTextSplices(text, [
      { start: 1, end: 1, insert: 'X' },
      { start: 99, end: 99, insert: 'Y' },
    ]);
    expect(failed).toEqual({ ok: false, reason: 'invalid-range' });
    expect(text).toEqual(textFixture({ content: 'aaaa', runs: [{ start: 1, end: 3, style: { bold: true } }] }));
  });
});
