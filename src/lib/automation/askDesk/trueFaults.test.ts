import { describe, expect, it } from 'vitest';

import type { Finished } from '@/lib/automation/askLook/look';
import type { Pixels } from '@/lib/automation/askChain/types';

import { closeAsk } from './closeLook';
import { isOnlyThere, trueFaults } from './trueFaults';

const plain = (tone = 120, width = 400, height = 300): Pixels => ({ width, height, data: new Uint8ClampedArray(width * height * 4).map((_, n) => (n % 4 === 3 ? 255 : tone)) });
const box = { left: 100, top: 100, right: 120, bottom: 120 }, small = { place: { box, shown: box }, why: 'a dark line' } as never, whole = { place: null, why: 'the cup is still blue' };
const one = (now = plain(), before: Pixels | null = plain()): Finished => ({ name: 'a.jpg', now, before, given: before }) as unknown as Finished;
const says = (...there: readonly boolean[]) => (): Promise<{ text: string; usd: number }> => Promise.resolve({ text: JSON.stringify({ places: there.map((is, n) => ({ place: n + 1, shows: '', there: is, plain: is })) }), usd: 0.01 });

describe('what an eye named, looked at from close by', () => {
  it('keeps what is seen there, drops what is neither seen nor measured, and leaves what is no small place', async () => {
    expect(await trueFaults({ wish: 'red', one: one(), doubts: [whole, small], eye: says(true) })).toEqual({ doubts: [whole, small], dropped: [], usd: 0.01 });
    expect(await trueFaults({ wish: 'red', one: one(), doubts: [whole, small], eye: says(false) })).toEqual({ doubts: [whole], dropped: [small], usd: 0.01 });
  });
  it('drops nothing when no answer can be read, and asks nobody when there is no small place', async () => {
    expect((await trueFaults({ wish: 'red', one: one(), doubts: [small], eye: () => Promise.resolve({ text: 'sorry', usd: 0 }) })).doubts).toEqual([small]);
    expect(await trueFaults({ wish: 'red', one: one(), doubts: [whole], eye: () => Promise.reject(new Error('asked')) })).toEqual({ doubts: [whole], dropped: [], usd: 0 });
  });
  it('shows the photo beside it only where both are of one size', () => {
    const shown = (before: Pixels | null): number => closeAsk('red', [{ before, now: plain(), box, why: 'a line' }]).said.filter(({ is }) => is === 'picture').length;
    expect([shown(plain()), shown(plain(120, 200, 100)), shown(null)]).toEqual([2, 1, 1]);
  });
  it('says how much of a place nobody touched, for beside a new color an old one looks duller', () => {
    const now = plain(); for (let y = 100; y < 120; y += 1) for (let x = 100; x < 105; x += 1) now.data[(y * 400 + x) * 4] = 9;
    expect(closeAsk('red', [{ before: plain(), now, box, why: 'gray' }]).said.map((one) => (one.is === 'words' ? one.text : '')).join(' ')).toContain('Of place 1 75 % is the very same');
  });
  it('knows a mend at the named place from one that changed more', () => {
    const near = plain(), far = plain();
    near.data[(130 * 400 + 130) * 4] = 9; far.data[(290 * 400 + 390) * 4] = 9;
    expect([isOnlyThere(plain(), near, [box]), isOnlyThere(plain(), far, [box]), isOnlyThere(plain(), plain(120, 300, 400), [box])]).toEqual([true, false, false]);
    // A place that takes a good part of the picture is looked at whole.
    expect(isOnlyThere(plain(), near, [{ left: 0, top: 0, right: 200, bottom: 200 }])).toBe(false);
  });
});
