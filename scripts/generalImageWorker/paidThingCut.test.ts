import { PNG } from 'pngjs';
import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { paidThingCut } from './paidThingCut';

const S = 1024, signal = new AbortController().signal, isThing = (x: number, y: number): boolean => x >= 300 && x < 720 && y >= 260 && y < 800;
const photo: Pixels = { width: S, height: S, data: Uint8ClampedArray.from({ length: S * S * 4 }, (_, i) => { const p = i >> 2, x = p % S, y = Math.floor(p / S), c = i & 3; return c === 3 ? 255 : isThing(x, y) ? [150 + (x * 5 + y * 3) % 60, 60 + (x * 3 + y * 7) % 50, 50][c]! : 225; }) };
/** What a service would send back: the photo's own colors, the thing alone, all of it moved by some pixels. */
const answer = (by: number): unknown => {
  const png = new PNG({ width: S, height: S });
  for (let y = 0; y < S; y += 1) for (let x = 0; x < S; x += 1) { const from = (y * S + Math.max(0, x - by)) * 4, at = (y * S + x) * 4; for (let c = 0; c < 3; c += 1) png.data[at + c] = photo.data[from + c]!; png.data[at + 3] = isThing(x - by, y) ? 255 : 0; }
  return { outputs: [{ type: 'image', mime_type: 'image/png', data: PNG.sync.write(png).toString('base64') }] };
};

it('gives the outline of an answer that shows this photo, and refuses one that was moved', async () => {
  const why: string[] = [], mask = await paidThingCut(() => Promise.resolve(answer(0)), (one) => { why.push(one); })(photo, 'the box', signal);
  expect(why).toEqual([]);
  expect(mask!.reduce((sum, value) => sum + Number(value >= 128), 0) / (420 * 540)).toBeCloseTo(1, 1);
  expect(await paidThingCut(() => Promise.resolve(answer(4)), (one) => { why.push(one); })(photo, 'the box', signal)).toBeNull();
  expect(await paidThingCut(() => Promise.resolve({}), (one) => { why.push(one); })(photo, 'the box', signal)).toBeNull();
  expect(why).toEqual([expect.stringMatching(/shift|mismatch/u), 'no-image']);
});
