import { expect, it } from 'vitest';

import { whoseIs } from './askWhose';

const made = new Map<string, string | null>([['mug-new.jpg', 'mug.jpg'], ['all.jpg', null]]), PHOTOS = ['mug.jpg', 'blue mug.jpg', '1.jpg', '11.jpg', 'a+b (2).jpg'];

it.each([
  ['mug.jpg: the photo cuts it off', ['mug.jpg']], ['in mug-new.jpg “thing” leans', ['mug.jpg']], ['blue mug.jpg: it is soft', ['blue mug.jpg']], ['11.jpg: it is soft', ['11.jpg']],
  ['a+b (2).jpg and 1.jpg are soft', ['1.jpg', 'a+b (2).jpg']], ['in all.jpg these words run off the page', []], ['the sizes do not match', []], ['old-11.jpg is no photo of these', []],
])('%s', (sentence, whose) => {
  const { of, ofSet } = whoseIs([sentence], PHOTOS, made);
  expect([PHOTOS.filter((name) => of(name).length).sort(), ofSet.length]).toEqual([whose, whose.length ? 0 : 1]);
});

it('of one photo alone all is said of it', () => {
  expect(whoseIs(['it is soft'], ['mug.jpg'], new Map()).of('mug.jpg')).toEqual(['it is soft']);
});
