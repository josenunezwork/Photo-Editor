import { expect, it } from 'vitest';
import type { AskMessage } from './askPresentationTypes';
import { readAskProjectSetWords } from './askSetProjectWords';
import { ASK_FIX_TURN } from './askSetReplies';
import { ASK_SET_REVIEW_COPY } from './askSetReviewCopy';

const turn = (text: string, reply: string | undefined, patch: Partial<AskMessage> = {}): AskMessage => ({ id: text, role: 'user', text, ...(reply === undefined ? {} : { reply }), ...patch });

it('repeats the last request a set was made from, never a change to its drafts or a question', () => {
  const thread = [
    turn('make them cooler', 'Made all 6 cooler.'), turn('white background on the selected ones', 'Made 6 drafts on the grid.'),
    turn('a bit warmer', ASK_SET_REVIEW_COPY.replyAdjustedTiles([1, 2, 3, 4], 'a bit warmer')), turn('which ones are too dark?', 'None.'),
    turn('remove the shadows', 'These photos need the image engine.'), turn('do the same as last time', 'Made 6 drafts.'),
  ];
  const words = readAskProjectSetWords('do the same as last time', thread, 6);
  expect(words).toMatchObject({ kind: 'repeat', request: { summaryLabel: 'White background', scope: 'auto', engineStepWords: null } });
});

it('says there is nothing to repeat rather than guess', () => {
  expect(readAskProjectSetWords('same as last time', [turn('remove the shadows', 'These photos need the image engine.')], 6)).toEqual({ kind: 'repeat', request: null });
});

it('never reads a Check Consistency fix again as typed words', () => {
  const fix = turn('Match the brightness', 'Made 3 drafts on the grid.', { id: `${ASK_FIX_TURN}-1` });
  expect(readAskProjectSetWords('same as last time', [fix], 6)).toEqual({ kind: 'repeat', request: null });
  expect(readAskProjectSetWords('same as last time', [turn('make them cooler', 'Made all 6 cooler.'), fix], 6)).toMatchObject({ request: { originalText: 'make them cooler' } });
});

it('measures the set for a named photo, whichever way the others are called', () => {
  for (const words of ['make them all look like Photo 3', 'match the others to photo 3', 'make the rest look like the third photo', 'Match all the other photos to #3.']) {
    expect(readAskProjectSetWords(words, [], 6)).toMatchObject({ kind: 'match', match: { pattern: 3 } });
  }
  expect(readAskProjectSetWords('make the others brighter', [], 6)?.kind).not.toBe('match');
});
