import { describe, expect, it } from 'vitest';

import type { Finished } from '@/lib/automation/askLook/look';
import type { Pixels } from '@/lib/automation/askChain/types';

import { closeAsk } from './closeLook';
import { isOnlyThere, staysAsItWas, trueFaults } from './trueFaults';

const plain = (tone = 120, width = 400, height = 300): Pixels => ({ width, height, data: new Uint8ClampedArray(width * height * 4).map((_, n) => (n % 4 === 3 ? 255 : tone)) });
const box = { left: 100, top: 100, right: 120, bottom: 120 }, small = { place: { box, shown: box }, why: 'a dark line' } as never, whole = { place: null, why: 'the cup is still blue' };
const one = (now = plain(), before: Pixels | null = plain()): Finished => ({ name: 'a.jpg', now, before, given: before }) as unknown as Finished;
const says = (...there: readonly boolean[]) => (): Promise<{ text: string; usd: number }> => Promise.resolve({ text: JSON.stringify({ places: there.map((is, n) => ({ place: n + 1, shows: is ? '' : 'a fold of the cloth', there: is, plain: is })) }), usd: 0.01 });

describe('what an eye named, looked at from close by', () => {
  it('keeps what is seen there, takes back what is neither seen nor measured with what is there instead, and leaves what is no small place', async () => {
    expect(await trueFaults({ wish: 'red', one: one(), doubts: [whole, small], eye: says(true) })).toEqual({ doubts: [whole, small], answered: [], usd: 0.01 });
    expect(await trueFaults({ wish: 'red', one: one(), doubts: [whole, small], eye: says(false) })).toEqual({ doubts: [whole], answered: [{ why: 'a dark line', instead: 'a fold of the cloth' }], usd: 0.01 });
  });
  it('keeps a remark that is taken back without a word, and calls a fault by its right name', async () => {
    const eye = (place: object) => (): Promise<{ text: string; usd: number }> => Promise.resolve({ text: JSON.stringify({ places: [{ place: 1, ...place }] }), usd: 0 }), left = async (place: object): Promise<readonly string[]> => (await trueFaults({ wish: 'red', one: one(), doubts: [small], eye: eye(place) })).doubts.map(({ why }) => why);
    expect([await left({ there: false, shows: ' ' }), await left({ there: true, shows: 'a crumb', is: 'A crumb of the old ground hangs at the ear.' })]).toEqual([['a dark line'], ['A crumb of the old ground hangs at the ear.']]);
  });
  it('drops nothing when no answer can be read, and asks nobody when there is no small place', async () => {
    expect((await trueFaults({ wish: 'red', one: one(), doubts: [small], eye: () => Promise.resolve({ text: 'sorry', usd: 0 }) })).doubts).toEqual([small]);
    expect(await trueFaults({ wish: 'red', one: one(), doubts: [whole], eye: () => Promise.reject(new Error('asked')) })).toEqual({ doubts: [whole], answered: [], usd: 0 });
  });
  it('shows the photo beside it only where both are of one size', () => {
    const shown = (before: Pixels | null): number => closeAsk('red', [{ before, now: plain(), box, why: 'a line' }]).said.filter(({ is }) => is === 'picture').length;
    expect([shown(plain()), shown(plain(120, 200, 100)), shown(null)]).toEqual([2, 1, 1]);
  });
  it('says how much of a place nobody touched, for beside a new color an old one looks duller', () => {
    const now = plain(); for (let y = 100; y < 120; y += 1) for (let x = 100; x < 105; x += 1) now.data[(y * 400 + x) * 4] = 9;
    expect(closeAsk('red', [{ before: plain(), now, box, why: 'gray' }]).said.map((one) => (one.is === 'words' ? one.text : '')).join(' ')).toContain('Of place 1 75 % is the very same');
  });
  it('measures the word that something which stays has another color, for brass looks gray beside red', async () => {
    // Blue cloth with a brass bar of 30 by 20 in it; the cloth is red now.
    const cloth = (color: readonly number[], bar: readonly number[]): Pixels => { const made = plain(); for (let p = 0; p < 400 * 300; p += 1) { const x = p % 400, y = Math.floor(p / 400), isBar = x >= 100 && x < 130 && y >= 100 && y < 120; for (let c = 0; c < 3; c += 1) made.data[p * 4 + c] = (isBar ? bar : color)[c]!; } return made; };
    const blue = [40, 60, 130] as const, red = [130, 30, 50], brass = [170, 130, 70] as const, gray = [123, 123, 123], place = { left: 80, top: 80, right: 150, bottom: 140 }, photo = cloth(blue, brass);
    expect([staysAsItWas(photo, cloth(red, brass), place, brass), staysAsItWas(photo, cloth(red, gray), place, brass)]).toEqual([true, false]);
    // A bar of the cloth's own hue cannot be told from it: nothing is measured.
    expect(staysAsItWas(cloth(blue, [60, 80, 150]), cloth(red, [60, 80, 150]), place, [60, 80, 150])).toBe(false);
    // A stain on the blue itself, beside brass that nobody touched: that is no part of another hue, and it is not taken back.
    expect([staysAsItWas(photo, cloth([70, 60, 90], brass), place, blue)]).toEqual([false]);
    const word = { place: { box: place, shown: place }, why: 'the brass turned gray' } as never, eye = (stays: string) => (): Promise<{ text: string; usd: number }> => Promise.resolve({ text: JSON.stringify({ places: [{ place: 1, shows: '', there: true, plain: true, stays }] }), usd: 0 });
    const left = async (now: Pixels, stays: string): Promise<number> => (await trueFaults({ wish: 'red', one: one(now, photo), doubts: [word], eye: eye(stays) })).doubts.length;
    expect([await left(cloth(red, brass), '#aa8246'), await left(cloth(red, brass), ''), await left(cloth(red, gray), '#aa8246')]).toEqual([0, 1, 1]);
  });
  it('knows a mend at the named place from one that changed more', () => {
    const near = plain(), far = plain();
    near.data[(130 * 400 + 130) * 4] = 9; far.data[(290 * 400 + 390) * 4] = 9;
    expect([isOnlyThere(plain(), near, [box]), isOnlyThere(plain(), far, [box]), isOnlyThere(plain(), plain(120, 300, 400), [box])]).toEqual([true, false, false]);
    // A place that takes a good part of the picture is looked at whole.
    expect(isOnlyThere(plain(), near, [{ left: 0, top: 0, right: 200, bottom: 200 }])).toBe(false);
  });
});
