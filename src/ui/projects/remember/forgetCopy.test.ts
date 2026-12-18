import { describe, expect, it } from 'vitest';

import type { ForgetOutcome, PutBackRefusal } from '@/lib/automation/project/record/forgetRememberedFix';

import { FORGET_COPY, forgetResultSentence } from './forgetCopy';

const outcome = (putBack: number, rows: readonly [PutBackRefusal, 'draft' | 'kept'][] = [], forgotten = true): ForgetOutcome => ({
  forgotten, putBack, notPutBack: rows.map(([why, now], index) => ({ refId: `photo-${index}`, why, now })),
});

describe('the dialog sentences', () => {
  it('names the choice in the title', () => {
    expect(FORGET_COPY.title('keep-size')).toBe('Forget “small photos keep their own size”?');
    expect(FORGET_COPY.title('smaller-result')).toBe('Forget “small photos get a smaller result”?');
  });

  it('leaves out a line whose count is 0 and has exact singular and plural forms', () => {
    expect([FORGET_COPY.drafts(0), FORGET_COPY.kept(0), FORGET_COPY.exported([])]).toEqual([null, null, null]);
    expect(FORGET_COPY.changed(1)).toBe('It changed 1 photo.');
    expect(FORGET_COPY.changed(5)).toBe('It changed 5 photos.');
    expect(FORGET_COPY.drafts(1)).toBe('1 is a draft. It goes back to “need you”.');
    expect(FORGET_COPY.drafts(3)).toBe('3 are drafts. They go back to “need you”.');
    expect(FORGET_COPY.kept(1)).toBe('1 is kept. It goes back to how it was, as Undo does.');
    expect(FORGET_COPY.kept(2)).toBe('2 are kept. They go back to how they were, as Undo does.');
    expect(FORGET_COPY.putBack(5)).toBe('Forget and Put Back 5');
    expect(FORGET_COPY.working(3, 5)).toBe('Putting back 3 of 5…');
  });

  it('names up to three exported files, then how many more, with no date', () => {
    expect(FORGET_COPY.exported(['mug-014.jpg'])).toBe('1 of those was exported: mug-014.jpg. That file is not touched.');
    expect(FORGET_COPY.exported(['a.jpg', 'b.jpg'])).toBe('2 of those were exported: a.jpg, b.jpg. Those files are not touched.');
    expect(FORGET_COPY.exported(['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg', 'e.jpg', 'f.jpg', 'g.jpg']))
      .toBe('7 of those were exported: a.jpg, b.jpg, c.jpg and 4 more. Those files are not touched.');
  });
});

describe('the result sentence', () => {
  it('says how many went back', () => {
    expect(forgetResultSentence(outcome(5), true)).toBe('Forgotten. 5 photos were put back.');
    expect(forgetResultSentence(outcome(1), true)).toBe('Forgotten. 1 photo was put back.');
    expect(forgetResultSentence(outcome(0), false)).toBe('Forgotten. It is not used from now on.');
  });

  it('says why a photo stayed, once per reason, singular and plural', () => {
    expect(forgetResultSentence(outcome(4, [['edited', 'kept']]), true))
      .toBe('Forgotten. 4 photos were put back. 1 kept photo could not go back because it was edited since. It stays as it is.');
    expect(forgetResultSentence(outcome(3, [['editor-open', 'kept'], ['editor-open', 'kept'], ['not-saved', 'kept']]), true))
      .toBe('Forgotten. 3 photos were put back. 2 kept photos could not go back because their editors are open. They stay as they are.'
        + ' 1 kept photo could not go back because this device could not save it. It stays as it is.');
    expect(forgetResultSentence(outcome(0, [['not-saved', 'draft'], ['not-saved', 'draft']]), true))
      .toBe('Forgotten. No photo was put back. 2 drafts could not go back because this device could not save them. They stay as they are.');
  });

  it('asks the person to press Forget again when the choice could not be turned off', () => {
    expect(forgetResultSentence(outcome(5, [], false), true))
      .toBe('5 photos were put back, but this choice could not be forgotten. Press Forget again.');
    // Only some went back: the sentence counts those, never "the photos".
    expect(forgetResultSentence(outcome(1, [['edited', 'kept']], false), true))
      .toBe('1 photo was put back, but this choice could not be forgotten. Press Forget again.');
    expect(forgetResultSentence(outcome(0, [], false), false)).toBe('This choice could not be forgotten. Press Forget again.');
  });
});

describe('the words on screen', () => {
  const FORBIDDEN = ['kind', 'rule', 'taught', 'learned', 'proof', 'proven', 'held', 'brief', 'delivery', 'step', 'tool',
    'computed', 'generated', 'free', 'confidence', 'shelf', 'stale', 'per cent', 'check', 'fixed', 'corrected', 'date', 'dated'];
  const reasons: PutBackRefusal[] = ['edited', 'editor-open', 'not-saved'];

  it('never uses a word from the list, a per cent sign or a date, for counts 0, 1, 2 and 12', () => {
    const sentences: string[] = [FORGET_COPY.cancel, FORGET_COPY.forgetOnly, FORGET_COPY.forgottenNow, FORGET_COPY.notForgotten,
      FORGET_COPY.putBackNotForgotten(1), FORGET_COPY.putBackNotForgotten(12), FORGET_COPY.title('keep-size'), FORGET_COPY.title('smaller-result')];
    for (const count of [0, 1, 2, 12]) {
      const names = Array.from({ length: count }, (_, index) => `photo-${index}.jpg`);
      sentences.push(FORGET_COPY.changed(count), FORGET_COPY.putBack(count), FORGET_COPY.working(count, 12));
      for (const line of [FORGET_COPY.drafts(count), FORGET_COPY.kept(count), FORGET_COPY.exported(names)]) if (line) sentences.push(line);
      for (const why of reasons) for (const now of ['draft', 'kept'] as const) {
        sentences.push(forgetResultSentence(outcome(count, Array.from({ length: count }, () => [why, now] as [PutBackRefusal, 'draft' | 'kept'])), true));
      }
    }
    for (const sentence of sentences) {
      for (const word of FORBIDDEN) expect(sentence).not.toMatch(new RegExp(`\\b${word}\\b`, 'i'));
      expect(sentence).not.toMatch(/%|\d{4}-\d{2}-\d{2}|\b\d{1,2}:\d{2}\b/);
    }
  });
});
