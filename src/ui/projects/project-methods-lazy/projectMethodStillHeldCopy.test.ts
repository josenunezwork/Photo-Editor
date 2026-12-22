import { expect, it } from 'vitest';
import { noDraftLine } from './projectMethodStillHeldCopy';

const small = ['source-enlargement-required'];

it('says the one reason nothing was made, in the page\'s words', () => {
  expect(noDraftLine('smaller-result', 0, 2, [small, small])).toBe(' Product too small even for a smaller result.');
  expect(noDraftLine('keep-size', 0, 1, [small])).toBe(' Product too small at its own size.');
  expect(noDraftLine('smaller-result', 0, 1, ['photo-unreadable'])).toBe(' Photo could not be read.');
  expect(noDraftLine('smaller-result', 0, 1, ['photo-changed'])).toBe(' Edited since the run.');
});

it('says why the rest got no draft when only some did, with a number per reason', () => {
  expect(noDraftLine('smaller-result', 2, 3, ['photo-unreadable'])).toBe(' 1 got no draft: Photo could not be read.');
  expect(noDraftLine('smaller-result', 1, 4, [small, 'photo-changed', small]))
    .toBe(' 3 got no draft: Product too small even for a smaller result (2), Edited since the run (1).');
});

it('never gives a reason it was not told, and its numbers add up to the photos left', () => {
  expect(noDraftLine('smaller-result', 3, 3)).toBe('');
  expect(noDraftLine('smaller-result', 0, 2)).toBe('');
  expect(noDraftLine('smaller-result', 1, 3)).toBe(' 2 got no draft.');
  for (const unknown of ['moved-on', 'not-saved', []] as const) {
    expect(noDraftLine('smaller-result', 0, 2, [small, unknown]))
      .toBe(' Product too small even for a smaller result (1), Reason not known (1).');
  }
});
