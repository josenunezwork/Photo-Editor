import { expect, it } from 'vitest';

import type { Step } from './passes';
import { unmadeIn, withoutThem } from './withoutOne';

const files = ['a.jpg', 'b.jpg', 'c.jpg'], refused = { tool: 'cutOut', words: 'the left tin, whole' } as unknown as Step;
const outcome = (...names: string[]) => ({ answer: { did: 'done', value: null, say: 'All done.' }, results: names.map((name) => ({ kind: 'picture', name })) }) as unknown as Parameters<typeof withoutThem>[0];

it('gives the good photos of a set and names the one that failed, with what stood in the way', () => {
  const left = withoutThem(outcome('white/a.png', 'white/b.png', 'white/c.png'), files, new Map([['b.jpg', refused]]));
  expect(left?.results.map(({ name }) => name)).toEqual(['white/a.png', 'white/c.png']);
  expect(left?.answer?.say).toMatch(/^Done for 2 photos\. Not done: b\.jpg, because the left tin could not be cut out cleanly\./u);
  expect(withoutThem(outcome('white/b.png'), files, new Map([['b.jpg', refused]]))).toBeNull();
});

it('hears that one of all was left out without a word', () => {
  expect(unmadeIn('Put them all on white', files, outcome('white/a.png', 'white/b.png')).map(({ name }) => name)).toEqual(['c.jpg']);
  expect(unmadeIn('Put the first on white', files, outcome('white/a.png', 'white/b.png'))).toEqual([]);
  // A few that were picked are no fault; a later program that mended only one of them is.
  expect([unmadeIn('Put them all on white', files, outcome('white/c.png')).length, unmadeIn('Put them all on white', files, outcome('white/c.png'), true).length]).toEqual([0, 2]);
});
