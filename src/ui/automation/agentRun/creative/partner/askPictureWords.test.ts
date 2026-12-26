// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { asksForNewPicture, markMeaning } from '@/lib/automation/generalImage/newPictureRequest';
import { readAskPictureWords } from './askPictureWords';
import { useAskEngineTurnBox } from './useAskEngineTurnBox';

// The card, the part that is sent and the engine all follow this. A thing read as a limit comes back cut at the stroke, and paid for.
it.each([
  ['this-one', ['paint this wall light blue', 'make that chair red', 'make the whole wall blue', 'make her dress blue', 'close this door', 'Make the background a beach. That is done. The floor too.']],
  ['limit', ['make this blue', 'make this light blue', 'make this corner green', 'make this area look old', 'make the whole photo look like winter']],
  ['take-out', ['remove this man', 'take this lamp away', 'make that sign disappear']],
  ['background', ['make the background a beach', 'I want a beach background', 'change the plain white background to a beach', 'use a forest as the background']],
  ['put-here', ['put a vase in the background', 'replace the background people with trees']],
] as const)('reads a stroke beside the words as %s', (meaning, sentences) => {
  expect(sentences.map(words => [words, asksForNewPicture(words), markMeaning(words)])).toEqual(sentences.map(words => [words, true, meaning]));
});

// Left unread, the first ones opened the planner's card, at many times the price of one picture. The others cost nothing on the device.
it.each([
  [true, ['make the background a beach', 'make him bald', 'make the floor marble', 'the sofa should be blue', 'have her smile', 'I want a cat on the sofa', "I don't want him in the picture", 'get the car out of the picture',
    'the car should go', 'turn off the tv', 'fix her hair', 'add 3 xmas trees', 'can you take this out?', 'beach background please', 'switch the background to a city street']],
  [false, ['make the background a lighter gray', 'make the walls upright', 'make her teeth whiter', 'make all the photos match', 'I want a warmer look', "I don't want the photo darker", 'lower the highlights', 'remove the color cast',
    'change the format to png', 'set the opacity to 50%', 'add a white border', 'show the grid', 'move the layer up', 'select background', 'white backdrop', 'replace the background with this image']],
] as const)('takes the words for a wish only a new picture can show: %s', (asks, sentences) => {
  expect(sentences.filter(words => asksForNewPicture(words) !== asks)).toEqual([]);
});

// Read as the next request, words keep the picture that waits, so a person who turned it down got it anyway.
describe('words over a picture that waits for Keep', () => {
  it.each([
    'another one', 'Another', 'a different one', 'one more time', 'One more try, please', 'try another one', 'Show me a different version',
    'give me another picture', 'Can I see another one?', 'make a new one', 'no, try again', 'Try it again', 'do it once more', 'redo that', 'different one!',
  ])('asks for the same once more: %s', text => {
    expect(readAskPictureWords(text)).toBe('again');
  });

  it.each([
    'another lamp on the table', 'add another one next to it', 'a different wall colour', 'one more chair by the window', 'a new sofa',
    'now the can too', 'make the wall a different colour', 'show the time on the clock', 'take the picture off the wall', 'give her a different hat', 'put a new lamp there',
  ])('goes on from the picture: %s', text => {
    expect(readAskPictureWords(text)).toBeNull();
  });

  it('neither keeps nor throws away a picture that the words only turn down', () => {
    expect(['again but brighter', 'not like that', 'no, the lamp instead', 'try it again with a vase'].map(readAskPictureWords)).toEqual(Array(4).fill('turns-down'));
  });

  // Sent as a request of their own, they opened the planner's card, at many times the price of the picture asked for.
  it('asks for the same request again where its picture did not come or was discarded', () => {
    const again = vi.fn(), putAway = vi.fn(), finish = vi.fn(), undo = vi.fn(), submit = vi.fn(), clear = vi.fn();
    const send = (text: string, turn: Partial<Parameters<typeof useAskEngineTurnBox>[0]>) => {
      const { result } = renderHook(() => useAskEngineTurnBox({ open: true, text, canSubmit: true, disabledReason: null, engineStartShown: false, onEngineFollowUp: undefined,
        isComposing: () => false, clear, submit, ...turn }));
      expect(result.current.canSubmit).toBe(true);
      result.current.send();
    };
    send('try again', { engineNothingToStart: { putAway, again } });
    send('another one', { engineDiscard: { finish, undo, again, refusal: () => 'not a request' } });
    expect(again).toHaveBeenCalledTimes(2);
    expect(clear).toHaveBeenCalledTimes(2);
    expect([putAway, finish, undo, submit].some(called => called.mock.calls.length > 0)).toBe(false);
    send('take the lamp off the table', { engineNothingToStart: { putAway, again } });
    expect(putAway).toHaveBeenCalledOnce();
    expect(again).toHaveBeenCalledTimes(2);
  });
});
