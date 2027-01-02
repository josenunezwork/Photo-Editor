import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { writePsdUint8Array } from 'ag-psd';
import jpeg from 'jpeg-js';
import { afterEach, expect, it, vi } from 'vitest';

import { NoAnswer, type ModelAsk } from '@/lib/automation/askChain/types';
import { WALK_PAGE } from '@/lib/automation/askLook/look';
import { setPrice } from '@/lib/automation/askSet/setPrice';
import { cutOut as cutFree } from '@/lib/automation/cutTool/cutOut';
import { lineRecipeText } from '@/lib/automation/lineRecipe/lineRecipe';
import { chainPage } from '@/lib/automation/program/chainPage';
import { ProgramBoxError } from '@/lib/automation/programBox/programBox';
import { seenEdge } from '@/lib/automation/programBox/seenUnit';
import { parseImageDisplayDimensionsFromPrefix } from '@/lib/image/fastHeaderProbe';
import { mostCentsFor } from '@/ui/automation/agentRun/setRun/setRunCopy';

import { canTestDesk } from '../pydesk/lockedPython';
import { askMend, tellFailed } from './askFailed';
import { LIST, layCard } from './askCards.harness';
import { askCards } from './askCards';
import type { AskBox } from './askHands';
import { recipeOn, standIn, stateOf, type StandIn } from './askHands.harness';
import { askLine } from './askLine';
import { askLook } from './askLook';
import { askPython } from './askPython';
import { keepRecipe, tellRecipe, tellRecipes } from './askRecipes';
import type { RunFile } from './askRecord';
import { kitPage } from './askRun';
import { askRunRecipe } from './askRunRecipe';
import { askWish, priceOf } from './askWish';
import { Sentence, type Asked } from './askWords';

const made: StandIn[] = [];
const fresh = (...given: Parameters<typeof standIn>): StandIn => { const one = standIn(...given); made.push(one); return one; };
afterEach(() => { for (const { here } of made.splice(0)) rmSync(here, { recursive: true, force: true }); });

const LINE = { is: 'line', front: 3, line: 'photo.light(0.3)', given: 'photos/mug.jpg', out: 'out/mug', sets: [], json: false } as const satisfies Asked;
const RUN = { is: 'run', name: 'white-4x5', front: null, given: 'photos', out: 'out/white', project: 'shop/creative-gates', sets: [], dryRun: false, json: false } as const satisfies Asked;
const WISH = { is: 'wish', front: 3, given: 'photos/mug.jpg', out: 'out/wish', wish: 'a touch brighter', mend: false, keepAs: null, project: null, json: false, way: 'key', mostUsd: null, yes: false } as const satisfies Asked;
const MEND = { is: 'mend', out: 'out/white', only: null, json: false, way: 'key', mostUsd: null, yes: false } as const satisfies Asked;
const runOf = (here: string, out: string): RunFile => JSON.parse(readFileSync(join(here, out, 'run.json'), 'utf8')) as RunFile;
const pictures = (here: string, out: string): string[] => readdirSync(join(here, out)).filter((name) => /\.(?:png|jpg)$/u.test(name)).sort();
/** Keeps `recipe` in the project of a stand-in. */
const keepIn = (here: string, recipe: ReturnType<typeof recipeOn>): void => { writeFileSync(join(here, `shop/creative-gates/recipes/${recipe.name}.recipe.json`), lineRecipeText(recipe)); };
const countsIn = (here: string): unknown => (JSON.parse(readFileSync(join(here, 'shop/creative-gates/recipes/white-4x5.recipe.json'), 'utf8')) as { did: unknown }).did;
/** The box of these hands with another way to run a program. */
const boxWith = (hands: StandIn['hands'], run: (box: AskBox) => AskBox['run']): StandIn['hands'] => ({ ...hands, openBox: async () => { const box = await hands.openBox(); return { ...box, run: run(box) }; } });
const said = async (work: Promise<unknown> | (() => unknown)): Promise<string> => { try { await (typeof work === 'function' ? work() : work); return ''; } catch (error) { if (!(error instanceof Sentence)) throw error; return error.message; } };

it('the words that ask nobody never build an asker, and nothing of the photos or the project changes but the counts of the recipe that ran', async () => {
  const { hands, here } = fresh({ askerFor: () => { throw new Error('An asker was built.'); }, terminal: { ask: () => { throw new Error('A question was asked.'); } } }), photos = stateOf(join(here, 'photos')), project = stateOf(join(here, 'shop')), text = readFileSync(join(here, 'shop/creative-gates/recipes/white-4x5.recipe.json'), 'utf8');
  expect(await askLook({ is: 'look', front: 3, given: 'photos', outDir: 'views', json: false }, hands)).toMatchObject({ check: 0, left: 0 });
  expect(await askLine(LINE, hands)).toEqual({ good: 1, check: 0, left: 0 });
  expect(stateOf(join(here, 'shop'))).toEqual(project);
  expect(await askRunRecipe({ ...RUN, sets: [['by', '0.5']] }, hands)).toEqual({ good: 2, check: 0, left: 0 });
  await tellRecipes({ is: 'recipes', project: 'shop/creative-gates', given: null, json: false }, hands);
  await tellRecipe({ is: 'show', name: 'white-4x5', project: null, given: 'shop', json: false }, hands);
  expect(tellFailed({ is: 'failed', out: 'out/white', json: false }, hands)).toEqual({ good: 2, check: 0, left: 0 });
  // The recipe is the same but for its counts, and no other file came or went.
  expect(stateOf(join(here, 'photos'))).toEqual(photos);
  expect([readdirSync(join(here, 'shop/creative-gates/recipes')), countsIn(here)]).toEqual([['white-4x5.recipe.json'], { ran: 3, good: 3, check: 0, left: 0, failedOn: [] }]);
  expect({ ...JSON.parse(readFileSync(join(here, 'shop/creative-gates/recipes/white-4x5.recipe.json'), 'utf8')) as object, did: null }).toEqual({ ...JSON.parse(text) as object, did: null });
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
  const look = { is: 'look', front: 3, given: 'photos/mug.jpg', outDir: 'views', json: false } as const;
  await askLook(look, hands);
  const views = stateOf(join(here, 'views'));
  await askLook(look, hands);
  expect(stateOf(join(here, 'views'))).toEqual(views);
  const kept = stateOf(join(here, 'shop')), keep = { is: 'keep', file: 'shop/creative-gates/recipes/white-4x5.recipe.json', as: 'white-4x5', project: 'shop/creative-gates', json: false } as const;
  expect(await said(keepRecipe(keep, hands))).toMatch(/already/u);
  expect(await said(keepRecipe({ ...keep, as: 'White-4x5' }, hands))).toMatch(/already/u);
  expect(stateOf(join(here, 'shop'))).toEqual(kept);
  await keepRecipe({ ...keep, as: 'cream' }, hands);
  expect(JSON.parse(readFileSync(join(here, 'shop/creative-gates/recipes/cream.recipe.json'), 'utf8'))).toMatchObject({ name: 'cream', program: '(photo, knobs) => photo.light(knobs.by)' });
  for (const as of ['../cream', '.hidden', 'a/b', '']) expect(await said(keepRecipe({ ...keep, as }, hands))).not.toBe('');
});

