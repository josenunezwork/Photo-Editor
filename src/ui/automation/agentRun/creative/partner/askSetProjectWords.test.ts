import { expect, it } from 'vitest';
import type { AskMessage } from './askPresentationTypes';
import { readAskProjectSetWords } from './askSetProjectWords';
import { ASK_FIX_TURN } from './askSetReplies';
import { ASK_SET_REVIEW_COPY, photoNumbers } from './askSetReviewCopy';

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

it('reads a change for the photos that look one way, and leaves words it cannot serve here', () => {
  expect(readAskProjectSetWords('brighten the dark ones', [], 6)).toMatchObject({ kind: 'looks', looks: 'dark', request: { scope: 'selection', originalText: 'brighten the dark ones', engineStepWords: null } });
  expect(readAskProjectSetWords('make the dark ones look like a painting', [], 6)).toBeNull();
  expect(readAskProjectSetWords('make them brighter', [], 6)).toBeNull();
});

it('writes photo numbers as a person would', () => {
  expect(photoNumbers([2])).toBe('#2');
  expect(photoNumbers([1, 2, 3])).toBe('#1, #2, #3');
  expect(photoNumbers([2, 4, 5, 6, 7, 9])).toBe('#2, #4–#7, #9');
  expect(photoNumbers(Array.from({ length: 60 }, (_, i) => i + 1))).toBe('#1–#60');
});
