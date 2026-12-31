import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import type { ModelAsk } from '@/lib/automation/askChain/types';
import { setPrice } from '@/lib/automation/askSet/setPrice';
import { readLineRecipe } from '@/lib/automation/lineRecipe/lineRecipe';
import { PLAN_FILE } from '@/lib/automation/programBox/kit/setPlan';
import { EYE_PAGE } from '@/lib/automation/projectGist/eye';
import { GLANCE_PAGE } from '@/lib/automation/projectGist/glance';
import { LINE_PAGE } from '@/lib/automation/projectGist/line';

import type { Asker } from './askAskers';
import type { Hands } from './askHands';
import { standIn, stateOf, type StandIn } from './askHands.harness';
import type { RunFile } from './askRecord';
import { askLine } from './askLine';
import { isForSet } from './askRunSet';
import { askWish } from './askWish';
import type { Asked } from './askWords';

const COUNT = 9, made: StandIn[] = [];
afterEach(() => { for (const { here } of made.splice(0)) rmSync(here, { recursive: true, force: true }); });
const WISH = { is: 'wish', given: 'photos', out: 'out/set', wish: 'a touch brighter', mend: false, keepAs: null, project: null, json: false, way: 'key', mostUsd: 2, yes: true } as const satisfies Asked;
const runOf = (here: string): RunFile => JSON.parse(readFileSync(join(here, 'out/set/run.json'), 'utf8')) as RunFile;
const pictures = (here: string): string[] => readdirSync(join(here, 'out/set')).filter((name) => /\.(?:png|jpg)$/u.test(name)).sort();

/** Nine photos, and somebody who puts all of them into one group, writes its line, and calls the pairs in `wrong` wrong (their numbers in the order they are looked at). */
function shop({ wrong = [], over = {} }: { readonly wrong?: readonly number[]; readonly over?: Parameters<typeof standIn>[0] } = {}): StandIn & { readonly kinds: string[]; readonly mostOf: number[]; readonly hands: Hands; /** One that answers a wish over a few photos. */ readonly lineAsker: Hands['askerFor'] } {
  const one = standIn({ photos: COUNT, ...over }), kinds: string[] = [], mostOf: number[] = [];
  made.push(one);
  let looked = 0;
  const ask = ({ page, words }: ModelAsk): ReturnType<Asker['ask']> => {
    const kind = page === EYE_PAGE ? 'eye' : page.endsWith(LINE_PAGE) ? 'line' : page === GLANCE_PAGE ? 'look' : 'other';
    kinds.push(kind);
    const text = kind === 'eye' ? JSON.stringify({ project: 'things', same: '', stay: 'the things', matters: ['light'], groups: [{ name: 'all of them', photos: Array.from({ length: Number(/(\d+) photos/u.exec(words)?.[1] ?? COUNT) }, (_, n) => n + 1), work: 'a touch brighter' }] })
      : kind === 'line' ? '```js\nphoto.light(0.3)\n```' : JSON.stringify({ pairs: Array.from({ length: Number(/(\d+) pair/u.exec(words)?.[1] ?? 1) }, (_, n) => ((looked += 1), wrong.includes(looked) ? { n: n + 1, is: 'wrong', why: 'its foot is gone' } : { n: n + 1, is: 'right' })) });
    return Promise.resolve({ text, usd: 0.01, ms: 1 });
  };
  const hands: Hands = { ...one.hands, askerFor: (_, mostUsd) => { mostOf.push(mostUsd); const before = kinds.length; return { asks: 2, ask, trouble: () => null, cost: () => 'It cost a little.', usd: () => (kinds.length - before) * 0.01 }; } };
  return { ...one, hands, kinds, mostOf, lineAsker: one.hands.askerFor };
}

it('a folder of more than 8 photos goes as a set: the price first, one look, one line, two pairs to a question, and the line is proposed as a recipe', async () => {
  const questions: string[] = [], { asked, hands, here, kinds, mostOf } = shop({ over: { terminal: { ask: (question) => { questions.push(question); return Promise.resolve(questions.length > 1 ? 'y' : 'n'); } } } }), photos = stateOf(join(here, 'photos')), unasked = { ...WISH, yes: false, mostUsd: null };
  await expect(askWish(unasked, hands)).rejects.toThrow(/Nothing was sent/u);
  expect([asked.boxes, kinds.length, mostOf.length]).toEqual([0, 0, 0]);
  expect(await askWish(unasked, hands)).toEqual({ good: COUNT, check: 0, left: 0 });
  expect(questions[0]).toMatch(/^9 photos\. .*go to Claude.*About 47 cents.*never more than \$1\.67/u);
  expect([mostOf, kinds.filter((one) => one !== 'look'), kinds.filter((one) => one === 'look').length, asked.programs]).toEqual([[setPrice(COUNT).most / 100], ['eye', 'line'], Math.ceil(COUNT / 2), COUNT]);
  expect([pictures(here).length, stateOf(join(here, 'photos'))]).toEqual([COUNT, photos]);
  const { photos: rows, sum } = runOf(here), [proposed] = readdirSync(join(here, 'out/set/recipes'));
  // What the rows carry is never less than what was paid.
  expect([rows.every(({ by, state }) => by === 'wish' && state === 'good'), sum.cents >= kinds.length]).toEqual([true, true]);
  expect(readLineRecipe(readFileSync(join(here, 'out/set/recipes', proposed!), 'utf8'))).toMatchObject({ name: 'group 1', wrote: { door: 'set', wish: WISH.wish }, did: { ran: COUNT, good: COUNT } });
});

