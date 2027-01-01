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

it('counts a wish over the sign-in, whoever pays for that; one with an amount ends by that, and it is told once', async () => {
  const ends = async (job: DeskJob, isAtCap: boolean): Promise<Told[]> => {
    const told: Told[] = [], ask = askOf(job, () => Promise.reject(Object.assign(new Error('No.'), { isAtCap })), (row) => { told.push(row); });
    for (let n = 0; n < 42; n += 1) await expect(ask(question, never)).rejects.toThrow();
    return told;
  };
  const KEYED = { ...WISH, way: 'key', pays: 'key', mostUsd: 1 } as const, program: DeskJob = { is: 'program', id: 'a', program: 'x', photos: ['a.jpg'] };
  expect((await ends({ ...WISH, pays: 'billed' }, false)).map((row) => 'limit' in row && row.limit)).toEqual([false, 'questions']);
  expect(await ends(KEYED, true)).toEqual([{ is: 'limit', limit: 'usd', value: 1, says: 'This wish has come to the most that it may cost on your API key, which is $1' }]);
  expect([await ends(KEYED, false), await ends(program, false)]).toEqual([[], []]);
});