it('a run that was stopped goes on where it was, and makes nothing twice', async () => {
  const one = fresh({ photos: 4 }), { asked, halt, hands, here } = one, calls = asked.recipes;
  // Stopped while the second photo is made: that one is not kept.
  const stopping = boxWith(hands, (box) => (...given) => { if (calls.length === 1) halt.abort(); return box.run(...given); });
  expect(await said(askRunRecipe(RUN, stopping))).toMatch(/Stopped\. 1 of 4/u);
  const first = stateOf(join(here, 'out/white')).filter((line) => /^[^.].*\.jpg /u.test(line));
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
  const tools = hands.macTools(''), unsure = { ...hands, macTools: () => ({ ...tools, cut: async (...given: Parameters<typeof cutFree>) => { const one = await cutFree(...given); return one.ok ? { ...one, use: 'look' as const, say: ['Its foot is hard to tell from the ground.'] } : one; } }) };
  expect(await askLine({ ...LINE, line: "photo.find('the mug', [70, 35, 170, 150]).light(0.4)", out: 'out/unsure' }, unsure)).toEqual({ good: 0, check: 1, left: 0 });
  expect([pictures(here, 'out/unsure').length, runOf(here, 'out/unsure').photos[0]]).toMatchObject([1, { state: 'check', by: 'line' }]);
  expect(runOf(here, 'out/unsure').photos[0]!.why).toMatch(/Nobody looked at how “the mug” was cut out.*Its foot is hard to tell/u);
  // The photo as it was is no result.
  expect(await askLine({ ...LINE, line: 'photo.light(0)', out: 'out/same' }, hands)).toEqual({ good: 0, check: 0, left: 1 });
  expect(pictures(here, 'out/same')).toEqual([]);
  expect(tellFailed({ is: 'failed', out: 'out/same', json: false }, hands)).toEqual({ good: 0, check: 0, left: 1 });
  expect(await said(() => tellFailed({ is: 'failed', out: 'photos', json: false }, hands))).toMatch(/no record/u);
});

it.each([['a line', 3, { line: 'for (const one of photos) one.light(0.3).save()' }], ['a sheet of a set', 10, { front: 4, line: 'photos.sheet({columns: 2}).save()' }], ['a function of the photo', 3, { line: '(photo, knobs) => photo.light(knobs.by)', sets: [['by', '0.3']] }]] as const)('%s makes the others where a file cannot be opened, and names that one', async (_, photos, over) => {
  const { hands, here, said: told } = fresh({ photos }), asked = { ...LINE, given: 'photos', out: 'out/all', ...over }, jar = join(here, 'photos/jar.jpg'), whole = readFileSync(jar);
  for (const spoil of [() => { writeFileSync(jar, whole.subarray(0, 300)); }, () => { chmodSync(jar, 0); }]) {
    spoil();
    expect(await askLine(asked, hands)).toEqual({ good: photos - 1, check: 0, left: 1 });
    expect(runOf(here, 'out/all').photos.find(({ state }) => state === 'left')).toMatchObject({ name: 'jar.jpg', why: expect.stringMatching(/^jar\.jpg cannot be read\. (?:It is damaged or not whole|This Mac does not let .*)\.$/u) as string });
    expect(told.join('\n')).toContain('Left as it was: jar.jpg.');
  }
  // Once it can be opened, the same command makes it.
  chmodSync(jar, 0o644); writeFileSync(jar, whole);
  expect(await askLine(asked, hands)).toEqual({ good: photos, check: 0, left: 0 });
});

it.each([3, 12])('a line that only answers in words tells of each of %i photos but one that cannot be opened, and that one failed', async (photos) => {
  const { hands, here, said: told } = fresh({ photos });
  writeFileSync(join(here, 'photos/jar.jpg'), 'no photo');
  const counts = { good: 0, check: 0, left: 1 }, asked = { ...LINE, front: 4 as const, given: 'photos', out: 'out/facts', line: 'for (const one of await photos.facts) console.log(one.name, one.width)' };
  for (let again = 0; again < 2; again += 1) {
    told.length = 0;
    expect(await askLine(asked, hands)).toEqual(counts);
    expect(told.join('\n')).toMatch(/^mug\.jpg \d+$/mu);
    expect(runOf(here, 'out/facts').sum.left).toBe(1);
    expect(told.filter((line) => line.startsWith('Left as it was:'))).toEqual([expect.stringMatching(/^Left as it was: jar\.jpg\. jar\.jpg cannot be read\./u)]);
  }
  expect(tellFailed({ is: 'failed', out: 'out/facts', json: false }, hands)).toEqual(counts);
});

it.each([1, 2])('a line that takes a number where none is hears a way that works, over %i photos', async (photos) => {
  const { hands, here, said: told } = fresh({ photos }), asked = { ...LINE, front: 4 as const, given: 'photos' }, mug = join(here, 'photos/mug.jpg'), whole = readFileSync(mug), { macTools } = hands, blind: StandIn['hands'] = { ...hands, macTools: (kept) => ({ ...macTools(kept), cutout: () => Promise.reject(new NoAnswer('Nothing stands out.')) }) };
  // One photo has no number only where nothing stands out in it.
  if (photos === 1) writeFileSync(mug, jpeg.encode({ width: 240, height: 180, data: Buffer.alloc(240 * 180 * 4, 205) }, 95).data);
  expect(await askLine({ ...asked, line: 'found[1].light(0.3)', out: 'out/number' }, blind)).toEqual({ good: 0, check: 0, left: photos });
  writeFileSync(mug, whole);
  const way = /(?:\(photo\) => )?photo\.find\('[^']+', [^)]+\)/u.exec(told.join('\n'))![0].replace('[left, top, right, bottom]', '[80, 45, 160, 140]');
  const { check, good, left } = await askLine({ ...asked, line: `${way}.light(0.3)`, out: 'out/way' }, hands);
  expect([good + check, left]).toEqual([photos, 0]);
});

