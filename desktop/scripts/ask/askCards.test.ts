import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { readPsd } from 'ag-psd';
import { afterEach, expect, it } from 'vitest';

import { ProgramBoxError } from '@/lib/automation/programBox/programBox';

import { LIST, layCard } from './askCards.harness';
import { askCards } from './askCards';
import { askMend, tellFailed } from './askFailed';
import type { PhotoRow } from './askHands';
import { standIn, stateOf, type StandIn } from './askHands.harness';
import { openRecord, type RunFile } from './askRecord';
import { askRunRecipe } from './askRunRecipe';
import { Sentence, type Asked } from './askWords';

const made: StandIn[] = [];
afterEach(() => { for (const { here } of made.splice(0)) rmSync(here, { recursive: true, force: true }); });
const CARDS = { is: 'cards', card: 'card.psd', list: 'rows.csv', photos: 'out/white', out: 'out/cards', sizes: [], json: false } as const satisfies Asked;
const runOf = (here: string, out: string): RunFile => JSON.parse(readFileSync(join(here, out, 'run.json'), 'utf8')) as RunFile;
const said = async (work: Promise<unknown>): Promise<string> => { try { await work; return ''; } catch (error) { if (!(error instanceof Sentence)) throw error; return error.message; } };
/** A stand-in with a finished run over its photos, the layered file and the list. */
async function shop(list = LIST, photos = 2, paper?: string): Promise<StandIn> {
  const one = standIn({ photos });
  made.push(one);
  layCard(one.here, list, paper);
  await askRunRecipe({ is: 'run', name: 'white-4x5', front: null, given: 'photos', out: 'out/white', project: 'shop/creative-gates', sets: [], dryRun: false, json: false }, one.hands);
  Object.assign(one.asked, { programs: 0, boxes: 0 }); one.said.length = 0; one.rows.length = 0;
  return one;
}
/** Another word on one photo of the finished run. */
async function change(here: string, name: string, over: Partial<PhotoRow>): Promise<void> {
  const { asked, looked, photos } = runOf(here, 'out/white'), record = await openRecord(join(here, 'out/white'), join(here, 'photos'), photos.map((one) => one.name), asked, looked);
  await record.add({ ...photos.find((one) => one.name === name)!, ...over });
  await record.close();
}
const wordsIn = (here: string, file: string): string[] => (readPsd(readFileSync(join(here, 'out/cards', file)), { skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true }).children ?? []).flatMap(({ text }) => (text ? [text.text] : []));

it('makes a card for each row in every size, layered with words that stay words and as a picture, and nothing twice', async () => {
  const { asked, hands, here, said: told } = await shop(), before = stateOf(join(here, 'out/white'));
  expect(await askCards({ ...CARDS, sizes: ['1:1'] }, hands)).toEqual({ good: 2, check: 0, left: 0 });
  const { asked: what, photos, sum } = runOf(here, 'out/cards');
  expect([what.word, what.what, what.knobs.sizes, sum.missing]).toEqual(['cards', 'card.psd', ['1:1'], 0]);
  expect(photos.map(({ by, files, is, name, of }) => [is, by, name, of, files])).toEqual(['M1', 'J2'].map((name, n) => ['card', 'cards', name, ['mug.jpg', 'jar.jpg'][n], [`${name}-480x600.psd`, `${name}-480x600.jpg`, `${name}-480x480.psd`, `${name}-480x480.jpg`]]));
  expect([wordsIn(here, 'M1-480x600.psd'), wordsIn(here, 'J2-480x480.psd')]).toEqual([['Mug', '$24'], ['Tall jar', '$18']]);
  expect(told.join('\n')).toContain('No layer takes “sku”, “note” of the list');
  // The run that it took its photos from is as it was.
  expect(stateOf(join(here, 'out/white'))).toEqual(before);
  const programs = asked.programs, lies = stateOf(join(here, 'out/cards')).filter((line) => !/^(?:run\.json|\.ask)/u.test(line));
  await askCards({ ...CARDS, sizes: ['1:1'] }, hands);
  expect([asked.programs, asked.boxes]).toEqual([programs, 1]);
  // One price is another: that card alone is made anew, beside the old one.
  writeFileSync(join(here, 'rows.csv'), LIST.replace('$24', '$26'));
  await askCards({ ...CARDS, sizes: ['1:1'] }, hands);
  expect(runOf(here, 'out/cards').photos.map(({ files }) => files[0])).toEqual(['M1-480x600 (2).psd', 'J2-480x600.psd']);
  expect(stateOf(join(here, 'out/cards'))).toEqual(expect.arrayContaining(lies));
});

