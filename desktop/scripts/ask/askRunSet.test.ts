import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { setPrice } from '@/lib/automation/askSet/setPrice';
import { readLineRecipe } from '@/lib/automation/lineRecipe/lineRecipe';
import { chainPage } from '@/lib/automation/program/chainPage';
import { linePage } from '@/lib/automation/projectGist/line';

import type { Hands } from './askHands';
import { stateOf } from './askHands.harness';
import { COUNT, pictures, runOf, shop, WISH } from './askSet.harness';
import { kitPage } from './askRun';
import { askWish } from './askWish';

it('a folder of more than 8 photos goes as a set: the price first, one look, one line, two pairs to a question, and the line is proposed as a recipe', async () => {
  const questions: string[] = [], { asked, hands, here, kinds, mostOf } = shop({ over: { terminal: { ask: (question) => { questions.push(question); return Promise.resolve(questions.length > 1 ? 'y' : 'n'); } } } }), photos = stateOf(join(here, 'photos')), unasked = { ...WISH, yes: false, mostUsd: null };
  await expect(askWish(unasked, hands)).rejects.toThrow(/Nothing was sent/u);
  expect([asked.boxes, kinds.length, mostOf.length]).toEqual([0, 0, 0]);
  expect(await askWish(unasked, hands)).toEqual({ good: COUNT, check: 0, left: 0 });
  expect(questions[0]).toMatch(/^9 photos\. .*the files’ names.*go to Claude.*About 47 cents.*never more than \$1\.67/u);
  expect([mostOf, kinds.filter((one) => one !== 'look'), kinds.filter((one) => one === 'look').length, asked.programs]).toEqual([[setPrice(COUNT).most / 100], ['eye', 'line'], Math.ceil(COUNT / 2), COUNT]);
  expect([pictures(here).length, stateOf(join(here, 'photos'))]).toEqual([COUNT, photos]);
  const { photos: rows, sum } = runOf(here), [proposed] = readdirSync(join(here, 'out/set/recipes'));
  // What the rows carry is never less than what was paid.
  expect([rows.every(({ by, state }) => by === 'wish' && state === 'good'), sum.cents >= kinds.length]).toEqual([true, true]);
  expect(readLineRecipe(readFileSync(join(here, 'out/set/recipes', proposed!), 'utf8'))).toMatchObject({ name: 'group 1', wrote: { door: 'set', wish: WISH.wish }, did: { ran: COUNT, good: COUNT } });
});

it('what is sent back is only named; with --mend it alone goes to a model, within the price', async () => {
  const named = shop({ wrong: [3] });
  expect(await askWish(WISH, named.hands)).toEqual({ good: COUNT - 1, check: 1, left: 0 });
  expect([named.asked.mends, runOf(named.here).photos.find(({ state }) => state === 'check')?.why, pictures(named.here).length]).toEqual([[], 'Its foot is gone.', COUNT]);
  const most: number[] = [], mending = shop({ wrong: [3] }), mendOne = mending.hands.joined.mendOne!, hands: Hands = { ...mending.hands, joined: { ...mending.hands.joined, mendOne: (job) => { most.push(job.mostUsd); return mendOne(job); } } };
  expect(await askWish({ ...WISH, mend: true }, hands)).toEqual({ good: COUNT, check: 0, left: 0 });
  expect([mending.asked.mends.length, most.every((usd) => usd <= 0.12), runOf(mending.here).photos.filter(({ by }) => by === 'mend').length]).toEqual([1, true, 1]);
  // While no mend is joined, the word for it stops before anything is sent.
  const without = shop();
  await expect(askWish({ ...WISH, mend: true }, { ...without.hands, joined: { ...without.hands.joined, mendOne: null } })).rejects.toThrow(/nothing was sent/u);
  expect(without.kinds).toEqual([]);
});

it('a set in front 4: the writer of each line has the guide and the size of that front, every program runs in it, and so does the recipe that is proposed', async () => {
  // Three times 240 wide: whole under front 4, and larger than front 3 shows a photo.
  const { asked, hands, here, questions } = shop({ over: { by: 3 } });
  expect(await askWish({ ...WISH, front: 4 }, hands)).toEqual({ good: COUNT, check: 0, left: 0 });
  const line = questions.find(({ page }) => page.endsWith(linePage(4)))!, [proposed] = readdirSync(join(here, 'out/set/recipes'));
  expect([line.page, line.pictures[1]!.width]).toEqual([chainPage(kitPage(), 4) + linePage(4), 720]);
  expect([asked.programs, asked.starts.every(({ front }) => front === 4), readLineRecipe(readFileSync(join(here, 'out/set/recipes', proposed!), 'utf8')).front]).toEqual([COUNT, true, 4]);
});
