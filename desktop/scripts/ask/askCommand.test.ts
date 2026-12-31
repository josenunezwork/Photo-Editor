import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { setPrice } from '@/lib/automation/askSet/setPrice';
import { ProgramBoxError } from '@/lib/automation/programBox/programBox';
import { mostCentsFor } from '@/ui/automation/agentRun/setRun/setRunCopy';

import { askMend, tellFailed } from './askFailed';
import { standIn, stateOf, type StandIn } from './askHands.harness';
import { askLine } from './askLine';
import { askLook } from './askLook';
import { keepRecipe, tellRecipe, tellRecipes } from './askRecipes';
import type { RunFile } from './askRecord';
import { askRunRecipe } from './askRunRecipe';
import { askWish, priceOf } from './askWish';
import { Sentence, type Asked } from './askWords';

const made: StandIn[] = [];
const fresh = (...given: Parameters<typeof standIn>): StandIn => { const one = standIn(...given); made.push(one); return one; };
afterEach(() => { for (const { here } of made.splice(0)) rmSync(here, { recursive: true, force: true }); });

const LINE = { is: 'line', line: 'photo.light(0.3)', given: 'photos/mug.jpg', out: 'out/mug', json: false } as const satisfies Asked;
const RUN = { is: 'run', name: 'white-4x5', given: 'photos', out: 'out/white', project: 'shop/creative-gates', sets: [], dryRun: false, json: false } as const satisfies Asked;
const WISH = { is: 'wish', given: 'photos/mug.jpg', out: 'out/wish', wish: 'a touch brighter', mend: false, keepAs: null, project: null, json: false, way: 'key', mostUsd: null, yes: false } as const satisfies Asked;
const MEND = { is: 'mend', out: 'out/white', only: null, json: false, way: 'key', mostUsd: null, yes: false } as const satisfies Asked;
const runOf = (here: string, out: string): RunFile => JSON.parse(readFileSync(join(here, out, 'run.json'), 'utf8')) as RunFile;
const pictures = (here: string, out: string): string[] => readdirSync(join(here, out)).filter((name) => /\.(?:png|jpg)$/u.test(name)).sort();
const said = async (work: Promise<unknown> | (() => unknown)): Promise<string> => { try { await (typeof work === 'function' ? work() : work); return ''; } catch (error) { if (!(error instanceof Sentence)) throw error; return error.message; } };

it('the words that ask nobody never build an asker, and nothing of the photos or the project changes', async () => {
  const { hands, here } = fresh({ askerFor: () => { throw new Error('An asker was built.'); }, terminal: { ask: () => { throw new Error('A question was asked.'); } } }), photos = stateOf(join(here, 'photos')), project = stateOf(join(here, 'shop'));
  expect(await askLook({ is: 'look', given: 'photos', outDir: 'views', json: false }, hands)).toMatchObject({ check: 0, left: 0 });
  expect(await askLine(LINE, hands)).toEqual({ good: 1, check: 0, left: 0 });
  expect(await askRunRecipe({ ...RUN, sets: [['by', '0.5']] }, hands)).toEqual({ good: 2, check: 0, left: 0 });
  tellRecipes({ is: 'recipes', project: 'shop/creative-gates', given: null, json: false }, hands);
  tellRecipe({ is: 'show', name: 'white-4x5', project: null, given: 'shop', json: false }, hands);
  expect(tellFailed({ is: 'failed', out: 'out/white', json: false }, hands)).toEqual({ good: 2, check: 0, left: 0 });
  expect([stateOf(join(here, 'photos')), stateOf(join(here, 'shop'))]).toEqual([photos, project]);
  expect(runOf(here, 'out/white')).toMatchObject({ looked: 'code', asked: { word: 'run', what: 'white-4x5', knobs: { color: '#ffffff', by: 0.5 } }, sum: { good: 2, missing: 0 } });
});

