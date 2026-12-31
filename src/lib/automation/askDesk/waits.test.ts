import { expect, it } from 'vitest';
import { openWaits } from './waits';

it('counts each moment of waiting once, however many wait', async () => {
  let now = 0, first: () => void = () => undefined, second: () => void = () => undefined;
  const waits = openWaits(() => now), one = waits.during(() => new Promise<void>((done) => { first = done; }))(), two = waits.during(() => new Promise<void>((done) => { second = done; }))();
  now = 5; first(); await one;
  now = 9; expect(waits.ms()).toBe(9);
  second(); await two;
  now = 20; expect(waits.ms()).toBe(9);
});
