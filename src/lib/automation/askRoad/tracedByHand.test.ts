import { expect, it } from 'vitest';

import type { Looked } from '@/lib/automation/askLook/look';
import type { Place } from '@/lib/automation/askLook/pairs';

import { edgeOnce } from './edgeOnce';
import type { Step } from './passes';
import { tracedByHand } from './tracedByHand';

const step = (state: Step['state'], words = 'the towel', tool: Step['tool'] = 'cutOut'): Step => ({ key: `${tool} ${words} ${state}`, tool, words, of: 'a.jpg', from: ['a.jpg'], at: null, state, made: null, said: '', usd: 0, ms: 0 });
const memory = (...all: Step[]) => ({ steps: new Map(all.map((one) => [one.key, one])) }), refused = memory(step('refused'));
const told = (program: string, used: readonly Step[], of: ReturnType<typeof memory>, before?: ReadonlySet<Step>, wish = 'The towel on white, please.'): string | null => tracedByHand(wish, program, used, of, before)?.why ?? null;

it.each([
  ['one long outline', 'const outline = [[540,268],[564,262],[590, 268],[610,283],[623,306],\n [627,328]];'],
  ['many short lines', 'line([[212, 207], [215, 204.5]], 4);\nline([[227.5, 244], [230, 259]], 12);'],
  ['the four corners of a card', 'const flat = straight(photo, [[398, 70], [2621, 140], [2593, 2914], [320, 2862]]);'],
  ['round places with their size', 'const beads = [[322,85,13],[350,89,13],[379,93,14],[406,104,14]];'],
])('names an outline drawn by hand after a refusal: %s', (_, program) => {
  expect(told(program, [], refused)).toBe('No cut-out tool could get the towel, so its outline was drawn by hand. Look at the edge all the way around.');
});

it('names one that was drawn onto a cut of something else', () => {
  expect(told('const top = [[1,2],[3,4],[5,6],[7,8]];', [step('done', 'the towel with its stand')], refused)).toContain('by hand');
});

it('names an edge that the program found with a rule of its own', () => {
  expect(told('const box = seen(photo, [568, 134, 598, 281]);', [], refused)).toContain('found without one');
});

it('says nothing of a refusal before this sentence, unless the outline is drawn again', () => {
  const before = new Set(refused.steps.values());
  expect(told('savePicture(cut(photo, box));', [], refused, before)).toBeNull();
  expect(told('const top = [[1,2],[3,4],[5,6],[7,8]];', [], refused, before)).toContain('by hand');
});

it('says nothing where a cut or a drawn picture carries the result, or nothing was refused', () => {
  const outline = 'const outline = [[1,2],[3,4],[5,6],[7,8]];';
  expect(told(outline, [step('done')], memory(step('refused'), step('done')))).toBeNull();
  expect(told('// [[1,2],[3,4],[5,6],[7,8]]\ndoc.add(drawn);', [step('done', 'a plain wall', 'imagine')], refused)).toBeNull();
  expect(told(outline, [], memory())).toBeNull();
});

it('says nothing of what was taken away, however it went', () => {
  const outline = '[[1,2],[3,4],[5,6],[7,8]]', hand = memory(step('refused', 'the hand holding the jar')), jar = memory(step('refused', 'the green jar with its lid'));
  expect(told(`const line = seen(photo, ${outline});\nsavePicture(await clear(photo, line));`, [], refused)).toBeNull();
  expect(told('savePicture(await clear(photo, seen(photo, [1, 2, 3, 4])));', [], refused)).toBeNull();
  // In a line it is `away`; an outline that is colored there is still told.
  expect([told(`photo.away(${outline})`, [], refused), told(`photo.find('the towel', ${outline}).color('#1f4d3a')`, [], refused)?.includes('by hand')]).toEqual([null, true]);
  expect(told(`seen(photo, ${outline})`, [step('done', 'Take away the hand and its shadow.', 'imagine')], hand, undefined, 'Only the jar, please.')).toBeNull();
  expect([told(outline, [], hand, undefined, 'Remove the hand from the jar.'), told(outline, [], hand, undefined, 'Take the hand away.')]).toEqual([null, null]);
  // The one that stays is still named.
  expect(told(outline, [], jar, undefined, 'Remove the hand from the jar.')).toContain('by hand');
  expect(told(`const now = await clear(photo, box), jar = traced(now, 'the green jar', ${outline});`, [], jar)).toContain('by hand');
});

it('tells one edge once: the look before the word of the hand, and that before what was measured', () => {
  const at = { left: 0, top: 0, right: 10, bottom: 10 }, ragged = 'Please look close: the edge of the towel is ragged at the top, and the photo shows no edge there.', bought = 'The outline of the towel was bought once and not again.';
  const hand = { step: { ...step('refused'), at }, why: 'by hand' }, cut = (doubt: string, of = at): Step => ({ ...step('done'), at: of, doubt }), place = (left: number) => ({ box: { ...at, left, right: left + 5 } }) as unknown as Place;
  const looks = (why: string, left = 2): Looked[] => [{ name: 'a.png', doubts: [{ place: place(left), why }], close: { places: [], isPair: false, ground: null } }], told = (by: typeof hand | null, steps: Step[], seen: Looked[]): (string | null)[] => { const { byHand, steps: rest } = edgeOnce(by, steps, seen, () => true, 'a.png'); return [byHand, ...rest]; };
  expect(told(hand, [cut(ragged), cut(bought)], [])).toEqual(['by hand', bought]);
  expect(told(hand, [cut(ragged)], looks('A pale rim is left.'))).toEqual([null]);
  expect(told(null, [cut(ragged)], looks('The handle is bent.'))).toEqual([null, ragged]);
  // Another thing in the same photo has an edge of its own.
  expect(told(hand, [cut(ragged, { ...at, left: 50, right: 60 })], looks('A pale rim is left.', 52))).toEqual(['by hand']);
});
