import { expect, it } from 'vitest';
import { isAliveAlone } from './thingOrPerson';

const W = 20, H = 20, N = W * H, frame = { width: W, height: H, rgba: new Uint8Array(N * 4).fill(90) };
const alpha = Uint8Array.from({ length: N }, (_, i) => (i % W >= 5 && i % W < 15 ? 255 : 0)), half = alpha.map((value, i) => (i % W < 10 ? value : 0));

it('takes for alive only what is marked all over and is mostly hair and skin, cut out by itself', async () => {
  const says = (people: Uint8Array | null, body: number) => isAliveAlone(frame, alpha, async ({ rgba }) => { expect([rgba[0], rgba[5 * 4]]).toEqual([255, 90]); return people; }, async () => body);
  expect(await says(alpha, 0.65)).toBe(true);
  // A lamp marked all over with some skin in it, a mug with much of it here and there, and a photo nobody is in.
  expect(await says(alpha, 0.35)).toBe(false);
  expect(await says(half, 1.3)).toBe(false);
  expect(await says(null, 0)).toBe(false);
});