/** The real box, whose kit says this of it, too. */
const saying = (hands: StandIn['hands'], ...signs: string[]): StandIn['hands'] => boxWith(hands, (box) => async (...given) => ({ ...await box.run(...given), printed: signs.map((sign) => `Careful: ${sign}`).join('\n') }));
const CUT_OFF = 'mug.jpg: the photo cuts it off at the right, so it stays at that edge.';

it('what is said of one photo of a set makes that one to look at, and the others stay good', async () => {
  const { hands, here, rows, said: told } = fresh({ photos: 3 }), LIGHT = { ...LINE, given: 'photos', line: 'for (const one of photos) one.light(0.3).save()', out: 'out/set' }, whole = saying(hands, CUT_OFF);
  expect(await askLine(LIGHT, whole)).toEqual({ good: 2, check: 1, left: 0 });
  expect(runOf(here, 'out/set').photos.map(({ name, state, why }) => [name, state, why])).toEqual([['jar.jpg', 'good', ''], ['more-1.jpg', 'good', ''], ['mug.jpg', 'check', CUT_OFF]]);
  expect([told.filter((line) => line.includes('cuts it off')).length, rows.some(({ is }) => is === 'set')]).toEqual([1, false]);
  expect(tellFailed({ is: 'failed', out: 'out/set', json: false }, hands)).toEqual({ good: 2, check: 1, left: 0 });
  // One picture of all of them has that fault, whoever else is in it, and it is told once.
  told.length = 0;
  expect(await askLine({ ...LIGHT, front: 4, line: "photos.sheet({columns: 3}).save('all.jpg')", out: 'out/sheet' }, whole)).toEqual({ good: 0, check: 3, left: 0 });
  expect(told.filter((line) => line.includes('cuts it off'))).toEqual([`Look at all.jpg: ${CUT_OFF}`]);
});

it('a photo that is too small is named by the kit itself, and a large one of the same set stays good', async () => {
  const { hands, here } = fresh({ photos: 3 }), large = fresh({ by: 8 }).here;
  writeFileSync(join(here, 'photos/jar.jpg'), readFileSync(join(large, 'photos/jar.jpg')));
  await askLine({ ...LINE, given: 'photos', line: 'for (const one of photos) one.fit([2000, 2000]).save()', out: 'out/set' }, hands);
  const { photos, sum } = runOf(here, 'out/set');
  expect([photos.filter(({ why }) => /larger it would get soft/u.test(why)).map(({ name }) => name), sum]).toMatchObject([['more-1.jpg', 'mug.jpg'], { good: 1, check: 2, left: 0 }]);
});

it('what names no photo keeps each of them to look at, and is told once', async () => {
  const { hands, here, said: told } = fresh({ photos: 3 }), why = 'A rest of the old ground is at its rim.', asked = { ...LINE, given: 'photos', line: 'for (const one of photos) one.light(0.3).save()', out: 'out/set' }, all = { good: 0, check: 3, left: 0 }, once = (): void => { expect(told.filter((line) => line.includes(why))).toEqual([expect.stringMatching(/^Look at jar.*, more-1.*, mug.*, for this does not say which/u)]); told.length = 0; };
  expect(await askLine(asked, saying(hands, 'a rest of the old ground is at its rim.'))).toEqual(all);
  once();
  expect(await askLine(asked, hands)).toEqual(all);
  once();
  expect(tellFailed({ is: 'failed', out: 'out/set', json: false }, hands)).toEqual(all);
  once();
  expect(runOf(here, 'out/set').photos.map((one) => one.why)).toEqual([why, why, why]);
});

const SMALL = "fit(p, name === 'mug.jpg' ? [900, 900] : [200, 200])", OWN = (made: string): string => `for (const name of files) { const p = await readPicture(name); savePicture(${made}, name.replace('.jpg', '-new.jpg')); }`;
it.each([['a picture as it was read', OWN(SMALL), { good: 2, check: 1, left: 0 }], ['a changed one, whose photo nobody knows', OWN(SMALL.replace('(p,', '(fixLight(p, {by: 0.1}),')), { good: 0, check: 3, left: 0 }], ['one that is laid into the picture of another', "const jar = await readPicture('jar.jpg'), doc = newFile(jar); doc.add(jar, {name: 'jar'}); doc.add(fit(await readPicture('mug.jpg'), [900, 900]), {name: 'mug'}); savePicture(doc.draw(), 'jar-new.jpg');", { good: 1, check: 1 }]] as const)('in a program of one’s own a doubt never leaves its picture good: %s', async (_, line, counts) => {
  const { hands, here } = fresh({ photos: 3 });
  expect(await askLine({ ...LINE, given: 'photos', line, out: 'out/white' }, hands)).toMatchObject(counts);
  const { photos } = runOf(here, 'out/white'), odd = photos.find(({ files }) => files.includes(line.includes('doc.') ? 'jar-new.jpg' : 'mug-new.jpg'))!;
  expect([odd.state, odd.why]).toEqual(['check', expect.stringContaining('larger it would get soft')]);
});

const LAID = "const jar = await readPicture('jar.jpg'), mug = fit(await readPicture('mug.jpg'), [900, 900]), doc = newFile(jar); doc.add(jar, {name: 'jar'}); doc.add(mug, {name: 'mug'}); savePicture(doc.draw(), 'jar-new.jpg');", BOTH = `${LAID} savePicture(mug, 'mug-new.jpg');`;
it.each([['the answer names it', `${LAID} answer({did: 'done', say: 'The thing of “mug.jpg” lies in the picture of the jar.'});`], ['it has a picture of its own too', BOTH]] as const)('a soft photo laid into the picture of another leaves that one good nowhere, and on no card: %s', async (_, line) => {
  const { hands, here } = fresh({ photos: 3 });
  layCard(here, LIST);
  await askLine({ ...LINE, given: 'photos', line, out: 'out/white' }, hands);
  expect(runOf(here, 'out/white').photos.find(({ files }) => files.includes('jar-new.jpg'))).toMatchObject({ state: 'check', why: expect.stringContaining('larger it would get soft') as string });
  await askCards({ is: 'cards', card: 'card.psd', list: 'rows.csv', photos: 'out/white', out: 'out/cards', sizes: [], json: false }, hands);
  expect(runOf(here, 'out/cards').photos.filter(({ of, state }) => of === 'jar-new.jpg' && state !== 'left')).toEqual([]);
});

