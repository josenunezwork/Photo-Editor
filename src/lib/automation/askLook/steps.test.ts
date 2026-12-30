import { expect, it, vi } from 'vitest';

import { blank } from '@/lib/automation/askChain/picture';
import type { ModelAsk } from '@/lib/automation/askChain/types';

import type { Doubt, Finished } from './look';
import { missedSteps } from './steps';

const photo = blank(40, 40), finished = { name: 'wallet.jpg', known: '', given: photo, before: photo, now: photo } as unknown as Finished;
const MISSED: readonly Doubt[] = [{ place: null, why: 'It still leans.', isMissed: true }, { place: null, why: 'The shadow is faint.', isMissed: true }];
const asked = (answer: string | null) => vi.fn((_question: Omit<ModelAsk, 'model'>) => Promise.resolve(answer));

it('keeps the steps that are not done, in the words of the one who decided', async () => {
  const ask = asked('{"steps": [{"see": "The wallet lies aslant.", "done": false}, {"see": "A soft shadow is there.", "done": true}]}');
  expect(await missedSteps('Set it straight, with a shadow.', finished, MISSED, ask)).toEqual([{ place: null, why: 'The wallet lies aslant.', isMissed: true }]);
  expect(ask.mock.calls[0]![0].words).toContain('1. It still leans.\n2. The shadow is faint.');
});

it('keeps all of them without a clear answer, and asks nobody about nothing', async () => {
  for (const answer of [null, 'Both are fine.', '{"steps": [{"see": "x", "done": true}]}']) expect(await missedSteps('x', finished, MISSED, asked(answer))).toEqual(MISSED);
  const ask = asked(null);
  expect(await missedSteps('x', finished, [], ask)).toEqual([]);
  expect(ask).not.toHaveBeenCalled();
});

it('does not take the squares that stand for a clear ground for a ground', async () => {
  const answer = '{"steps": [{"see": "A gray and white checkerboard is behind the wallet.", "done": false}, {"see": "x", "done": true}]}', solid = { ...photo, data: photo.data.map(() => 255) };
  expect(await missedSteps('On a clear ground.', finished, MISSED, asked(answer))).toEqual([]);
  expect(await missedSteps('On a clear ground.', finished, MISSED, asked(answer.replace('A gray and white checkerboard is behind the wallet', 'The checkered wallet still leans')))).toHaveLength(1);
  expect(await missedSteps('On a clear ground.', { ...finished, now: solid }, MISSED, asked(answer))).toHaveLength(1);
});
