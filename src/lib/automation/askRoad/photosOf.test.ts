import { expect, it } from 'vitest';

import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

import { loneIn } from './photosOf';

const files = ['mug.jpg', 'bowl.jpg', 'vase.png'], came = (...names: string[]): Pick<ProgramBoxOutcome, 'answer' | 'results'> => ({ answer: { did: 'done', say: 'All are on blue.', value: null }, results: names.map((name) => ({ kind: 'picture', name, width: 1, height: 1, quality: null, bytes: new Uint8Array(4) })) });
const lone = (wish: string, ...names: string[]): string[] => loneIn(wish, files, came(...names), []).map(({ name }) => name);

it('names each given picture that has no finished one, in any language and by the files alone', () => {
  for (const wish of ['All three on blue', 'Les trois sur fond bleu', 'Alle drei auf Blau', 'blue background']) expect([wish, lone(wish, 'mug-new.jpg', 'bowl-new.jpg')]).toEqual([wish, ['vase.png']]);
  expect(lone('blue background', 'mug-new.jpg', 'bowl-new.jpg', 'vase-new.png')).toEqual([]);
  expect(lone('All three on blue', 'mug-new.jpg')).toEqual(['bowl.jpg', 'vase.png']);
});
it('says nothing where one picture was asked for, and of what is told already; that the answer speaks of one is no reason', () => {
  expect([lone('Put the mug on the table of the second photo', 'mug-new.jpg'), lone('Two sizes of the mug', 'mug-new.jpg', 'mug-new-2.jpg')]).toEqual([[], []]);
  const two = came('mug-new.jpg', 'bowl-new.jpg'), look = { name: 'vase.png', doubts: [], close: { places: [], isPair: false, ground: null } } as const;
  expect([loneIn('', files, two, [look]), loneIn('', files, two, [], ['There is no finished picture of vase.png.'])]).toEqual([[], []]);
  expect(loneIn('', files, { ...two, answer: { did: 'done', say: 'Mug, bowl and vase are on blue, nothing is left out.', value: null } }, []).map(({ name }) => name)).toEqual(['vase.png']);
  for (const say of ['Done for 2 photos. Not done: vase.png, because it did not work there.', '2 of 3 pictures came out well. Left out: vase-new.png. A bit is missing.']) expect(loneIn('', files, { ...two, answer: { did: 'done', say, value: null } }, [])).toEqual([]);
  expect(lone('All in blue and in red', 'mug-new.jpg', 'mug-new-2.jpg')).toEqual(['bowl.jpg', 'vase.png']);
});
it('says that there are fewer where the results have names of their own', () => {
  const given = ['DSC_01.jpg', 'DSC_02.jpg', 'DSC_03.jpg'], why = (...names: string[]): string[] => loneIn('fond bleu', given, came(...names), []).flatMap(({ doubts }) => (doubts ?? []).map((one) => one.why));
  expect([why('blue one.jpg', 'blue two.jpg'), why('blue one.jpg', 'blue two.jpg', 'blue three.jpg')]).toEqual([['3 pictures were given and 2 came back, under names of their own: see whether one is missing.'], []]);
});