it('writes over no name: a second picture gets a name of its own, and a folder of somebody else is left as it is', async () => {
  const { hands, here } = fresh();
  await askLine(LINE, hands);
  const first = stateOf(join(here, 'out/mug')).filter((line) => !line.startsWith('.ask') && !line.startsWith('run.json'));
  await askLine({ ...LINE, line: 'photo.light(0.5)' }, hands);
  expect(pictures(here, 'out/mug')).toHaveLength(2);
  expect(stateOf(join(here, 'out/mug'))).toEqual(expect.arrayContaining(first));
  // The folder of the photos, a folder with files of its own, and the folder of another run.
  mkdirSync(join(here, 'mine')); writeFileSync(join(here, 'mine/mug-new.jpg'), 'mine');
  for (const [given, out] of [['photos/mug.jpg', 'photos'], ['photos', 'photos/new'], ['photos/mug.jpg', 'mine']] as const) { const before = stateOf(join(here, out.split('/')[0]!)); expect(await said(askLine({ ...LINE, given, out }, hands))).not.toBe(''); expect(stateOf(join(here, out.split('/')[0]!))).toEqual(before); }
  const before = stateOf(join(here, 'out/mug'));
  expect(await said(askRunRecipe({ ...RUN, out: 'out/mug' }, hands))).toMatch(/another run/u);
  expect(stateOf(join(here, 'out/mug'))).toEqual(before);
  // A look that is there, and a recipe that is kept.
  const look = { is: 'look', given: 'photos/mug.jpg', outDir: 'views', json: false } as const;
  await askLook(look, hands);
  const views = stateOf(join(here, 'views'));
  await askLook(look, hands);
  expect(stateOf(join(here, 'views'))).toEqual(views);
  const kept = stateOf(join(here, 'shop')), keep = { is: 'keep', file: 'shop/creative-gates/recipes/white-4x5.recipe.json', as: 'white-4x5', project: 'shop/creative-gates', json: false } as const;
  expect(await said(() => keepRecipe(keep, hands))).toMatch(/already/u);
  expect(stateOf(join(here, 'shop'))).toEqual(kept);
  keepRecipe({ ...keep, as: 'cream' }, hands);
  expect(JSON.parse(readFileSync(join(here, 'shop/creative-gates/recipes/cream.recipe.json'), 'utf8'))).toMatchObject({ name: 'cream', program: '(photo, knobs) => photo.light(knobs.by)' });
  for (const as of ['../cream', '.hidden', 'a/b', '']) expect(await said(() => keepRecipe({ ...keep, as }, hands))).not.toBe('');
});

it('a run that was stopped goes on where it was, and makes nothing twice', async () => {
  const one = fresh({ photos: 4 }), { asked, halt, hands, here } = one, calls = asked.recipes, runRecipe = hands.joined.runRecipe!;
  // Stopped while the second photo is made: that one is not kept.
  const stopping = { ...hands, joined: { ...hands.joined, runRecipe: (job: Parameters<typeof runRecipe>[0]) => { if (calls.length === 1) halt.abort(); return runRecipe(job); } } };
  expect(await said(askRunRecipe(RUN, stopping))).toMatch(/Stopped\. 1 of 4/u);
  const first = stateOf(join(here, 'out/white')).filter((line) => /^[^.].*\.png /u.test(line));
  expect([first.length, runOf(here, 'out/white').sum]).toEqual([1, { good: 1, check: 0, left: 0, cents: 0, missing: 3 }]);
  const going = { ...hands, signal: new AbortController().signal };
  expect(await askRunRecipe(RUN, going)).toEqual({ good: 4, check: 0, left: 0 });
  expect([calls.length, new Set(calls.slice(2)).size, pictures(here, 'out/white').length]).toEqual([5, 3, 4]);
  expect(stateOf(join(here, 'out/white'))).toEqual(expect.arrayContaining(first));
  // All is made: neither the box nor the recipe is asked again, also for a line.
  const boxes = asked.boxes;
  await askRunRecipe(RUN, going); await askLine(LINE, going); await askLine(LINE, going);
  expect([calls.length, asked.boxes - boxes, pictures(here, 'out/white').length]).toEqual([5, 1, 4]);
  // A changed knob makes its photos anew, beside the others; a picture that somebody took away is made again.
  await askRunRecipe({ ...RUN, sets: [['by', '0.6']] }, going);
  expect([calls.length, pictures(here, 'out/white').length]).toEqual([9, 8]);
  rmSync(join(here, 'out/white', runOf(here, 'out/white').photos[0]!.files[0]!));
  await askRunRecipe({ ...RUN, sets: [['by', '0.6']] }, going);
  expect(calls.length).toBe(10);
});

