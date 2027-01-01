import { expect, it } from 'vitest';

import { whoseIs } from './askWhose';

const PHOTOS = ['mug.jpg', 'blue mug.jpg', '1.jpg', '11.jpg', 'a+b (2).jpg'], SOURCES = new Map<string, string | null>([...PHOTOS.map((name) => [name, name] as const), ['lent.jpg', null], ['mug-new.jpg', 'mug.jpg'], ['all.jpg', null]]);

it.each([
  ['mug.jpg: the photo cuts it off', ['mug.jpg']], ['in mug-new.jpg “thing” leans', ['mug.jpg']], ['blue mug.jpg: it is soft', ['blue mug.jpg']], ['11.jpg: it is soft', ['11.jpg']],
  ['a+b (2).jpg and 1.jpg are soft', ['1.jpg', 'a+b (2).jpg']], ['in all.jpg these words run off the page', []], ['it is soft. That is about lent.jpg', []], ['lent.jpg is on mug.jpg', []], ['it is soft', []], ['old-11.jpg is no photo of these', []],
])('%s', (sentence, whose) => {
  const { of, unnamed } = whoseIs([sentence], SOURCES, PHOTOS.length);
  expect([PHOTOS.filter((name) => of(name).length).sort(), unnamed]).toEqual([whose, whose.length ? '' : sentence]);
});

it('of one photo alone all is said of it', () => {
  expect(whoseIs(['it is soft'], new Map(), 1).of('mug.jpg')).toEqual(['it is soft']);
});
