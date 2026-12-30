import { expect, it } from 'vitest';
import { changeTo, find, SURE } from './frontDoors';
import { change, fill } from './pictures';

/** A pale upright thing whose right side fades nearly into the ground, as a candle does. */
const scene = change(fill(240, 240, '#c8b8a6'), (r, g, b, a, x, y) => (x >= 80 && x < 160 && y >= 50 && y < 200 ? [246 - (x - 80) * 0.25, 240 - (x - 80) * 0.3, 228 - (x - 80) * 0.35, 255] : [r, g, b, a]));

it('finds a shaded thing whole by its box, and says that it is sure', async () => {
  const thing = await find(scene, 'the candle', [70, 38, 172, 212]);
  expect(thing.sure).toBeGreaterThan(SURE);
  expect(Math.abs(thing.mask.size - 80 * 150)).toBeLessThan(400);
});

it('does not color what it is not sure of, unless told that somebody has looked', async () => {
  const thing = { ...await find(scene, 'the candle', [70, 38, 172, 212]), sure: 0.3 };
  expect(() => changeTo(scene, thing, { color: '#7c1f2b' })).toThrow('is not sure (0.30)');
  expect(changeTo(scene, thing, { color: '#7c1f2b', anyway: true }).look).toHaveLength(1);
});
