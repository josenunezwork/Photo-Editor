import { expect, it } from 'vitest';

import { QUESTIONS_A_WISH } from '../../desktop/scripts/pydesk/deskLimits';
import type { DeskJob } from '../../desktop/scripts/pydesk/deskRows';
import type { Told } from './programJob';
import { askOf } from './questionCount';

const WISH = { is: 'wish', id: 'a', wish: 'x', photos: ['a.jpg'], way: 'plan', pays: 'plan', mostUsd: 0 } as const, question = { to: 'eye', about: 'look', page: '', said: [] } as const, never = new AbortController().signal;

it('says at the thirtieth question that it takes long, and asks nobody past the fortieth, whatever wants to go on', async () => {
  const told: Told[] = [];
  let asked = 0;
  const ask = askOf(WISH, () => { asked += 1; return Promise.resolve({ text: 'Yes.', usd: 0 }); }, (row) => { told.push(row); });
  for (let n = 1; n <= QUESTIONS_A_WISH.most; n += 1) { await ask(question, never); expect(told.length, n.toString()).toBe(n < QUESTIONS_A_WISH.long ? 0 : 1); }
  for (let n = 0; n < 3; n += 1) await expect(ask(question, never)).rejects.toThrow('Claude was asked 40 times for this, which is the most for one wish.');
  expect([asked, told]).toMatchObject([40, [{ is: 'step', does: 'long' }, { is: 'limit', limit: 'questions', value: 40 }]]);
});

it('counts a wish over the sign-in, whoever pays for that, and not one with an amount', () => {
  const ask = (): Promise<never> => Promise.reject(new Error('Never.')), isCounted = (job: DeskJob): boolean => askOf(job, ask, () => undefined) !== ask;
  expect([isCounted({ ...WISH, pays: 'billed' }), isCounted({ ...WISH, way: 'key', pays: 'key', mostUsd: 0.5 }), isCounted({ is: 'program', id: 'a', program: 'x', photos: ['a.jpg'] })]).toEqual([true, false, false]);
});
