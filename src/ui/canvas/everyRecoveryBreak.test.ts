import { expect, it } from 'vitest';

import { breaksWithWorkBetween, brokenPromises, makeWorld } from './everyRecoveryBreak.testing';

makeWorld();

it('whatever breaks after whatever else, no stored work is lost and leaving asks when it must', async () => {
  expect((await brokenPromises(breaksWithWorkBetween(1))).join('\n')).toBe('');
});
