import { describe, expect, it } from 'vitest';

import type { CutEye } from '@/lib/automation/cutTool/cutEye';

import { leftOut, lookAtCut } from './lookAtCut';
import type { Pixels } from './types';

const SIZE = 300, WHITE = [255, 255, 255] as const;
/** A dark plate with a hole on white; beside it a small dark disc, and a soft shadow below. The cut has the hole filled. */
function plate({ hasDisc = false } = {}): { photo: Pixels; cover: Uint8Array } {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4).fill(255), cover = new Uint8Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
    const p = y * SIZE + x, isPlate = x >= 60 && x < 200 && y >= 60 && y < 200, isHole = Math.hypot(x - 130, y - 130) < 18, isDisc = hasDisc && Math.hypot(x - 235, y - 100) < 15, shade = y >= 200 && x >= 60 && x < 200 ? Math.max(0, 140 - (y - 200) * 2) : 0;
    if (isPlate) cover[p] = 255;
    const level = (isPlate && !isHole) || isDisc ? 40 : 255 - shade;
    data.set([level, level, level], p * 4);
  }
  return { photo: { width: SIZE, height: SIZE, data }, cover };
}
const on = (): AbortSignal => new AbortController().signal;
/** Says of every place the next of `said`, and finds the whole all right. */
const eyeSaying = (said: string[]): CutEye => ({ page }) => Promise.resolve(page.includes('"places"') ? JSON.stringify({ places: [{ see: 'x', is: said.shift() }] }) : '{"why": "nothing", "whole": "yes", "only": "yes"}');

describe('the close look at a cut of a set', () => {
  it('opens a hole that still shows the old ground when it is seen so twice, and leaves the rest as it was', async () => {
    const { cover, photo } = plate(), { opened, wrong } = await lookAtCut(photo, cover, WHITE, 'a plate', eyeSaying(['background', 'background']), on());
    expect(wrong).toBeNull(); expect(opened![130 * SIZE + 130]).toBe(0); expect(opened![80 * SIZE + 80]).toBe(255); expect(cover[130 * SIZE + 130]).toBe(255);
  });
  it('changes nothing when the second look says that it is a part of the product', async () => {
    const { cover, photo } = plate();
    expect(await lookAtCut(photo, cover, WHITE, 'a plate', eyeSaying(['background', 'thing']), on())).toEqual({ opened: null, wrong: null });
  });
  it('sees a piece that the cut left behind on an even ground, and takes no soft shadow for one', async () => {
    const { cover, photo } = plate({ hasDisc: true });
    expect(leftOut(photo, cover, WHITE)).toHaveLength(1); expect(leftOut(plate().photo, cover, WHITE)).toHaveLength(0);
    expect((await lookAtCut(photo, cover, WHITE, 'a plate', eyeSaying(['thing', 'thing', 'thing', 'thing']), on())).wrong).toBe('a part of it is missing');
  });
});