it.each([['one of them is made too large', OWN(SMALL), ['mug.jpg']], ['it is laid into another one too', BOTH, ['jar.jpg', 'mug.jpg']]] as const)('in a wish over several photos a soft one is never good, and the others stay so: %s', async (_, program, soft) => {
  const { hands, here } = fresh({ photos: 3 }), asker = hands.askerFor('key', 1, here, null);
  const ask: typeof asker.ask = async (one, signal) => { const got = await asker.ask(one, signal); return one.for === 'steer' ? { ...got, text: `\`\`\`js\n${program} answer({did: 'done', say: 'All are square.'});\n\`\`\`` } : got; };
  await askWish({ ...WISH, given: 'photos', yes: true, mostUsd: 1 }, { ...hands, askerFor: () => ({ ...asker, asks: 4, ask }) });
  const { photos } = runOf(here, 'out/wish');
  expect(photos.filter(({ state }) => state === 'check').map(({ name }) => name).sort()).toEqual(soft);
  for (const { state, why } of photos) if (state === 'check') expect(why.match(/larger it would get soft/gu)).toHaveLength(1);
});

it('a photo with a doubt goes on no card, and the command ends as one with something left', async () => {
  const { hands, here } = fresh({ photos: 3 });
  layCard(here, LIST);
  await askLine({ ...LINE, given: 'photos', line: OWN(SMALL), out: 'out/white' }, hands);
  await askCards({ is: 'cards', card: 'card.psd', list: 'rows.csv', photos: 'out/white', out: 'out/cards', sizes: [], json: false }, hands);
  expect(runOf(here, 'out/cards').photos.filter(({ of, state }) => of?.startsWith('mug') && state !== 'left')).toEqual([]);
  expect(runOf(here, 'out/cards').sum.left).toBeGreaterThan(0);
});

it('a line that could take another photo for the one that is missing makes nothing, and says how to go on', async () => {
  const { hands, here } = fresh({ photos: 3 }), light = 'photos.forEach((one, n) => one.light([0.1, 0.5, 0.2][n]).save())';
  writeFileSync(join(here, 'photos/jar.jpg'), 'no photo');
  for (const [front, line, way] of [[3, light, 'for (const one of photos)'], [3, 'photos[1].light(0.3).save()', 'for (const one of photos)'], [4, 'photos.each((one, n) => one.light([0.1, 0.5, 0.2][n]))', 'photos.each((one) =>']] as const) expect(await said(askLine({ ...LINE, given: 'photos', out: `out/front${front.toString()}`, front, line }, hands))).toMatch(new RegExp(`^jar\\.jpg cannot be read.*Nothing was made.*${way.replaceAll(/[()]/gu, '\\$&')}`, 'u'));
  expect([pictures(here, 'out/front3'), pictures(here, 'out/front4')]).toEqual([[], []]);
});

it('a mend names a photo that cannot be opened before it asks, and sends the others', async () => {
  const { asked, hands, here, said: told } = fresh({ photos: 3 }), jar = join(here, 'photos/jar.jpg');
  // Nothing is changed in any of them, so each is left.
  await askLine({ ...LINE, given: 'photos', line: 'for (const one of photos) one.light(0).save()', out: 'out/white' }, hands);
  chmodSync(jar, 0);
  expect(await askMend({ ...MEND, yes: true, mostUsd: 1 }, hands)).toEqual({ good: 2, check: 0, left: 1 });
  expect(asked.mends).toEqual(['more-1.jpg', 'mug.jpg']);
  expect(told.findIndex((line) => line.startsWith('Not sent: jar.jpg cannot be read.'))).toBeLessThan(told.findIndex((line) => /^2 photos go to Claude/u.test(line)));
  chmodSync(jar, 0o644);
});

it('a recipe and a look go on past a file that this Mac does not let them open, and name it', async () => {
  const { hands, here, said: told } = fresh({ photos: 3 }), jar = join(here, 'photos/jar.jpg');
  const LOOK = { is: 'look', front: 3, given: 'photos', outDir: 'out/look', json: false } as const;
  await askLook(LOOK, hands);
  chmodSync(jar, 0);
  mkdirSync(join(here, 'photos/cup.jpg'));
  expect(await askRunRecipe(RUN, hands)).toEqual({ good: 2, check: 0, left: 1 });
  expect(await askLook(LOOK, hands)).toEqual({ good: 2, check: 0, left: 1 });
  expect(told.filter((line) => line.startsWith('Left out, because it is a folder or a link and no photo: cup.jpg'))).toHaveLength(2);
  expect(told.filter((line) => line.includes('jar.jpg cannot be read. This Mac does not let'))).toHaveLength(2);
  chmodSync(jar, 0o644);
  expect(await askRunRecipe(RUN, hands)).toEqual({ good: 3, check: 0, left: 0 });
});

it('a recipe runs on a photo that is like one of those it was made on, whatever the others were', async () => {
  const { asked, hands, here } = fresh({ photos: 1 }), one = recipeOn(), [own] = one.on;
  // Made on three others besides, each on a ground of its own.
  keepIn(here, { ...one, name: 'many', on: [...([[240, 90, 80], [60, 160, 90], [20, 20, 24]] as const).map((color) => ({ ...own!, ground: own!.ground && { ...own!.ground, color }, facts: own!.facts && { ...own!.facts, ground: color } })), own!] });
  expect(await askRunRecipe({ ...RUN, name: 'many', out: 'out/many' }, hands)).toEqual({ good: 1, check: 0, left: 0 });
  // Each in the front that it was written for, and as a recipe.
  keepIn(here, recipeOn({ name: 'four', front: 4 }));
  await askRunRecipe({ ...RUN, name: 'four', out: 'out/four' }, hands);
  const usual = { width: 240, height: 180 };
  expect([asked.starts, runOf(here, 'out/many').asked.front, runOf(here, 'out/four').asked.front]).toEqual([[{ front: 3, isRecipe: true, usual }, { front: 4, isRecipe: true, usual }], 3, 4]);
  await expect(askRunRecipe({ ...RUN, name: 'four', front: 3, out: 'out/other' }, hands)).rejects.toThrow(/front 4 .*Run it without --front/u);
  // And none of them is like it: it is left with the reason, and nothing ran.
  keepIn(here, { ...one, name: 'others', on: [{ ...own!, ground: own!.ground && { ...own!.ground, kind: 'busy' }, facts: null, thing: null }] });
  const before = asked.programs;
  expect(await askRunRecipe({ ...RUN, name: 'others', out: 'out/others' }, hands)).toEqual({ good: 0, check: 0, left: 1 });
  expect([asked.programs - before, runOf(here, 'out/others').photos[0]!.why]).toMatchObject([0, expect.stringMatching(/not like the photos/u)]);
});