it('a line that stops leaves its photos, with what the kit said; and what code doubts is to look at', async () => {
  const { hands, here, said: told } = fresh();
  expect(await askLine({ ...LINE, line: 'photo.sparkle(3)', out: 'out/bad' }, hands)).toEqual({ good: 0, check: 0, left: 1 });
  expect([pictures(here, 'out/bad'), runOf(here, 'out/bad').photos[0]]).toMatchObject([[], { state: 'left', files: [], by: 'line' }]);
  expect(runOf(here, 'out/bad').photos[0]!.why).toMatch(/sparkle/u);
  expect(told.join('\n')).toMatch(/Nobody but code looks/u);
  // A cut that its tool is not sure of: the picture is made, and the photo is to look at, with that doubt as the reason.
  const tools = hands.macTools(''), unsure = { ...hands, macTools: () => ({ ...tools, cutOut: async (...given: Parameters<typeof tools.cutOut>) => ({ ...await tools.cutOut(...given), doubt: 'Nobody could say whether its outline is right.' }) }) };
  expect(await askLine({ ...LINE, line: "photo.find('the mug', [8, 8, 60, 50]).light(0.4)", out: 'out/unsure' }, unsure)).toEqual({ good: 0, check: 1, left: 0 });
  expect([pictures(here, 'out/unsure').length, runOf(here, 'out/unsure').photos[0]]).toMatchObject([1, { state: 'check', why: 'Nobody could say whether its outline is right.' }]);
  // The photo as it was is no result.
  expect(await askLine({ ...LINE, line: 'photo.light(0)', out: 'out/same' }, hands)).toEqual({ good: 0, check: 0, left: 1 });
  expect(pictures(here, 'out/same')).toEqual([]);
  expect(tellFailed({ is: 'failed', out: 'out/same', json: false }, hands)).toEqual({ good: 0, check: 0, left: 1 });
  expect(await said(() => tellFailed({ is: 'failed', out: 'photos', json: false }, hands))).toMatch(/no record/u);
});

it('a wish builds nobody and sends nothing before the one yes, never asks twice, and is held to what was typed', async () => {
  const mostOf: number[] = [], one = fresh(), { asked, hands, here } = one, counted = { ...hands, askerFor: (...given: Parameters<typeof hands.askerFor>) => { mostOf.push(given[1]); return hands.askerFor(...given); } };
  // Nobody at a terminal: only --yes together with --most lets it go.
  for (const paying of [{}, { yes: true }, { mostUsd: 0.2 }]) expect(await said(askWish({ ...WISH, ...paying }, counted))).toMatch(/--yes together with --most/u);
  // At a terminal: the price is in the question, and anything but a yes ends it.
  const questions: string[] = [], atTerminal = (answer: string) => ({ ...counted, terminal: { ask: (question: string) => { questions.push(question); return Promise.resolve(answer); } } });
  for (const answer of ['n', '', 'yes please']) expect(await said(askWish(WISH, atTerminal(answer)))).toMatch(/Nothing was sent/u);
  expect(questions[0]).toMatch(/go to Claude.*never more than .* cents.*Go on\?/u);
  expect([asked.askers, asked.boxes, asked.questions, existsSync(join(here, 'out/wish/run.json')) ? runOf(here, 'out/wish').photos : []]).toEqual([0, 0, 0, []]);
  expect(await askWish({ ...WISH, yes: true, mostUsd: 0.2 }, counted)).toEqual({ good: 1, check: 0, left: 0 });
  const sent = asked.questions;
  expect([mostOf, sent > 0, runOf(here, 'out/wish')]).toMatchObject([[0.2], true, { looked: 'model', asked: { word: 'wish', what: 'a touch brighter' }, photos: [{ by: 'wish', state: 'good', cents: 2 }] }]);
  // The same again, by whoever: done, so nobody is built or asked.
  await askWish(WISH, atTerminal('y')); await askWish({ ...WISH, yes: true, mostUsd: 0.2 }, counted);
  expect([asked.askers, asked.questions, pictures(here, 'out/wish').length]).toEqual([1, sent, 1]);
  // The Mac gave up after Claude had written: that answer is kept, and the same command does not ask for it again.
  const asksBefore = asked.questions, failing = { ...counted, openBox: async () => ({ ...await hands.openBox(), run: () => Promise.reject(new ProgramBoxError('crashed')) }) };
  expect(await said(askWish({ ...WISH, out: 'out/later', yes: true, mostUsd: 1 }, failing))).toMatch(/no room/u);
  const inVain = asked.questions - asksBefore;
  await askWish({ ...WISH, out: 'out/later', yes: true, mostUsd: 1 }, counted);
  expect([inVain > 0, asked.questions - asksBefore - inVain]).toEqual([true, sent - 1]);
  mostOf.splice(1);
  // Without a ceiling typed it is the price of the wish; a higher one typed does not raise it.
  await askWish({ ...WISH, out: 'out/again' }, atTerminal(' Y '));
  await askWish({ ...WISH, out: 'out/more', yes: true, mostUsd: 50 }, counted);
  expect(mostOf).toEqual([0.2, priceOf(1).mostUsd, priceOf(1).mostUsd]);
});

