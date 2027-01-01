import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { QUESTIONS_A_WISH } from '../../desktop/scripts/pydesk/deskLimits';
import type { DeskJob } from '../../desktop/scripts/pydesk/deskRows';
import type { DeskTools } from '../../desktop/scripts/pydesk/deskToolsPort';
import { openDeskJobs } from './deskJobs';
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

it('the app’s own host counts for every wish, whatever does it: a runner that asks on gets forty answers', async () => {
  const root = mkdtempSync(join(tmpdir(), 'desk-count-')), told: object[] = [];
  let asked = 0, answered = 0;
  try {
    const over = new Promise<void>((done) => {
      const jobs = openDeskJobs({
        root, lacks: () => null, openTools: () => ({ close: () => undefined }) as DeskTools, askFor: () => () => { asked += 1; return Promise.resolve({ text: 'Yes.', usd: 0 }); },
        onRow: (_, row) => { told.push(row); if (row.is === 'ended' || row.is === 'stopped') done(); },
        runWish: async (_, { ask, signal }) => {
          for (let n = 0; n < 45; n += 1) await ask(question, signal).then(() => { answered += 1; }, () => undefined);
          return { is: 'ended', end: 'done', engine: 'python', model: null, tools: [], files: [], note: '', stages: 1, redos: 0, answers: answered, usd: 0, seconds: 1 };
        },
      });
      const id = 'a'.repeat(32);
      void Promise.all(WISH.photos.map((name) => jobs.call('give', { id, name, words: new Uint8Array(3) }))).then(() => jobs.call('start', { job: { ...WISH, id } })).then((reply) => { expect(reply.ok).toBe(true); });
    });
    await over;
    expect([asked, answered, told.filter((row) => 'limit' in row).length]).toEqual([40, 40, 1]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