it('a wish in front 4: the price first, then the guide, the size and the box of that front, and what front 3 made is not taken for it', async () => {
  const asks: ModelAsk[] = [], questions: string[] = [], { asked, hands, here } = fresh({ by: 5 }), counted = { ...hands, askerFor: (...given: Parameters<typeof hands.askerFor>) => { const one = hands.askerFor(...given); return { ...one, ask: (...ask: Parameters<typeof one.ask>) => { asks.push(ask[0]); return one.ask(...ask); } }; } };
  const answering = (answer: string) => ({ ...counted, terminal: { ask: (question: string) => { questions.push(question); return Promise.resolve(answer); } } }), four = { ...WISH, front: 4 } as const;
  await expect(askWish(four, answering('n'))).rejects.toThrow(/Nothing was sent/u);
  expect([questions.length, /About 5 cents/u.test(questions[0]!), asked.boxes, asked.askers, asks.length]).toEqual([1, true, 0, 0, 0]);
  for (const front of [3, 4] as const) expect(await askWish({ ...WISH, front }, answering('y'))).toEqual({ good: 1, check: 0, left: 0 });
  const written = asks.filter((one) => one.for === 'steer');
  expect(written.map(({ page, pictures }) => [page, pictures[0]!.width])).toEqual(([3, 4] as const).map((front) => [chainPage(kitPage(), front), seenEdge(front)]));
  expect([asked.starts.slice(0, 1), asked.starts.slice(-1), runOf(here, WISH.out).asked.front]).toEqual([[{ front: 3 }], [{ front: 4, desk: false }], 4]);
});

it('leaves size and place open for one photo that was named by itself alone: not where it joins a folder that is done, and not where a recipe is to come of it', async () => {
  const wish = 'Put it on a plain white background.', told = async (more: Partial<Record<keyof typeof WISH, unknown>>, photos = 1): Promise<unknown[]> => { const { asked, hands } = fresh({ photos, joined: { keepAs: () => Promise.resolve(() => Promise.resolve()) } }); await askWish({ ...WISH, wish, yes: true, mostUsd: 1, ...more } as never, hands); return asked.starts.map(({ leftOpen }) => leftOpen ?? null); };
  expect(await told({})).toContainEqual([]);
  expect(await told({ wish: 'Put the mug on white' })).toContainEqual(['the', 'mug']);
  expect(new Set(await told({ wish: 'a touch brighter' }))).toEqual(new Set([null]));
  expect(new Set(await told({ keepAs: 'white' } as never))).toEqual(new Set([null]));
  // A folder stays a set when there is one photo in it, or one that is new.
  for (const photos of [1, 2]) expect(new Set(await told({ given: 'photos', out: 'out/set' }, photos))).toEqual(new Set([null]));
});

it('a hard wish on the plan is written by the strongest model, which the question says before; an easy one and any by key as ever; and without it the usual one writes, which is told', async () => {
  const hard = 'Take the sticker off the mug', other = 'A bit brighter';
  for (const [way, wish, isGone, who] of [['plan', hard, false, ['lead']], ['plan', hard, true, ['lead', 'large']], ['plan', other, false, ['large']], ['key', hard, false, ['large']]] as const) {
    const wrote: string[] = [], questions: string[] = [], { hands, said: told } = fresh(), asker = hands.askerFor(way, 1, '');
    await askWish({ ...WISH, wish, way }, { ...hands, terminal: { ask: (question: string) => { questions.push(question); return Promise.resolve('y'); } }, askerFor: () => ({ ...asker, ask: (one: ModelAsk, signal: AbortSignal) => {
      if (one.for === 'steer') wrote.push(one.model);
      return one.model === 'lead' && isGone ? Promise.reject(Object.assign(new NoAnswer('no'), { why: 'plan-used-up' })) : asker.ask(one, signal);
    } }) });
    expect([way, wish, wrote.slice(0, who.length), new Set(wrote.slice(who.length - 1)).size, questions[0]!.includes('Claude Opus'), told.some((one) => /no Claude Opus left.*Claude Sonnet went on/u.test(one))]).toEqual([way, wish, who, 1, who[0] === 'lead', isGone]);
  }
});

it('an account that is billed by use is no plan: the usual model writes a hard wish, and the question says that it costs money', async () => {
  for (const [paidBy, told] of [['billed', /billed by use, not with a Claude plan\. So this costs money/u], [null, /cannot tell whether.*costs money/u]] as const) {
    const wrote: string[] = [], questions: string[] = [], { hands } = fresh(), asker = hands.askerFor('plan', 1, '');
    await askWish({ ...WISH, wish: 'Take the sticker off the mug', way: 'plan' }, { ...hands, paidBy: () => Promise.resolve(paidBy), terminal: { ask: (question: string) => { questions.push(question); return Promise.resolve('y'); } }, askerFor: () => ({ ...asker, ask: (one: ModelAsk, signal: AbortSignal) => { if (one.for === 'steer') wrote.push(one.model); return asker.ask(one, signal); } }) });
    expect([...new Set(wrote)]).toEqual(['large']);
    expect(questions[0]).toMatch(told);
    expect(questions[0]).not.toMatch(/Claude Opus|no money/u);
  }
});

it('takes no amount that it cannot keep: with an account that is billed by use, or one it cannot tell, nothing is sent after --most, whoever sits there', async () => {
  const atTerminal = { ask: () => Promise.resolve('y') };
  for (const paidBy of ['billed', null] as const) for (const terminal of [null, atTerminal]) {
    const { asked, hands } = fresh(), run = (more: object) => askWish({ ...WISH, way: 'plan', yes: true, ...more }, { ...hands, paidBy: () => Promise.resolve(paidBy), terminal });
    await expect(run({ mostUsd: 0.1 })).rejects.toThrow(/costs money.*amount after --most could not be kept, and nothing was sent\. Run it with your API key/u);
    if (!terminal) await expect(run({ mostUsd: null })).rejects.toThrow(/Nobody sits at a terminal.*nothing was sent/u);
    expect([asked.askers, asked.boxes, asked.questions]).toEqual([0, 0, 0]);
    if (terminal) expect(await run({ mostUsd: null })).toMatchObject({ good: 1 });
  }
  const { hands, said } = fresh();
  expect(await askWish({ ...WISH, way: 'plan', yes: true, mostUsd: 0.1 }, { ...hands, terminal: null })).toMatchObject({ good: 1 });
  expect(said.join(' ')).toMatch(/Uses your Claude plan\. If usage credits are switched on for your account, it may cost money past your plan’s limit/u);
  expect(said.join(' ')).not.toMatch(/It costs no money/u);
});

