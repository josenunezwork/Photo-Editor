import { expect, it, vi } from 'vitest';

import type { ModelAsk } from '@/lib/automation/askChain/types';

import { hardOrEasy, hardOrEasyByWords } from './hardOrEasy';

const never = new AbortController().signal;

it('settles by words only what is plainly small or plainly of many parts, in any language', () => {
  expect(['A bit brighter', 'Crop it to 4:5', 'Black and white please', 'Make it 1000x1000'].map(hardOrEasyByWords)).toEqual(['easy', 'easy', 'easy', 'easy']);
  expect(['Stelle die Lampe und die Vase zusammen auf ein Blatt, mit dem Namen unter jedem Ding, oben groß die Überschrift und unten klein unser Logo, bitte im Hochformat', '把这个杯子放在暖灰色的背景上，加上柔和的阴影，在右上角写上价格，在左下角放上我们的标志，然后做成方形和竖版两种尺寸的图片'].map(hardOrEasyByWords)).toEqual(['hard', 'hard']);
  // Small words beside something that is not small, and what no pattern knows.
  expect(['Remove the tag and crop it', 'Brighter, and the cap in red', 'Etwas heller bitte', 'Take the cable away'].map(hardOrEasyByWords)).toEqual([null, null, null, null]);
});

it('asks the small model once about the rest, and takes for hard what nobody could tell', async () => {
  const ask = vi.fn((_: ModelAsk) => Promise.resolve({ text: 'Easy.', usd: 0.0001, ms: 400 })), says = (text: string) => hardOrEasy('Etwas heller bitte', 1, () => Promise.resolve({ text, usd: 0, ms: 1 }), never);
  expect(await hardOrEasy('A bit brighter', 1, ask, never)).toMatchObject({ is: 'easy', by: 'words', usd: 0 });
  expect(ask).not.toHaveBeenCalled();
  expect(await hardOrEasy('Etwas heller bitte', 1, ask, never)).toEqual({ is: 'easy', by: 'model', usd: 0.0001, ms: 400 });
  expect(ask.mock.calls.map(([{ model, pictures }]) => [model, pictures])).toEqual([['small', []]]);
  expect((await Promise.all(['hard', 'easy or hard?', '', 'leicht'].map(says))).map(({ by, is }) => [is, by])).toEqual([['hard', 'model'], ['hard', 'unsure'], ['hard', 'unsure'], ['hard', 'unsure']]);
  expect(await hardOrEasy('Etwas heller bitte', 1, () => Promise.reject(new Error('off')), never)).toMatchObject({ is: 'hard', by: 'unsure' });
  const stopped = AbortSignal.abort(new Error('Stopped.'));
  await expect(hardOrEasy('Etwas heller bitte', 1, () => Promise.reject(new Error('off')), stopped)).rejects.toThrow('Stopped.');
});
