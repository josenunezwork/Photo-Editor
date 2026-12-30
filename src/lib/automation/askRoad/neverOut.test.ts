import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import type { Doubt } from '@/lib/automation/askLook/look';

import { isEmptied } from './emptied';
import { endInWords, withoutHeld, type Judged } from './neverOut';
import { newMemory, type Step } from './passes';

const plain = (paint: (x: number) => readonly number[]): Pixels => { const data = new Uint8ClampedArray(100 * 100 * 4); for (let p = 0; p < 10000; p += 1) data.set([...paint(p % 100), 255], p * 4); return { width: 100, height: 100, data }; };
const white = plain(() => [255, 255, 255]), photo = plain((x) => (x > 20 && x < 80 ? [x * 2, 40, 90] : [240, 240, 240]));
const cut = { key: 'k', tool: 'cutOut', words: 'the green tube, lying flat', of: 'a.jpg', from: ['a.jpg'], at: null, state: 'refused' } as unknown as Step;
const end = (names: readonly string[], doubts: readonly Doubt[] = []) => ({ outcome: { answer: { did: 'done', value: null, say: 'Here they are.' }, results: names.map((name) => ({ kind: 'picture', name })) }, looks: [{ name: names[0]!, doubts, close: { places: [], isPair: false, ground: null } }] }) as unknown as Parameters<typeof withoutHeld>[0];
const judged = (over: Partial<Judged>): Judged => ({ wish: 'Remove the label.', program: '', used: [], memory: newMemory(), looks: [], emptied: new Set(), canPaint: false, ...over });

it('never hands out an empty picture, or one that a look calls blank, and says so', () => {
  expect([isEmptied('Take the label off', white, [photo]), isEmptied('Take the label off', photo, [photo]), isEmptied('Make a blank page', white, [photo])]).toEqual([true, false, false]);
  const empty = withoutHeld(end(['a.png']), judged({ emptied: new Set(['a.png']) })), gone = end(['b.png'], [{ place: null, why: 'Only a blank white page is left.', isMissed: true } as Doubt]), told = withoutHeld(gone, judged({ looks: gone.looks }));
  for (const { outcome } of [empty, told]) expect([outcome.results.length, outcome.answer?.did, outcome.answer?.say.includes('your photo is as it was')]).toEqual([0, 'refuse', true]);
});

it('gives the good ones of several and names the one that is held back', () => {
  const { outcome } = withoutHeld(end(['a.png', 'b.png']), judged({ emptied: new Set(['a.png']) }));
  expect([outcome.results.map(({ name }) => name), outcome.answer?.did, outcome.answer?.say.includes('Left out: a.png')]).toEqual([['b.png'], 'done', true]);
});

it('ends with words that name the thing and a way on', () => {
  const memory = newMemory(); memory.steps.set('k', cut);
  expect(endInWords(memory, false)).toMatch(/^The green tube.* could not be cut out cleanly.*Quick Selection/u);
  expect(endInWords(newMemory(), false)).toContain('nothing was made');
});