it('a shape in a kept recipe of front 4 is counted on the usual photo of the folder, also for one that is made later', async () => {
  const { asked, hands, here } = fresh();
  keepIn(here, recipeOn({ name: 'tall', front: 4, program: "(photo, knobs) => photo.fit('4:5')" }));
  await askRunRecipe({ ...RUN, name: 'tall', out: 'out/tall' }, hands);
  expect(asked.starts).toEqual(Array.from({ length: 2 }, () => ({ front: 4, isRecipe: true, usual: { width: 240, height: 180 } })));
  for (const { files: [file] } of runOf(here, 'out/tall').photos) expect(parseImageDisplayDimensionsFromPrefix(new Uint8Array(readFileSync(join(here, 'out/tall', file!))))).toMatchObject({ width: 240, height: 300 });
});

it('a wish in front 4 over several photos may ask what code measured of them together', async () => {
  const { hands, here, said } = fresh(), asker = hands.askerFor('key', 1, ''), asking = { ...hands, askerFor: () => ({ ...asker, ask: async (...given: Parameters<typeof asker.ask>) => { const one = await asker.ask(...given); return given[0].for === 'steer' ? { ...one, text: '```js\nconst facts = await photos.facts;\nsay(`${facts.length} photos on ${facts[0].ground.slice(0, 1)}`);\n```' } : one; } }) };
  await askWish({ ...WISH, front: 4, given: 'photos', yes: true, mostUsd: 1 }, asking);
  expect([said.some((one) => one.includes('2 photos on #')), runOf(here, WISH.out).photos.length]).toEqual([true, 2]);
});

it.runIf(canTestDesk())('a wish by a Python program says what goes where before the one yes, and to no relay but one on this computer', async () => {
  const { asked, hands, here } = fresh(), wish = { is: 'python', given: 'photos', out: 'out', wish: 'a price in a corner', relay: null, redo: null, json: false, way: null, mostUsd: null, yes: false } as const, questions: string[] = [];
  writeFileSync(join(here, 'photos/prices.csv'), 'mug,12');
  writeFileSync(join(here, 'photos/old.xls'), new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]));
  const atTerminal = { ...hands, terminal: { ask: (question: string) => { questions.push(question); return Promise.resolve('n'); } } };
  expect(await said(askPython(wish, hands))).toMatch(/--yes together with --most/u);
  expect(await said(askPython(wish, atTerminal))).toMatch(/Nothing was sent/u);
  expect(questions[0]).toMatch(/goes to Claude: your words, the names of the files, what stands in prices\.csv, small pictures.*reads in the files and reports back.*held to/u);
  expect(await said(askPython({ ...wish, way: 'plan' }, atTerminal))).toMatch(/Nothing was sent/u);
  expect(questions.map((one) => one.includes('the e-mail address and number of your account'))).toEqual([false, true]);
  for (const relay of ['https://example.com', 'http://192.168.0.2:80', 'nonsense']) expect(await said(askPython({ ...wish, relay, yes: true, mostUsd: 1 }, hands))).toMatch(/on this computer/u);
  writeFileSync(join(here, 'out/mine.txt'), 'x');
  expect(await said(askPython({ ...wish, yes: true, mostUsd: 1 }, hands))).toMatch(/Name a new folder/u);
  // A logo beside eight photos is no ninth one.
  mkdirSync(join(here, 'eight'));
  for (let n = 1; n <= 8; n += 1) copyFileSync(join(here, 'photos/mug.jpg'), join(here, `eight/${n}.jpg`));
  writeFileSync(join(here, 'eight/logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 1"><rect width="1" height="1"/></svg>');
  expect(await said(askPython({ ...wish, given: 'eight', out: 'out-of-eight' }, atTerminal))).toMatch(/Nothing was sent/u);
  expect(questions.at(-1)).toMatch(/^8 photos and 1 SVG drawing\./u);
  // Of a layered file the names and the words go along, and the question says so.
  mkdirSync(join(here, 'layered'));
  writeFileSync(join(here, 'layered/card.psd'), writePsdUint8Array({ width: 8, height: 8, children: [{ name: 'Ground', left: 0, top: 0, imageData: { width: 8, height: 8, data: new Uint8ClampedArray(256).fill(255) } }] }));
  expect(await said(askPython({ ...wish, given: 'layered', out: 'out-of-layered' }, atTerminal))).toMatch(/Nothing was sent/u);
  expect(questions.at(-1)).toMatch(/^1 layered file\. .*the names of the layers in card\.psd and the words in them, small pictures and close-ups of the layered file and/u);
  expect(asked.askers).toBe(0);
});

it.runIf(canTestDesk())('a wish by a Python program keeps to the rules about money: only a plan is called one and gets the strongest model, and no amount is taken that cannot be kept', async () => {
  const wish = { is: 'python', given: 'photos', out: 'out', wish: 'a price in a corner', relay: null, redo: null, json: false, way: 'plan', mostUsd: null, yes: true } as const;
  for (const [paidBy, models, told] of [['plan', ['lead', 'large'], /Uses your Claude plan, and more of it than usual: Claude Opus writes the program\. If usage credits are switched on/u], ['billed', ['large'], /billed by use.*costs money/u], [null, ['large'], /cannot tell whether.*costs money/u]] as const) {
    const { hands, said: lines } = fresh(), wrote: string[] = [], given: unknown[] = [], asker = hands.askerFor('plan', 1, ''), own = { ...hands, paidBy: () => Promise.resolve(paidBy), terminal: { ask: () => Promise.resolve('y') }, askerFor: (...more: Parameters<typeof hands.askerFor>) => { given.push(more[3]); return { ...asker, ask: (one: ModelAsk) => { wrote.push(one.model); return Promise.reject(Object.assign(new NoAnswer('no'), { why: 'plan-used-up' })); } }; } };
    if (paidBy !== 'plan') {
      expect(await said(askPython({ ...wish, mostUsd: 0.1 }, own))).toMatch(/amount after --most could not be kept, and nothing was sent/u);
      expect(await said(askPython(wish, { ...own, terminal: null }))).toMatch(/Nobody sits at a terminal.*nothing was sent/u);
      expect([given, wrote]).toEqual([[], []]);
    }
    // The person hears why nothing came, whichever model was asked.
    expect(await said(askPython(wish, own))).toMatch(/plan is used up for now/u);
    expect([given, wrote]).toEqual([[paidBy], models]);
    expect(lines.join(' ')).toMatch(told);
    expect(lines.join(' ')).not.toMatch(/It costs no money/u);
  }
});

