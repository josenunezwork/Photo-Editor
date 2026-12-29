import { expect, it } from 'vitest';

import { FIRST_BREAKS, breaksInTheSameSecond, breaksWithWorkBetween, brokenPromises, makeWorld } from './everyRecoveryBreak.testing';

makeWorld();

it('two breaks with work between them lose no stored work', async () => {
  expect((await brokenPromises(breaksWithWorkBetween(1))).join('\n')).toBe('');
});

it('two breaks within the same second lose no stored work', async () => {
  expect((await brokenPromises(breaksInTheSameSecond())).join('\n')).toBe('');
});

it.each(FIRST_BREAKS)('%s, and two more breaks with work between them lose no stored work', async (first) => {
  expect((await brokenPromises(breaksWithWorkBetween(2, [first]))).join('\n')).toBe('');
});
