import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import type { Doubt } from '@/lib/automation/askLook/look';

import { isEmptied } from './emptied';
import { endInWords, isUntouched, withoutHeld, type Judged } from './neverOut';
import { newMemory, type Step } from './passes';

const plain = (paint: (x: number) => readonly number[]): Pixels => { const data = new Uint8ClampedArray(100 * 100 * 4); for (let p = 0; p < 10000; p += 1) data.set([...paint(p % 100), 255], p * 4); return { width: 100, height: 100, data }; };
const white = plain(() => [255, 255, 255]), photo = plain((x) => (x > 20 && x < 80 ? [x * 2, 40, 90] : [240, 240, 240]));
const cut = { key: 'k', tool: 'cutOut', words: 'the green tube, lying flat', of: 'a.jpg', from: ['a.jpg'], at: null, state: 'refused' } as unknown as Step;
const end = (names: readonly string[], doubts: readonly Doubt[] = []) => ({ outcome: { answer: { did: 'done', value: null, say: 'Here they are.' }, results: names.map((name) => ({ kind: 'picture', name })) }, looks: [{ name: names[0]!, doubts, close: { places: [], isPair: false, ground: null } }] }) as unknown as Parameters<typeof withoutHeld>[0];
const judged = (over: Partial<Judged>): Judged => ({ wish: 'Remove the label.', program: '', used: [], memory: newMemory(), looks: [], emptied: new Set(), untouched: new Set(), canPaint: false, ...over });

it('never hands out an empty picture, or one that a look calls blank, and says so', () => {
  expect([isEmptied('Take the label off', white, [photo]), isEmptied('Take the label off', photo, [photo]), isEmptied('Make a blank page', white, [photo])]).toEqual([true, false, false]);
  const empty = withoutHeld(end(['a.png']), judged({ emptied: new Set(['a.png']) })), gone = end(['b.png'], [{ place: null, why: 'Only a blank white page is left.', isMissed: true } as Doubt]), told = withoutHeld(gone, judged({ looks: gone.looks }));
  for (const { outcome } of [empty, told]) expect([outcome.results.length, outcome.answer?.did, outcome.answer?.say.includes('your photo is as it was')]).toEqual([0, 'refuse', true]);
});

it('never hands out the photo as it was with words that something was done, but lets one stand that was right already', () => {
  const saved = plain((x) => (x > 20 && x < 80 ? [x * 2 + 3, 42, 90] : [240, 240, 240])), left = end(['a.png'], [{ place: null, why: 'The writing is still on the mug.', isMissed: true } as Doubt]), untouched = new Set(['a.png']);
  expect([isUntouched(saved, [photo]), isUntouched(white, [photo])]).toEqual([true, false]);
  // A pin that is gone from a photo of two megapixels: 196 pixels side by side. As many far from each other are what saving does.
  const large: Pixels = { width: 1600, height: 1280, data: new Uint8ClampedArray(1600 * 1280 * 4).fill(200) };
  const without = (at: (n: number) => number): Pixels => { const data = large.data.slice(); for (let n = 0; n < 196; n += 1) data.fill(140, at(n) * 4, at(n) * 4 + 3); return { ...large, data }; };
  expect([isUntouched(without((n) => (503 + Math.floor(n / 14)) * 1600 + 501 + n % 14), [large]), isUntouched(without((n) => n * 9973), [large])]).toEqual([false, true]);
  // Warmer by a little everywhere: no pixel is far from what it was, and yet something was done.
  expect(isUntouched({ ...photo, data: photo.data.map((one, n) => (n % 4 === 0 ? one + 9 : n % 4 === 2 ? one - 9 : one)) }, [photo])).toBe(false);
  expect(withoutHeld(left, judged({ looks: left.looks, untouched })).outcome.answer?.say).toMatch(/^It was not done, and your photo is as it was: the writing/u);
  expect(withoutHeld(end(['a.png']), judged({ untouched })).outcome.results.length).toBe(1);
});

it('gives the good ones of several and names the one that is held back', () => {
  const { outcome } = withoutHeld(end(['a.png', 'b.png']), judged({ emptied: new Set(['a.png']) }));
  expect([outcome.results.map(({ name }) => name), outcome.answer?.did, outcome.answer?.say.startsWith('1 of 2 pictures came out well. Left out: a.png')]).toEqual([['b.png'], 'done', true]);
});

it('holds an outline by hand only against the photo it was drawn on', () => {
  const memory = newMemory(), step = (of: string, words: string, state: string): Step => ({ ...cut, of, from: [of], words, state }) as unknown as Step, good = step('a.jpg', 'the wooden ring', 'done');
  memory.steps.set('1', good); memory.steps.set('2', step('b.jpg', 'the silver ring', 'refused'));
  const both = end(['rings/a.png', 'rings/b.png']), looks = ['rings/a.png', 'rings/b.png'].map((name) => ({ name, doubts: [{ place: null, why: 'A gray strip is left.' }], close: { places: [], isPair: false, ground: null } })) as unknown as Judged['looks'];
  const { outcome } = withoutHeld({ ...both, looks }, judged({ wish: 'All rings on white.', memory, looks, used: [good], program: 'newGround(photo, traced(photo, "ring", [[1, 1], [9, 1], [9, 9], [1, 9]]), "#fff")' }));
  expect([outcome.results.map(({ name }) => name), outcome.answer?.say.includes('Left out: rings/b.png')]).toEqual([['rings/a.png'], true]);
});

it('ends with words that name the thing and a way on', () => {
  const memory = newMemory(); memory.steps.set('k', cut);
  expect(endInWords(memory, false)).toMatch(/^The green tube.* could not be cut out cleanly.*Quick Selection/u);
  expect(endInWords(newMemory(), false)).toContain('nothing was made');
});

it('holds back a mended mask on a new ground while a look still faults its edge, and hands it out when none does', () => {
  const mended = { ...cut, state: 'done', made: {}, nearly: { is: 'part', why: 'A piece is missing.' } } as unknown as Step, torn = end(['a.png'], [{ place: null, why: 'The edge is ragged, with scraps of the old ground.' } as Doubt]), clean = end(['a.png']);
  const over = { used: [mended], program: 'newGround(photo, mask.cut("tube"), "#fff")' };
  expect(withoutHeld(torn, judged({ ...over, looks: torn.looks })).outcome.answer?.did).toBe('refuse');
  expect(withoutHeld(clean, judged({ ...over, looks: clean.looks })).outcome.results).toHaveLength(1);
  expect(withoutHeld(torn, judged({ ...over, program: 'recolor(photo, mask.cut("tube"), "#fff")', looks: torn.looks })).outcome.results).toHaveLength(1);
  // In the photo itself only a part that kept its old color holds it back.
  const half = end(['a.png'], [{ place: null, why: 'The left end stayed beige.', isMissed: true } as Doubt]);
  expect(withoutHeld(half, judged({ ...over, program: 'recolor(photo, mask.cut("tube"), "#fff")', looks: half.looks })).outcome.answer?.did).toBe('refuse');
});

it('holds no picture back for a cut that failed in another photo of the set', () => {
  const memory = newMemory(); memory.steps.set('k', cut);
  const doubt = [{ place: null, why: 'A bit is bitten off.', isMissed: true } as Doubt], program = "newFile({width: 9, height: 9}); traced(photo, 'the green tube', [[1, 1]])", files = ['a.jpg', 'b.jpg'];
  const held = (name: string): number => { const one = end([name], doubt); return withoutHeld(one, judged({ program, memory, looks: one.looks, files })).outcome.results.length; };
  expect([held('a-white.png'), held('b-white.png')]).toEqual([0, 1]);
});
