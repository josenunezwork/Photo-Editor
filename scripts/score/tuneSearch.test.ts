import { describe, expect, it } from 'vitest';
import { climb, type Place } from './tuneSearch';

describe('climb', () => {
  it('finds the top of a narrow, slanted hill and does the same again', async () => {
    const run = async () => {
      let best: Place = [], top = -Infinity, tried = 0;
      const score = ([a = 0, b = 0, c = 0]: Place) => -(((a - 0.7) + (b - 0.2)) ** 2) - 100 * ((a - 0.7) - (b - 0.2)) ** 2 - (c - 0.4) ** 2;
      await climb([0.3, 0.8, 0.9], 0.2, 7, places => Promise.resolve(places.map(place => { const s = score(place); tried += 1; if (s > top) { top = s; best = place; } return s; })), () => tried < 1500);
      return best;
    };
    const found = await run();
    [0.7, 0.2, 0.4].forEach((want, i) => { expect(found[i]).toBeCloseTo(want, 2); });
    expect(await run()).toEqual(found);
  });
});
