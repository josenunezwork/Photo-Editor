import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import type { ModelAsk } from '@/lib/automation/askChain/types';
import { FIRST_WORDS } from '@/lib/automation/askDesk/talkInWords';

import { askMend } from './askFailed';
import type { Hands } from './askHands';
import { standIn, type StandIn } from './askHands.harness';
import { askLine } from './askLine';
import { mendOne } from './askMendOne';
import { openRecord, type RunFile } from './askRecord';
import { askRunRecipe } from './askRunRecipe';
import { askWish } from './askWish';
import type { Asked } from './askWords';

const made: StandIn[] = [];
afterEach(() => { for (const { here } of made.splice(0)) rmSync(here, { recursive: true, force: true }); });
const RUN = { is: 'run', name: 'white-4x5', front: null, given: 'photos', out: 'out/run', project: 'shop/creative-gates', sets: [], dryRun: false, json: false } as const satisfies Asked;
const MEND = { is: 'mend', out: 'out/run', only: null, json: false, way: 'key', mostUsd: 0.5, yes: true } as const satisfies Asked;
const runOf = (here: string, out = 'out/run'): RunFile => JSON.parse(readFileSync(join(here, out, 'run.json'), 'utf8')) as RunFile;
const DOUBT = 'rest of the old ground is at its rim', NOTHING_WRONG = '{"seen": "the thing", "faults": []}';
const handIn = (program: string): string => `{"tool": "run", "done": "It is mended."}\n\`\`\`js\n${program}\n\`\`\``;

interface Desk extends StandIn { readonly asks: ModelAsk[]; readonly hands: Hands }
/** Photos of which the box doubts all but the first, the real mend, and a model whose steps at the desk are these; whoever only looks says `eye`. */
function desk(steps: readonly string[], { eye = NOTHING_WRONG, usd = 0.01 } = {}): Desk {
  const one = standIn({ photos: 2, joined: { mendOne } }), asks: ModelAsk[] = [], left = [...steps];
  made.push(one);
  let spent = 0;
  const hands: Hands = {
    ...one.hands,
    openBox: async () => { const box = await one.hands.openBox(); return { ...box, run: async (program, job, ...more) => { const ran = await box.run(program, job, ...more); return program.startsWith('const own = ') && job.given.names[0] === 'jar.jpg' ? { ...ran, printed: `Careful: a ${DOUBT}.` } : ran; } }; },
    askerFor: () => ({ asks: 2, trouble: () => null, cost: () => 'It cost a little.', usd: () => spent, ask: (ask) => { asks.push(ask); spent += usd; return Promise.resolve({ usd, ms: 1, text: ask.isLook ? eye : left.shift() ?? '{"tool": "finish", "pictures": [], "say": "It cannot be done."}' }); } }),
  };
  return { ...one, hands, asks };
}
const stepsOf = (asks: readonly ModelAsk[]): ModelAsk[] => asks.filter((one) => one.for === 'desk' && !one.isLook);

it('mends one photo of a recipe run: the model hears what made it, with which knobs, and why it failed; its line runs in the box, is looked at, and the row says by whom', async () => {
  const { asks, hands, here } = desk([handIn('return photo.light(0.2);')]);
  expect(await askRunRecipe(RUN, hands)).toEqual({ good: 1, check: 1, left: 0 });
  const [before] = runOf(here).photos.filter(({ name }) => name === 'jar.jpg');
  expect(await askMend(MEND, hands)).toEqual({ good: 2, check: 0, left: 0 });
  const [first, ...later] = stepsOf(asks), row = runOf(here).photos.find(({ name }) => name === 'jar.jpg')!;
  expect(later).toEqual([]);
  expect(first!.words.startsWith(FIRST_WORDS)).toBe(true);
  for (const told of ['white-4x5', '(photo, knobs) => photo.light(knobs.by)', '"by":0.3', DOUBT, 'jar.jpg', '`result`']) expect(first!.words).toContain(told);
  expect(first!.words).not.toContain('mug.jpg');
  // Somebody who did not make it looked at it, and what it cost stands in the row.
  expect(asks.some(({ isLook }) => isLook)).toBe(true);
  expect([row.state, row.by, row.why, row.cents]).toEqual(['good', 'mend', '', asks.length]);
  expect([row.files[0] === before!.files[0], existsSync(join(here, 'out/run', row.files[0]!)), existsSync(join(here, 'out/run', before!.files[0]!))]).toEqual([false, true, true]);
});

