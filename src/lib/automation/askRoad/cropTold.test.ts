import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import type { Looked } from '@/lib/automation/askLook/look';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

import { isBetterThanNo, withoutEmpty } from './bestLeft';
import { cropForRemoval, cropSaid, lostIn } from './cropTold';

const made = (width: number, height: number, light: (x: number, y: number) => number): Pixels => { const data = new Uint8ClampedArray(width * height * 4); for (let p = 0; p < width * height; p += 1) data.set([light(p % width, Math.floor(p / width)), 90, 60, 255], p * 4); return { width, height, data }; };
const waves = (x: number, y: number): number => 128 + 60 * Math.sin(x / 17 + y / 41) + 60 * Math.sin(y / 13 - x / 29), photo = made(360, 480, waves), topless = made(360, 360, (x, y) => waves(x, y + 120));

it('tells how much a crop takes away and at which side, and nothing of a picture that shows it all', () => {
  const lost = lostIn(photo, topless)!;
  expect([Math.abs(lost.top - 0.25) < 0.02, Math.abs(lost.bottom) < 0.02, cropSaid('a.png', lost).includes('25 % at the top')]).toEqual([true, true, true]);
  expect([lostIn(photo, photo), lostIn(photo, made(180, 240, (x, y) => waves(x * 2, y * 2))), cropSaid('a.png', null)]).toEqual([null, null, '']);
});

it('takes a crop for no answer where something was to be taken away, unless they spoke of a crop, a shape or an edge', () => {
  const lost = { left: 0, top: 0.2, right: 0, bottom: 0 }, is = (wish: string): boolean => cropForRemoval(wish, lost) !== null;
  expect(['Take the title at the top off', 'Remove the headline please', 'Get rid of the writing above the soap'].map(is)).toEqual([true, true, true]);
  expect(['Crop the title off', 'Remove the title and make it square', 'Remove the white border', 'Take the empty space at the top away', 'A 4:5 crop for Instagram', 'Make it brighter'].map(is)).toEqual([false, false, false, false, false, false]);
  expect(cropForRemoval('Remove the headline', null)).toBeNull();
});

it('hands out no empty picture, and the one before it in its place', async () => {
  const outcome = (one: Pixels): ProgramBoxOutcome => ({ answer: { did: 'done', value: null, say: 'Here it is.' }, printed: '', results: [{ kind: 'picture', name: 'new.png', width: one.width, height: one.height, bytes: new Uint8Array(one.data.buffer) }] }) as unknown as ProgramBoxOutcome;
  const good = outcome(photo), empty = outcome(made(360, 480, () => 255)), of = (all: ProgramBoxOutcome[]) => withoutEmpty('Take the label off', all, ['a.jpg'], () => Promise.resolve(photo));
  expect([await of([good, empty]), await of([empty, good])]).toEqual([good, good]);
  expect((await of([empty])).answer?.did).toBe('refuse');
});

it('prefers a result with a flaw in one place to a no, but not one that is not what they asked for', () => {
  const looks = (place: unknown): Looked[] => [{ name: 'a', doubts: [{ place, why: 'x', isMissed: true }], close: { places: [], isPair: false, ground: null } } as unknown as Looked];
  expect([isBetterThanNo([]), isBetterThanNo(looks({ box: {} })), isBetterThanNo(looks(null))]).toEqual([true, true, false]);
});