it('takes good and accepted photos alone; a row whose photo is to look at, refused, left or missing is named with why, and a yes brings its card', async () => {
  const { hands, here, said: told } = await shop(`${LIST}P3,Plate,$9,more-1.jpg,\nC4,Cup,$2,cup.jpg,\nN5,Nothing,$1,,\nB6,Bowl,$7,more-2,\n`, 4);
  await change(here, 'jar.jpg', { state: 'check', why: 'Its rim is ragged.' });
  await change(here, 'more-1.jpg', { state: 'left', why: 'the handle is cut', was: { state: 'good', why: '' } });
  expect(await askCards(CARDS, hands)).toEqual({ good: 2, check: 0, left: 4 });
  expect(runOf(here, 'out/cards').photos.map(({ name, state, why }) => `${name} ${state} ${why}`.trim())).toEqual([
    'M1 good', 'J2 left jar.jpg is to look at, and nobody has accepted it: Its rim is ragged.', 'P3 left A person said no to more-1.jpg: the handle is cut', 'C4 left cup.jpg is not in this run.', 'N5 left The list names no photo for it.', 'B6 good',
  ]);
  expect(told.at(-1)).toMatch(/^1 photo of that run waits for a person to look: npm run ask -- review --out out\/white /u);
  await change(here, 'jar.jpg', { state: 'accepted', why: '' });
  await change(here, 'mug.jpg', { state: 'left', why: 'too dark', was: { state: 'good', why: '' } });
  expect(await askCards(CARDS, hands)).toEqual({ good: 2, check: 0, left: 4 });
  const [mug, jar] = runOf(here, 'out/cards').photos;
  expect([jar?.state, jar?.files]).toEqual(['good', ['J2.psd', 'J2.jpg']]);
  expect(mug?.why).toBe('A person said no to mug.jpg: too dark What was made for it before still lies there and is not to be used: M1.psd, M1.jpg.');
  // `failed` names them as cards, and nothing of them goes to a model.
  told.length = 0;
  expect(tellFailed({ is: 'failed', out: 'out/cards', json: false }, hands)).toEqual({ good: 2, check: 0, left: 4 });
  expect(told.join('\n')).toMatch(/C4: not made\. cup\.jpg is not in this run\.[\s\S]*4 cards of 6 failed\./u);
  expect(await said(askMend({ is: 'mend', out: 'out/cards', only: null, json: false, way: 'key', mostUsd: null, yes: true }, hands))).toMatch(/nothing to send/u);
});

it('cuts no price of the list at its comma, and names a row that nobody can read', async () => {
  const { hands, here } = await shop('sku,title,price,photo\nM1,Mug,1,299,mug.jpg\nJ2,Tall, slim jar,$18,jar.jpg\nK3,Cup,$20,mug.jpg\n');
  expect(await askCards(CARDS, hands)).toEqual({ good: 2, check: 0, left: 1 });
  expect(wordsIn(here, 'M1.psd')).toEqual(['Mug', '1,299']);
  expect(runOf(here, 'out/cards').photos.find(({ name }) => name === 'J2')?.why).toContain('its line has 5 cells');
});

it('names a title that is long for its place, and makes no card in a size where it would be too small to read', async () => {
  const { hands, here } = await shop('sku,title,photo\nA,Mug,mug.jpg\nB,A tall jar with a lid and two handles for soup and rice,jar.jpg\nC,A tall jar with a lid and two handles for soup and noodles and rice and porridge and all else that you like to eat warm,jar.jpg\n');
  await askCards(CARDS, hands);
  const [short, long, endless] = runOf(here, 'out/cards').photos;
  expect([short?.state, long?.state, endless?.state, endless?.files]).toEqual(['good', 'check', 'left', []]);
  expect(long?.why).toMatch(/^In 480x600 the words of “Title” are long for their place: their letters are (?:6|7)\d % of their usual size/u);
  expect(endless?.why).toMatch(/“Title”.* is too long for its place/u);
});