it('what the look still finds is to look at, and a mend that makes nothing leaves the picture there was', async () => {
  const seen = desk(Array.from({ length: 12 }, () => handIn('return photo.light(0.2);')), { eye: '{"seen": "", "faults": [{"piece": 1, "why": "its foot is bitten off"}]}' });
  await askRunRecipe(RUN, seen.hands);
  expect(await askMend(MEND, seen.hands)).toEqual({ good: 1, check: 1, left: 0 });
  expect(runOf(seen.here).photos.find(({ by }) => by === 'mend')?.why).toContain('its foot is bitten off');
  const none = desk([]);
  await askRunRecipe(RUN, none.hands);
  const [before] = runOf(none.here).photos.filter(({ name }) => name === 'jar.jpg');
  expect(await askMend(MEND, none.hands)).toEqual({ good: 1, check: 1, left: 0 });
  expect(runOf(none.here).photos.find(({ name }) => name === 'jar.jpg')).toMatchObject({ state: 'check', by: 'mend', files: before!.files, why: expect.stringMatching(/old ground.*A mend did not help/u) as string });
});

it('mends a photo of a wish with the program that Claude wrote for it, and one of a line with that line', async () => {
  const one = desk([handIn('return photo.light(0.2);')]), other = standIn(), wish = { is: 'wish', front: 3, given: 'photos/mug.jpg', out: 'out/run', wish: 'a touch brighter', mend: false, keepAs: null, project: null, json: false, way: 'key', mostUsd: 0.5, yes: true } as const satisfies Asked;
  made.push(other);
  await askWish(wish, { ...one.hands, askerFor: other.hands.askerFor });
  // A person said no to it.
  const run = runOf(one.here), record = await openRecord(join(one.here, 'out/run'), join(one.here, 'photos'), ['mug.jpg'], run.asked, run.looked);
  await record.add({ ...run.photos[0]!, state: 'left', why: 'too pale', was: { state: 'good', why: '' } });
  await record.close();
  expect(await askMend(MEND, one.hands)).toMatchObject({ good: 1 });
  for (const told of ['photo.light(0.3)', 'too pale', 'a touch brighter']) expect(stepsOf(one.asks)[0]!.words).toContain(told);
  const lined = desk([handIn('return photo.light(0.2);')]);
  await askLine({ is: 'line', front: 3, line: 'photo.sparkle(3)', given: 'photos/mug.jpg', out: 'out/run', sets: [], json: false }, lined.hands);
  expect(await askMend(MEND, lined.hands)).toMatchObject({ good: 1, left: 0 });
  expect(stepsOf(lined.asks)[0]!.words).toMatch(/It made nothing of this one[^]*photo\.sparkle\(3\)/u);
});

it('sends no more photos once the most it may cost is spent, and the same command goes on with them', async () => {
  const { asks, hands, here, said } = desk([handIn('return photo.light(0.2);')], { usd: 0.2 }), left: Hands = { ...hands, openBox: async () => ({ ...await hands.openBox(), run: (...given) => hands.openBox().then(async (box) => { const ran = await box.run(...given); return given[0].startsWith('const own = ') ? { ...ran, printed: `Careful: a ${DOUBT}.` } : ran; }) }) };
  expect(await askRunRecipe(RUN, left)).toEqual({ good: 0, check: 2, left: 0 });
  await askMend({ ...MEND, mostUsd: 0.05 }, left);
  expect([stepsOf(asks).length, runOf(here).photos.filter(({ by }) => by === 'recipe').length]).toEqual([1, 1]);
  expect(said.join('\n')).toMatch(/1 photo was not sent/u);
});