it('a wish builds nobody and sends nothing before the one yes, never asks twice, and is held to what was typed', async () => {
  const mostOf: number[] = [], one = fresh(), { asked, hands, here } = one, counted = { ...hands, askerFor: (...given: Parameters<typeof hands.askerFor>) => { mostOf.push(given[1]); return hands.askerFor(...given); } };
  // Nobody at a terminal: only --yes together with --most lets it go.
  for (const paying of [{}, { yes: true }, { mostUsd: 0.2 }]) expect(await said(askWish({ ...WISH, ...paying }, counted))).toMatch(/--yes together with --most/u);
  // At a terminal: the price is in the question, and anything but a yes ends it.
  const questions: string[] = [], atTerminal = (answer: string) => ({ ...counted, terminal: { ask: (question: string) => { questions.push(question); return Promise.resolve(answer); } } });
  for (const answer of ['n', '', 'yes please']) expect(await said(askWish(WISH, atTerminal(answer)))).toMatch(/Nothing was sent/u);
  expect(questions[0]).toMatch(/places in them at full size, go to Claude.*held to .* cents.*Go on\?/u);
  // On a plan the command adds something of its own, and the question says what.
  await said(askWish({ ...WISH, way: 'plan' }, atTerminal('n')));
  expect([questions[0]!.includes('e-mail address'), questions.at(-1)!.includes('the e-mail address and number of your account')]).toEqual([false, true]);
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

it('what cannot be done says so with the next step, before anything is sent, run or written', async () => {
  const { asked, hands, here } = fresh({ photos: 9, joined: { mendOne: null }, terminal: { ask: () => Promise.resolve('y') } });
  expect(await said(askLine({ ...LINE, given: 'photos' }, hands))).toMatch(/8 at most.*\(photo, knobs\)/u);
  expect(await said(askWish({ ...WISH, keepAs: 'white' }, hands))).toMatch(/not joined/u);
  expect(await askRunRecipe({ ...RUN, dryRun: true }, hands)).toEqual({ good: 0, check: 0, left: 0 });
  expect([asked.askers, asked.boxes, existsSync(join(here, 'out'))]).toEqual([0, 0, false]);
  // A set costs what the app says of it.
  expect(priceOf(9)).toEqual({ aboutUsd: setPrice(9).about / 100, mostUsd: setPrice(9).most / 100 });
  expect(mostCentsFor(9, 'once')).toBe(setPrice(9).most);
  // A recipe that would pay, a knob it has not, and a value of another kind.
  const { hands: joined } = fresh();
  keepIn(joined.here, recipeOn({ name: 'drawn', needs: ['imagine'] }));
  writeFileSync(join(joined.here, 'shop/creative-gates/recipes/later.recipe.json'), lineRecipeText(recipeOn({ name: 'later' })).replace('"version": 1', '"version": 2'));
  expect(await said(askRunRecipe({ ...RUN, name: 'drawn' }, joined))).toMatch(/paid/u);
  expect(await said(askRunRecipe({ ...RUN, name: 'later' }, joined))).toMatch(/newer version/u);
  expect(await said(askRunRecipe({ ...RUN, name: 'gone' }, joined))).toMatch(/no recipe of that name.*white-4x5/u);
  for (const set of [['size', '4:5'], ['by', 'much'], ['color', 'white']] as const) expect(await said(askRunRecipe({ ...RUN, sets: [set] }, joined))).not.toBe('');
  expect(existsSync(join(joined.here, 'out'))).toBe(false);
});

it('a mend says the most it may cost, is held to what was typed, keeps what was there, and sends no photo twice by itself', async () => {
  const mostOf: number[] = [], { asked, hands, here } = fresh({ photos: 3 }), mendOne = hands.joined.mendOne!;
  // Two of three come out of the recipe with a doubt.
  const doubting = { ...boxWith(hands, (box) => async (program, job, ...more) => { const made = await box.run(program, job, ...more); return job.given.names[0] === 'mug.jpg' ? made : { ...made, printed: 'Careful: a rest of the old ground is at its rim.' }; }), askerFor: (...given: Parameters<typeof hands.askerFor>) => { mostOf.push(given[1]); return hands.askerFor(...given); } };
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

it.each([
  ['at the person’s Stop', 'It was stopped', /^Stopped\. What Claude has answered is kept: the same command goes on, and asks only what has no answer yet\.$/u],
  ['when the 20 minutes are over', 'The time was over', /^It took longer than 20 minutes/u],
])('a wish hands over the picture that somebody still looks at %s, and the same command goes on with it', async (_, why, word) => {
  const late = new AbortController(), clock = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(late.signal), asked: string[] = [], one = fresh(), { hands, here, said: told } = one, usual = hands.askerFor('key', 1, '', null);
  const press = (): void => { if (why === 'It was stopped') one.halt.abort(new Error('Stopped.')); else late.abort(new DOMException('', 'TimeoutError')); };
  const asking = (isStopped: boolean): typeof hands => ({ ...hands, signal: isStopped ? hands.signal : new AbortController().signal, askerFor: () => ({ ...usual, ask: async (question, signal) => {
    asked.push(question.for);
    if (isStopped && question.for !== 'steer') { press(); signal.throwIfAborted(); }
    const answer = await usual.ask(question, signal);
    // Its first line breaks. That is mended, too, and is no fault that was found in the picture.
    return asked.length === 1 ? { ...answer, text: '```js\nphoto.lighter(0.3)\n```' } : answer;
  } }) });
  try {
    expect(await said(askWish({ ...WISH, yes: true, mostUsd: 1 }, asking(true)))).toMatch(word);
  } finally { clock.mockRestore(); }
  const first = pictures(here, 'out/wish'), doubt = `${why} before anybody had finished checking it.`;
  expect([first.length, runOf(here, 'out/wish').photos]).toMatchObject([1, [{ state: 'check', files: first, why: doubt }]]);
  expect(told).toEqual(expect.arrayContaining([`Look at ${first[0]!}: ${doubt}`, 'It cost 2 cents on your API key.']));
  // Both lines have their answers and are not asked for again; the picture is the same one, and now it is checked.
  expect(await askWish({ ...WISH, yes: true, mostUsd: 1 }, asking(false))).toEqual({ good: 1, check: 0, left: 0 });
  expect([asked.filter((what) => what === 'steer').length, pictures(here, 'out/wish')]).toEqual([2, first]);
});

// A question that was broken off is asked again, and one that has its answer is not.
it.each([['while its mend is written', 'line', 3], ['as its mend is shown', 'glance', 2], ['in the look at its mend', 'look', 2]])('a wish that is stopped %s keeps the picture from before, says that something was found in it, and is not done', async (_, at, lines) => {
  const asked: string[] = [], one = fresh(), { hands, here } = one, usual = hands.askerFor('key', 1, '', null), notYet = { see: 'it is as dark as before', ok: false }, fine = { see: 'x', ok: true };
  let glances = 0;
  const openBox = async (): Promise<AskBox> => { const box = await hands.openBox(); return { ...box, glance: async (...given) => { glances += 1; if (glances === 2 && at === 'glance') { one.halt.abort(new Error('Stopped.')); throw one.halt.signal.reason; } return box.glance(...given); } }; };
  const asking = { ...hands, openBox, askerFor: () => ({ ...usual, ask: async (question: ModelAsk, signal: AbortSignal) => {
    const isLine = question.for === 'steer';
    asked.push(isLine ? 'line' : question.page === WALK_PAGE ? 'look' : 'close');
    const so = asked.filter((what) => what === (isLine ? 'line' : 'look')).length;
    if (so === 2 && asked.at(-1) === at) { one.halt.abort(new Error('Stopped.')); signal.throwIfAborted(); }
    const answer = await usual.ask(question, signal);
    return isLine ? { ...answer, text: `\`\`\`js\nphoto.light(${so === 1 ? '0.1' : '0.35'})\n\`\`\`` } : question.page === WALK_PAGE ? { ...answer, text: JSON.stringify({ asked: [so === 1 ? notYet : fine], stands: [], whole: [fine], first: fine }) } : answer;
  } }) };
  expect(await said(askWish({ ...WISH, yes: true, mostUsd: 1 }, asking))).toMatch(/^Stopped/u);
  const [row] = runOf(here, 'out/wish').photos, before = asked.length;
  expect([row!.state, row!.files, row!.why.endsWith('It was stopped before what was found in it was mended.')]).toEqual(['check', pictures(here, 'out/wish'), true]);
  // It has its row, and yet the same command goes on with it.
  await askWish({ ...WISH, yes: true, mostUsd: 1 }, { ...asking, signal: new AbortController().signal });
  expect([asked.length > before, asked.filter((what) => what === 'line').length, runOf(here, 'out/wish').sum]).toMatchObject([true, lines, { good: 1, check: 0 }]);
});

it('a mend that is stopped in the middle says what it cost and what stays, and a look leaves no half of itself behind', async () => {
  const one = fresh({ photos: 3 }), { hands, here, said: told } = one, press = (): never => { one.halt.abort(new Error('Stopped.')); throw one.halt.signal.reason; }, going = { ...hands, signal: new AbortController().signal };
  await askRunRecipe(RUN, boxWith(going, (box) => async (...given) => ({ ...await box.run(...given), printed: 'Careful: a rest of the old ground is at its rim.' })));
  const before = stateOf(join(here, 'out/white')).filter((line) => /^[^.].*\.jpg /u.test(line));
  expect(await said(askMend({ ...MEND, yes: true, mostUsd: 1 }, { ...hands, joined: { ...hands.joined, mendOne: () => Promise.resolve().then(press) } }))).toMatch(/^Stopped\. What is mended stays/u);
  expect([told.at(-1), stateOf(join(here, 'out/white'))]).toEqual(['It cost 2 cents on your API key.', expect.arrayContaining(before)]);
  let cuts = 0;
  const look = { is: 'look', front: 3, given: 'photos', outDir: 'views', json: false } as const, tools = hands.macTools(''), halt = new AbortController();
  await expect(askLook(look, { ...hands, signal: halt.signal, macTools: () => ({ ...tools, cutout: (photo, signal) => { if ((cuts += 1) === 2) halt.abort(new Error('Stopped.')); signal.throwIfAborted(); return tools.cutout(photo, signal); } }) })).rejects.toThrow('Stopped.');
  const half = readdirSync(join(here, 'views')).filter((name) => !name.startsWith('.'));
  await askLook(look, going);
  expect([half.length, readdirSync(join(here, 'views')).filter((name) => !name.startsWith('.')).length]).toEqual([2, 6]);
});

it('a dry run names the photos that would be left, and writes, cuts and counts nothing', async () => {
  const { asked, hands, here, rows, said: told } = fresh({ photos: 3 }), one = recipeOn(), [own] = one.on, before = stateOf(here);
  keepIn(here, { ...one, name: 'others', on: [{ ...own!, ground: own!.ground && { ...own!.ground, kind: 'busy' }, facts: null, thing: null }] });
  const kept = stateOf(join(here, 'shop'));
  await askRunRecipe({ ...RUN, name: 'others', dryRun: true }, hands);
  expect([told.filter((line) => /^Would be left: .*not like the photos/u.test(line)).length, told.at(-1), rows.at(-1)]).toMatchObject([3, expect.stringMatching(/^0 of 3 photos would go through others/u), { unlike: ['jar.jpg', 'more-1.jpg', 'mug.jpg'], isDryRun: true }]);
  told.length = 0;
  await askRunRecipe({ ...RUN, dryRun: true }, hands);
  expect(told.at(-1)).toMatch(/^3 photos would go through white-4x5/u);
  expect([asked.boxes, asked.programs, stateOf(join(here, 'shop')), stateOf(here).length]).toEqual([0, 0, kept, before.length + 1]);
});

it('looks over a folder of any size: a row of numbers for each photo, the first few as a writer sees them, and nothing twice', async () => {
  const { hands, here } = fresh({ photos: 10 }), look = { is: 'look', front: 4, given: 'photos', outDir: 'views', json: false } as const;
  expect(await askLook(look, hands)).toMatchObject({ good: 10 });
  const [head, ...rows] = readFileSync(join(here, 'views/photos.csv'), 'utf8').trim().split('\n');
  expect([head, rows.length, rows.every((row) => /^[\w.-]+\.jpg,240,180,0\.\d+,0\.\d+,#[0-9a-f]{6},plain,\d+$/u.test(row))]).toEqual(['name,width,height,fills,foot,ground,kind,light', 10, true]);
  expect(readdirSync(join(here, 'views')).filter((name) => name.endsWith('.seen.jpg'))).toHaveLength(8);
  const views = stateOf(join(here, 'views'));
  await askLook(look, hands);
  expect(stateOf(join(here, 'views'))).toEqual(views);
});
