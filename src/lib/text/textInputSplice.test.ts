import { describe, expect, it } from 'vitest';

import { deriveTextInputSplice, nextCompositionRange, type TextInputBeforeInput, type TextInputSelection } from './textInputSplice';

function before(value: string, inputType: string, start: number, end = start): TextInputBeforeInput {
  return { inputType, isComposing: false, selection: { start, end, direction: start === end ? 'none' : 'forward' }, value };
}

function selection(start: number, end = start): TextInputSelection {
  return { start, end, direction: start === end ? 'none' : 'forward' };
}

describe('deriveTextInputSplice', () => {
  it('uses the captured selection to replace repeated characters exactly', () => {
    const result = deriveTextInputSplice(before('aaaa', 'insertText', 1, 3), 'aZa', selection(2));
    expect(result).toEqual({ ok: true, mutation: { afterValue: 'aZa', inputType: 'insertText', isComposing: false, selectionBefore: selection(1, 3), selectionAfter: selection(2), splice: { start: 1, end: 3, insert: 'Z' } } });
  });

  it('retains the exact pre-edit selection in an accepted mutation', () => {
    const result = deriveTextInputSplice(before('abcd', 'insertText', 1, 3), 'aZd', selection(2));
    expect(result).toMatchObject({ ok: true, mutation: { selectionBefore: selection(1, 3), selectionAfter: selection(2) } });
  });

  it('derives collapsed backward and forward deletes without guessing repeated text', () => {
    expect(deriveTextInputSplice(before('aaaa', 'deleteContentBackward', 3), 'aaa', selection(2))).toMatchObject({ ok: true, mutation: { splice: { start: 2, end: 3, insert: '' } } });
    expect(deriveTextInputSplice(before('aaaa', 'deleteContentForward', 1), 'aaa', selection(1))).toMatchObject({ ok: true, mutation: { splice: { start: 1, end: 2, insert: '' } } });
  });

  it('derives collapsed word deletion from the retained prefix and known caret', () => {
    expect(deriveTextInputSplice(before('one two', 'deleteWordBackward', 7), 'one ', selection(4))).toMatchObject({ ok: true, mutation: { splice: { start: 4, end: 7, insert: '' } } });
  });

  it('keeps an IME replacement of an earlier repeated character at its captured selection', () => {
    const snapshot = { ...before('aaaa', 'insertCompositionText', 1, 2), isComposing: true };
    expect(deriveTextInputSplice(snapshot, 'a日本aa', selection(3))).toMatchObject({ ok: true, mutation: { isComposing: true, splice: { start: 1, end: 2, insert: '日本' } } });
  });

  it('derives whole grapheme deletes without snapping a combining sequence or ZWJ family', () => {
    expect(deriveTextInputSplice(before('e\u0301', 'deleteContentBackward', 2), '', selection(0))).toMatchObject({ ok: true, mutation: { splice: { start: 0, end: 2, insert: '' } } });
    const family = '👨‍👩‍👧‍👦';
    expect(deriveTextInputSplice(before(family, 'deleteContentBackward', family.length), '', selection(0))).toMatchObject({ ok: true, mutation: { splice: { start: 0, end: family.length, insert: '' } } });
  });

  it('supports exact paste and paragraph input without trusting event data', () => {
    expect(deriveTextInputSplice(before('ab', 'insertFromPaste', 1), 'aX\nYb', selection(4))).toMatchObject({ ok: true, mutation: { splice: { start: 1, end: 1, insert: 'X\nY' } } });
    expect(deriveTextInputSplice(before('ab', 'insertParagraph', 1), 'a\nb', selection(2))).toMatchObject({ ok: true, mutation: { splice: { start: 1, end: 1, insert: '\n' } } });
  });

  it('refuses history and replacement edits that lack an explicit native range', () => {
    expect(deriveTextInputSplice(before('old', 'historyUndo', 3), 'older', selection(5))).toEqual({ ok: false, reason: 'unsupported-input-type', restoreSelection: selection(3), restoreValue: 'old' });
    expect(deriveTextInputSplice(before('aaaa', 'insertReplacementText', 2), 'aaZa', selection(3))).toEqual({ ok: false, reason: 'unrepresentable-input', restoreSelection: selection(2), restoreValue: 'aaaa' });
  });

  it('derives a spellcheck replacement only when native data and the full equation agree', () => {
    const correction = { ...before('tehteh', 'insertReplacementText', 3), data: 'the' };
    expect(deriveTextInputSplice(correction, 'theteh', selection(3))).toMatchObject({ ok: true, mutation: { splice: { start: 0, end: 3, insert: 'the' } } });
    expect(deriveTextInputSplice({ ...correction, data: null }, 'theteh', selection(3))).toEqual({ ok: false, reason: 'unrepresentable-input', restoreSelection: selection(3), restoreValue: 'tehteh' });
    expect(deriveTextInputSplice({ ...correction, data: 'THE' }, 'theteh', selection(3))).toEqual({ ok: false, reason: 'unrepresentable-input', restoreSelection: selection(3), restoreValue: 'tehteh' });
  });

  it('refuses a replacement whose inferred range cuts through a grapheme', () => {
    const correction = { ...before('e\u0301x', 'insertReplacementText', 1), data: '' };
    expect(deriveTextInputSplice(correction, 'e\u0301x', selection(1))).toEqual({ ok: false, reason: 'unrepresentable-input', restoreSelection: selection(1), restoreValue: 'e\u0301x' });
  });

  it('refuses a mutation whose retained suffix disproves the captured range', () => {
    expect(deriveTextInputSplice(before('abc', 'insertText', 1), 'aXcZ', selection(2))).toEqual({ ok: false, reason: 'unrepresentable-input', restoreSelection: selection(1), restoreValue: 'abc' });
  });

  it('fails closed for malformed target ranges and unknown input types even when they provide a range', () => {
    const malformed = { ...before('abc', 'insertText', 1), targetRange: { start: 99, end: 100 } };
    expect(deriveTextInputSplice(malformed, 'aXbc', selection(2))).toEqual({ ok: false, reason: 'invalid-selection', restoreSelection: selection(1), restoreValue: 'abc' });
    const spellcheck = { ...before('teh', 'insertReplacementText', 3), data: 'the', targetRange: { start: 99, end: 100 } };
    expect(deriveTextInputSplice(spellcheck, 'the', selection(3))).toEqual({ ok: false, reason: 'invalid-selection', restoreSelection: selection(3), restoreValue: 'teh' });
    const transpose = { ...before('ab', 'insertTranspose', 2), targetRange: { start: 0, end: 2 } };
    expect(deriveTextInputSplice(transpose, 'ba', selection(2))).toEqual({ ok: false, reason: 'unsupported-input-type', restoreSelection: selection(2), restoreValue: 'ab' });
  });

  it('refuses a delete family mutation that also inserts text', () => {
    expect(deriveTextInputSplice(before('abcd', 'deleteContentBackward', 1, 3), 'aXd', selection(2))).toEqual({ ok: false, reason: 'unrepresentable-input', restoreSelection: selection(1, 3), restoreValue: 'abcd' });
  });

  it('refuses transpose because one replacement cannot preserve both source run styles', () => {
    expect(deriveTextInputSplice(before('ab', 'insertTranspose', 2), 'ba', selection(2))).toEqual({ ok: false, reason: 'unsupported-input-type', restoreSelection: selection(2), restoreValue: 'ab' });
  });

  it('replaces the live composition when a dead-key or IME step rewrites text before a collapsed caret', () => {
    const deadKey = { ...before('Hello \u00b4', 'insertCompositionText', 7), isComposing: true, compositionRange: { start: 6, end: 7 } };
    expect(deriveTextInputSplice(deadKey, 'Hello \u00e9', selection(7))).toMatchObject({ ok: true, mutation: { selectionBefore: selection(7), splice: { start: 6, end: 7, insert: '\u00e9' } } });
    const conversion = { ...before('a\u306bb', 'insertCompositionText', 2), isComposing: true, compositionRange: { start: 1, end: 2 } };
    expect(deriveTextInputSplice(conversion, 'a\u65e5\u672cb', selection(3))).toMatchObject({ ok: true, mutation: { splice: { start: 1, end: 2, insert: '\u65e5\u672c' } } });
  });

  it('accepts the WebKit composition commit and cancel input types', () => {
    const commit = { ...before('a\u306bb', 'insertFromComposition', 2), compositionRange: { start: 1, end: 2 } };
    expect(deriveTextInputSplice(commit, 'a\u65e5\u672cb', selection(3))).toMatchObject({ ok: true, mutation: { splice: { start: 1, end: 2, insert: '\u65e5\u672c' } } });
    for (const inputType of ['deleteCompositionText', 'deleteByComposition']) {
      const removal = { ...before('Hello \u00b4', inputType, 7), compositionRange: { start: 6, end: 7 } };
      expect(deriveTextInputSplice(removal, 'Hello ', selection(6))).toMatchObject({ ok: true, mutation: { splice: { start: 6, end: 7, insert: '' } } });
    }
  });

  it('cancels a composition whose emptied preedit sat before a collapsed caret', () => {
    const cancel = { ...before('Hello \u00b4!', 'insertCompositionText', 7), data: '', isComposing: true, compositionRange: { start: 6, end: 7 } };
    expect(deriveTextInputSplice(cancel, 'Hello !', selection(6))).toMatchObject({ ok: true, mutation: { splice: { start: 6, end: 7, insert: '' } } });
  });

  it('ignores a composition range outside composition input and refuses one that disagrees with the result', () => {
    const typed = { ...before('Hello \u00b4', 'insertText', 7), compositionRange: { start: 6, end: 7 } };
    expect(deriveTextInputSplice(typed, 'Hello \u00e9', selection(7))).toMatchObject({ ok: false, reason: 'unrepresentable-input' });
    const stale = { ...before('Hello \u00b4', 'insertCompositionText', 7), isComposing: true, compositionRange: { start: 0, end: 1 } };
    expect(deriveTextInputSplice(stale, 'Hello \u00e9', selection(7))).toMatchObject({ ok: false, reason: 'unrepresentable-input' });
    const removalThatInserts = { ...before('Hello \u00b4', 'deleteCompositionText', 7), compositionRange: { start: 6, end: 7 } };
    expect(deriveTextInputSplice(removalThatInserts, 'Hello x', selection(7))).toMatchObject({ ok: false, reason: 'unrepresentable-input' });
    const malformed = { ...before('ab', 'insertCompositionText', 1), compositionRange: { start: 1, end: 9 } };
    expect(deriveTextInputSplice(malformed, 'ab', selection(1))).toMatchObject({ ok: false, reason: 'invalid-selection' });
  });
});

describe('nextCompositionRange', () => {
  it('tracks the preedit span across a minimal splice and a full replacement', () => {
    expect(nextCompositionRange({ start: 6, end: 6 }, { start: 6, end: 6, insert: '\u00b4' })).toEqual({ start: 6, end: 7 });
    expect(nextCompositionRange({ start: 0, end: 1 }, { start: 1, end: 1, insert: 'h' })).toEqual({ start: 0, end: 2 });
    expect(nextCompositionRange({ start: 1, end: 2 }, { start: 1, end: 2, insert: '\u65e5\u672c' })).toEqual({ start: 1, end: 3 });
    expect(nextCompositionRange({ start: 6, end: 7 }, { start: 6, end: 7, insert: '' })).toEqual({ start: 6, end: 6 });
  });
});
