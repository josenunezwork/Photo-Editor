import { expect, it } from 'vitest';

import { breaksInTheSameSecond, breaksWithWorkBetween, brokenPromises, makeWorld } from './everyRecoveryBreak.testing';

makeWorld();

it('two breaks with work between them lose no stored work', async () => {
  expect((await brokenPromises(breaksWithWorkBetween(1))).join('\n')).toBe('');
});

it('two breaks within the same second lose no stored work', async () => {
  expect((await brokenPromises(breaksInTheSameSecond())).join('\n')).toBe('');
});

it('three breaks with work between them lose no stored work', async () => {
  expect((await brokenPromises(breaksWithWorkBetween(2))).join('\n')).toBe('');
});
