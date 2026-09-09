import { describe, expect, it } from 'vitest';

import { deriveTextInputSplice, type TextInputBeforeInput, type TextInputSelection } from './textInputSplice';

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
});