it('says in one sentence what is wrong with the file, the list, the sizes or the folder, and makes nothing', async () => {
  const { hands, here } = await shop(), write = (name: string, text: string): string => { writeFileSync(join(here, name), text); return name; };
  for (const [over, why] of [
    [{ card: 'none.psd' }, /nothing at .*none\.psd/u], [{ card: 'rows.csv' }, /no layered file/u], [{ card: write('false.psd', 'words') }, /no Photoshop file/u], [{ list: 'none.csv' }, /nothing at .*none\.csv/u], [{ list: write('bare.csv', 'sku,photo\n') }, /no rows/u],
    [{ list: write('twice.csv', 'photo,photo\na,b\n') }, /Two columns/u], [{ list: write('words.csv', 'title,price\nMug,$2\n') }, /No column of the list names a photo/u], [{ list: write('paper.csv', 'photo,paper\nmug.jpg,smooth\n') }, /“Paper” is a picture in this file, and the column “paper” cannot go into it/u], [{ sizes: ['huge'] }, /a size is a shape like '4:5'/u], [{ photos: 'photos' }, /no record of a run/u], [{ out: 'out/white' }, /cannot go into the folder/u],
  ] as const) { expect([over, await said(askCards({ ...CARDS, out: `out/${Object.values(over).join().replace(/\W/gu, '')}`, ...over }, hands))]).toEqual([over, expect.stringMatching(why)]); }
  await askCards(CARDS, hands);
  expect(await said(askCards({ ...CARDS, photos: 'out/cards', out: 'out/more' }, hands))).toMatch(/holds cards/u);
  mkdirSync(join(here, 'mine')); writeFileSync(join(here, 'mine/M1.jpg'), 'mine');
  expect(await said(askCards({ ...CARDS, out: 'mine' }, hands))).toMatch(/did not make/u);
  expect(readdirSync(join(here, 'mine'))).toEqual(['M1.jpg']);
});

it('makes the other cards where a photo cannot be opened, and names it', async () => {
  const { hands, here } = await shop(), jar = join(here, 'out/white', runOf(here, 'out/white').photos.find(({ name }) => name === 'jar.jpg')!.files[0]!);
  chmodSync(jar, 0);
  expect(await askCards(CARDS, hands)).toEqual({ good: 1, check: 0, left: 1 });
  expect(runOf(here, 'out/cards').photos.find(({ state }) => state === 'left')).toMatchObject({ name: 'J2', why: expect.stringContaining('jar.jpg cannot be read.') as string });
  chmodSync(jar, 0o644);
  expect(await askCards(CARDS, hands)).toEqual({ good: 2, check: 0, left: 0 });
});

it('goes on where it was stopped, and tries a card again that this Mac did not get done', async () => {
  const { asked, halt, hands, here } = await shop(), box = await hands.openBox();
  let count = 0;
  const some = (then: () => void) => ({ ...hands, openBox: () => Promise.resolve({ ...box, run: (...given: Parameters<typeof box.run>) => { count += 1; if (count === 3) then(); return box.run(...given); } }) });
  expect(await askCards(CARDS, some(() => { throw new ProgramBoxError('crashed'); }))).toEqual({ good: 1, check: 0, left: 1 });
  asked.programs = 0;
  expect(await askCards(CARDS, hands)).toEqual({ good: 2, check: 0, left: 0 });
  expect(asked.programs).toBe(1);
  count = 0;
  expect(await said(askCards({ ...CARDS, out: 'out/again' }, some(() => { halt.abort(); })))).toMatch(/^Stopped\. 1 of 2 cards are done/u);
  expect(runOf(here, 'out/again').sum).toMatchObject({ good: 1, missing: 1 });
});

it('names a photo that shows as a box on its card, where the one in the file goes over into the ground', async () => {
  const { hands, here } = await shop(LIST, 2, '#3366aa');
  expect(await askCards({ ...CARDS, sizes: ['1:1'] }, hands)).toEqual({ good: 0, check: 2, left: 0 });
  const [{ files, why }] = runOf(here, 'out/cards').photos as [PhotoRow];
  expect(files).toHaveLength(4);
  expect(why).toMatch(/^In 480x600 the photo shows as a box: its ground is #[0-9a-f]{6}, and the card’s is #3366aa\. Run the photos on #3366aa, or without a ground\. In 480x480 /u);
});