it('what is not joined yet says so before anything is sent, and a wish over more than 8 photos is refused with the next step', async () => {
  const { asked, hands, here } = fresh({ photos: 9, joined: { runRecipe: null, mendOne: null }, terminal: { ask: () => Promise.resolve('y') } });
  expect(await said(askWish({ ...WISH, given: 'photos' }, hands))).toMatch(/9 photos.*8 at most.*npm run ask -- run/u);
  expect(await said(askLine({ ...LINE, given: 'photos' }, hands))).toMatch(/8 at most.*recipe/u);
  expect(await said(askRunRecipe(RUN, hands))).toMatch(/not joined/u);
  expect(await said(askWish({ ...WISH, keepAs: 'white' }, hands))).toMatch(/not joined/u);
  expect(await askRunRecipe({ ...RUN, dryRun: true }, hands)).toEqual({ good: 0, check: 0, left: 0 });
  expect([asked.askers, asked.boxes, existsSync(join(here, 'out'))]).toEqual([0, 0, false]);
  // The set itself: its price is the app's, and it is asked for like any run that sends.
  expect(priceOf(9)).toEqual({ aboutUsd: setPrice(9).about / 100, mostUsd: setPrice(9).most / 100 });
  expect(mostCentsFor(9, 'once')).toBe(setPrice(9).most);
  const sets: unknown[] = [], mostOf: number[] = [], withSet = { ...hands, terminal: null, askerFor: (...given: Parameters<typeof hands.askerFor>) => { mostOf.push(given[1]); return hands.askerFor(...given); }, joined: { ...hands.joined, runSet: ({ mend, mostUsd }: { readonly mend: boolean; readonly mostUsd: number }) => { sets.push({ mend, mostUsd }); return Promise.resolve(); } } };
  expect(await said(askWish({ ...WISH, given: 'photos', out: 'out/set' }, withSet))).toMatch(/9 photos.*--yes together with --most/u);
  await askWish({ ...WISH, given: 'photos', out: 'out/set', yes: true, mostUsd: 1, mend: true }, withSet);
  await askWish({ ...WISH, given: 'photos', out: 'out/set', yes: true, mostUsd: 9 }, withSet);
  expect([sets, mostOf]).toEqual([[{ mend: true, mostUsd: 1 }, { mend: false, mostUsd: setPrice(9).most / 100 }], [1, setPrice(9).most / 100]]);
  rmSync(join(here, 'out'), { recursive: true });
  // A recipe that would pay, a knob it has not, and a value of another kind.
  writeFileSync(join(here, 'shop/creative-gates/recipes/drawn.recipe.json'), JSON.stringify({ is: 'creative-gates-recipe', version: 1, name: 'drawn', front: 3, program: '(photo) => photo', knobs: {}, needs: ['imagine'] }));
  writeFileSync(join(here, 'shop/creative-gates/recipes/later.recipe.json'), JSON.stringify({ is: 'creative-gates-recipe', version: 2, name: 'later', front: 3, program: '(photo) => photo', knobs: {} }));
  const { hands: joined } = fresh();
  writeFileSync(join(joined.here, 'shop/creative-gates/recipes/drawn.recipe.json'), JSON.stringify({ is: 'creative-gates-recipe', version: 1, name: 'drawn', front: 3, program: '(photo) => photo', knobs: {}, needs: ['imagine'] }));
  expect(await said(askRunRecipe({ ...RUN, name: 'drawn' }, joined))).toMatch(/paid/u);
  expect(await said(askRunRecipe({ ...RUN, name: 'later' }, hands))).toMatch(/no recipe of that name/u);
  for (const set of [['size', '4:5'], ['by', 'much'], ['color', 'white']] as const) expect(await said(askRunRecipe({ ...RUN, sets: [set] }, joined))).not.toBe('');
  expect(existsSync(join(joined.here, 'out'))).toBe(false);
});

