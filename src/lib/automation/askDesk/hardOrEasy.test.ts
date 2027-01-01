import { expect, it, vi } from 'vitest';

import type { ModelAsk } from '@/lib/automation/askChain/types';

import { hardOrEasy, hardOrEasyByWords } from './hardOrEasy';

const never = new AbortController().signal;

it('asks the small model once about every wish, however plain its words look', async () => {
  const ask = vi.fn((_: ModelAsk) => Promise.resolve({ text: 'Hard.', usd: 0.0001, ms: 400 })), wishes = ['A bit brighter', 'Turn this landscape into winter', 'Put my portrait on a billboard', 'Make the square logo red'];
  for (const wish of wishes) expect(await hardOrEasy(wish, 1, ask, never)).toEqual({ is: 'hard', by: 'model', usd: 0.0001, ms: 400 });
  expect(ask.mock.calls.map(([{ model, pictures }]) => [model, pictures])).toEqual(wishes.map(() => ['small', []]));
});

it('takes for easy nothing but that one word, and for hard what nobody could tell', async () => {
  const says = async (text: string): Promise<readonly string[]> => { const { by, is } = await hardOrEasy('Etwas heller bitte', 1, () => Promise.resolve({ text, usd: 0, ms: 1 }), never); return [is, by]; };
  expect(await Promise.all(['easy', ' **Easy**.\n', 'hard'].map(says))).toEqual([['easy', 'model'], ['easy', 'model'], ['hard', 'model']]);
  expect(await Promise.all(['Not easy', 'не easy', 'easy or hard?', 'It is easy', '', 'leicht'].map(says))).toEqual(Array(6).fill(['hard', 'unsure']));
  expect(await hardOrEasy('A bit brighter', 1, () => Promise.reject(new Error('off')), never)).toMatchObject({ is: 'hard', by: 'unsure' });
  await expect(hardOrEasy('A bit brighter', 1, () => Promise.reject(new Error('off')), AbortSignal.abort(new Error('Stopped.')))).rejects.toThrow('Stopped.');
});

it('lets words decide only where nobody can be asked, and only what is plain', async () => {
  const LONG = ['Stelle die Lampe und die Vase zusammen auf ein Blatt, mit dem Namen unter jedem Ding, oben groß die Überschrift und unten klein unser Logo, bitte im Hochformat', '把这个杯子放在暖灰色的背景上，加上柔和的阴影，在右上角写上价格，在左下角放上我们的标志，然后做成方形和竖版两种尺寸的图片'];
  expect(['A bit brighter', 'Crop it to 4:5', 'Black and white please', 'Make it 1000x1000'].map(hardOrEasyByWords)).toEqual(Array(4).fill('easy'));
  expect(LONG.map(hardOrEasyByWords)).toEqual(['hard', 'hard']);
  expect(['Turn this landscape into winter', 'Put my portrait on a billboard', 'Make the square logo red', 'Remove the tag and crop it', 'Etwas heller bitte', '把杯子 crop'].map(hardOrEasyByWords)).toEqual(Array(6).fill(null));
  expect((await Promise.all(['A bit brighter', LONG[0]!, 'Etwas heller bitte'].map((wish) => hardOrEasy(wish, 1, null, never)))).map(({ by, is }) => [is, by])).toEqual([['easy', 'words'], ['hard', 'words'], ['hard', 'unsure']]);
});