it('a set that was stopped goes on where it was: nothing is asked twice and nothing is made twice', async () => {
  const one = shop(), { asked, halt, hands, here, kinds } = one;
  const stopping: Hands = { ...hands, openBox: async () => { const box = await hands.openBox(); return { ...box, run: (...given) => { if (asked.programs === 5) halt.abort(); return box.run(...given); } }; } };
  await expect(askWish(WISH, stopping)).rejects.toThrow(/Stopped/u);
  const before = pictures(here), looks = kinds.length, first = stateOf(join(here, 'out/set')).filter((line) => before.some((name) => line.startsWith(`${name} `)));
  expect(before.length).toBeLessThan(COUNT);
  expect(await askWish(WISH, { ...hands, signal: new AbortController().signal })).toEqual({ good: COUNT, check: 0, left: 0 });
  expect([kinds.filter((kind) => kind !== 'look'), kinds.length <= looks + Math.ceil(COUNT / 2), asked.programs <= COUNT + 2, pictures(here).length]).toEqual([['eye', 'line'], true, true, COUNT]);
  expect(stateOf(join(here, 'out/set'))).toEqual(expect.arrayContaining(first));
  // All is there: nobody is built or asked.
  const count = [kinds.length, asked.programs, asked.boxes];
  await askWish(WISH, { ...hands, signal: new AbortController().signal });
  expect([kinds.length, asked.programs, asked.boxes]).toEqual(count);
  // One photo is another one now: only that one is made, and the others keep their pictures.
  writeFileSync(join(here, 'photos/jar.jpg'), readFileSync(join(here, 'photos/mug.jpg')));
  const asks = one.asked.boxes;
  await askWish(WISH, { ...one.hands, signal: new AbortController().signal, askerFor: one.lineAsker });
  expect([asked.boxes - asks, pictures(here).length, runOf(here).sum]).toMatchObject([1, COUNT + 1, { missing: 0 }]);
});

it('what is lost or damaged in the hidden folder is made anew, and stops nothing', async () => {
  const { asked, halt, hands, here } = shop(), hidden = join(here, 'out/set/.ask/set');
  await expect(askWish(WISH, { ...hands, openBox: async () => { const box = await hands.openBox(); return { ...box, run: (...given) => { if (asked.programs === 5) halt.abort(); return box.run(...given); } }; } })).rejects.toThrow(/Stopped/u);
  for (const name of readdirSync(join(hidden, 'made'))) rmSync(join(hidden, 'made', name));
  for (const name of readdirSync(join(hidden, 'table'))) writeFileSync(join(hidden, 'table', name), 'broken');
  expect(await askWish(WISH, { ...hands, signal: new AbortController().signal })).toEqual({ good: COUNT, check: 0, left: 0 });
  for (const broken of ['{}', '{"wish": "a touch brighter", "plan": "", "photos": [null]}', 'no']) { writeFileSync(join(hidden, 'begun.json'), broken); expect(isForSet(join(here, 'out/set'), WISH.wish, ['mug.jpg'], new Map([['mug.jpg', 'a']]))).toBe(false); }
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

it('a line said of the set is carried out photo by photo: samples first, one question at a terminal, and nothing made twice', async () => {
  const questions: string[] = [], one = shop({ over: { terminal: { ask: (question) => { questions.push(question); return Promise.resolve(questions.length > 1 ? 'y' : 'n'); } } } }), { here, hands: own } = one, ran: string[] = [];
  /** The kit as it will be with `photos` as a set: the program of all hands out a plan, and that of one photo runs its stage. */
  const hands: Hands = { ...own, joined: { ...own.joined, photosAreSet: true }, openBox: async () => { const box = await own.openBox(); return { ...box, run: async (program, job, tools, kept, front) => {
    const { given: { names } } = job;
    if (names.length > 1) return { results: [{ kind: 'file', name: PLAN_FILE, bytes: new TextEncoder().encode(JSON.stringify({ is: 'creative-gates-set-plan', version: 1, stages: [{ verb: 'each', work: '(one) => one.light(0.3)', after: null, photos: names.map((name, n) => [name, n]) }] })) }], answer: null, printed: '' };
    ran.push(names[0]!);
    expect(program).toMatch(/^photos\.each/u);
    return box.run('photo.light(0.3)', job, tools, kept, front);
  } }; } };
  const line = { is: 'line', line: 'photos.each((one) => one.light(0.3))', given: 'photos', out: 'out/set', sets: [], json: false } as const;
  // After a no the samples stand, and the others are as they were.
  const { good, left } = await askLine(line, hands);
  expect([good > 0 && good < COUNT, good + left, ran.length, one.kinds.length]).toEqual([true, COUNT, good, 0]);
  expect(await askLine(line, hands)).toEqual({ good: COUNT, check: 0, left: 0 });
  expect([ran.length, new Set(ran).size, questions.length, pictures(here).length]).toEqual([COUNT, COUNT, 2, COUNT]);
});