it('a mend says the most it may cost, is held to what was typed, keeps what was there, and sends no photo twice by itself', async () => {
  const mostOf: number[] = [], { asked, hands, here } = fresh({ photos: 3 }), runRecipe = hands.joined.runRecipe!, mendOne = hands.joined.mendOne!;
  // Two of three come out of the recipe with a doubt.
  const doubting = { ...hands, askerFor: (...given: Parameters<typeof hands.askerFor>) => { mostOf.push(given[1]); return hands.askerFor(...given); }, joined: { ...hands.joined, runRecipe: async (job: Parameters<typeof runRecipe>[0]) => ({ ...await runRecipe(job), ...(job.name === 'mug.jpg' ? {} : { state: 'check' as const, why: 'A rest of the old ground at its rim.' }) }) } };
  expect(await askRunRecipe(RUN, doubting)).toEqual({ good: 1, check: 2, left: 0 });
  expect(await said(askMend(MEND, doubting))).toMatch(/--yes together with --most/u);
  expect(await said(askMend({ ...MEND, only: ['mug.jpg'] }, doubting))).toMatch(/--only/u);
  expect(asked.askers).toBe(0);
  // One is mended, one is not: the picture it had stays its picture.
  const sent: string[] = [], failing = { ...doubting, joined: { ...doubting.joined, mendOne: async (job: Parameters<typeof mendOne>[0]) => { sent.push(job.row.name); return job.row.name === 'jar.jpg' ? { state: 'left' as const, why: 'It is still there.', results: [] } : mendOne(job); } } };
  expect(await askMend({ ...MEND, yes: true, mostUsd: 0.2 }, failing)).toEqual({ good: 2, check: 1, left: 0 });
  const jar = runOf(here, 'out/white').photos.find(({ name }) => name === 'jar.jpg')!;
  expect([mostOf, sent, jar.by, jar.files.length, existsSync(join(here, 'out/white', jar.files[0]!))]).toEqual([[0.2], ['jar.jpg', 'more-1.jpg'], 'mend', 1, true]);
  expect(jar.why).toMatch(/rest of the old ground.*mend did not help/u);
  // Again: the one that a mend did not help is named, and not sent.
  await askMend({ ...MEND, yes: true, mostUsd: 5 }, failing);
  expect([sent.length, asked.askers]).toEqual([2, 1]);
  await askMend({ ...MEND, yes: true, mostUsd: 5, only: ['jar.jpg'] }, doubting);
  expect([asked.mends, mostOf.at(-1), runOf(here, 'out/white').sum]).toMatchObject([['more-1.jpg', 'jar.jpg'], 0.12, { good: 3, check: 0 }]);
});
