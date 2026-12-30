import { describe, expect, it } from 'vitest';
import { readAskSetRequest } from './setRequestCompiler';
import { wishWithVerb, withoutTellDoubtful } from './spokenSetWish';

const read = (text: string) => readAskSetRequest(text, { hasOpenDocument: false, availableSetCount: 300 });

describe('a wish that ends in "tell me which are doubtful"', () => {
  it.each([
    'all photos square on white, tell me which are doubtful',
    'put them all square on white and tell me which ones are doubtful',
    'put all photos square on white and show me the ones you are not sure about',
    'put all photos square on white. Tell me which ones need a look.',
    'put all photos square on white, then mark the ones that need checking',
    'put all photos square on white and let me know which ones didn’t work',
    '300 photos square on white, tell me which are doubtful',
  ])('is the wish alone: %s', text => {
    expect(read(text)).toMatchObject({ engineStepWords: null, backgroundFill: { label: 'White', frameShape: 'square' }, originalText: text });
  });

  it.each(['show me the photos', 'make the bad ones brighter', 'tell me which are doubtful', 'remove the label and show the wrong side', 'mark the photos red'])(
    'leaves other words alone: %s', text => { expect(withoutTellDoubtful(text)).toBe(text); });
});

it('takes a number of photos for all of them only where it is all of them', () => {
  expect(wishWithVerb('300 photos square on white', 300)).toBe('put all photos square on white');
  expect(wishWithVerb('12 photos square on white', 300)).toBeNull();
  expect(wishWithVerb('remove the photos on white', 300)).toBeNull();
});
