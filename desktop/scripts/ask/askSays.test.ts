import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { clearAway } from '@/lib/automation/askRoad/clearAway';
import { lineRecipeText } from '@/lib/automation/lineRecipe/lineRecipe';
import { CAREFUL } from '@/lib/automation/programBox/seenWords';

import { tellFailed } from './askFailed';
import { recipeOn, standIn, type StandIn } from './askHands.harness';
import { askLine } from './askLine';
import type { RunFile } from './askRecord';
import { NOTHING } from './askRows';
import { askRunRecipe } from './askRunRecipe';
import type { Asked } from './askWords';

const made: StandIn[] = [], none = { good: 0, check: 0, left: 0 };
afterEach(() => { for (const { here } of made.splice(0)) rmSync(here, { recursive: true, force: true }); });
const fresh = (photos = 1): StandIn => { const one = standIn({ photos }); made.push(one); return one; };
const lineOf = (line: string, given = 'photos'): Extract<Asked, { is: 'line' }> => ({ is: 'line', front: 4, line, given, out: 'out/words', sets: [], json: false });
const whyIn = (here: string): string[] => (JSON.parse(readFileSync(join(here, 'out/words/run.json'), 'utf8')) as RunFile).photos.map(({ why }) => why);

it.each([[1, 'one box'], [9, 'more photos than one box holds']])('a question over %i photos, in %s, gets its answer in words: no photo failed, and typed again it is told again', async (photos) => {
  const { hands, rows, said } = fresh(photos);
  for (const line of ["say('There are ' + photos.length + '.')", "console.log('There are ' + photos.length + '.')"]) {
    for (const turn of [1, 2]) {
      said.length = 0;
      expect([line, turn, await askLine(lineOf(line), hands), said.includes(`There are ${photos.toString()}.`)]).toEqual([line, turn, none, true]);
    }
    expect(tellFailed({ is: 'failed', out: 'out/words', json: false }, hands)).toEqual(none);
  }
  expect(rows.filter(({ is }) => is === 'answer')).toHaveLength(4);
});

const THINGS = "photos[0].find('the mug', [70, 35, 170, 150]), photos[1].find('the jar', [70, 35, 170, 150])";
it('a picture made of two photos is that of both, with what is to be looked at in it; one that lent its ground was used; and one that the line does not name is left', async () => {
  const { hands, here } = fresh(3), rows = (): unknown[] => (JSON.parse(readFileSync(join(here, 'out/words/run.json'), 'utf8')) as RunFile).photos.map(({ files, state, why }) => [state, files, why]);
  expect(await askLine(lineOf(`together([${THINGS}], {size: [300, 200], ground: '#ffffff', tall: 'alike'}).save('pair.jpg'); console.log('${CAREFUL}the pair leans.')`), hands)).toEqual({ good: 0, check: 2, left: 1 });
  expect(rows()).toEqual([['check', ['pair.jpg'], expect.stringMatching(/“the mug”.*“the jar”.*The pair leans\./u)], ['check', ['pair.jpg'], expect.stringMatching(/“the mug”.*“the jar”.*The pair leans\./u)], ['left', [], NOTHING]]);
  expect(await askLine(lineOf('photos[0].place(photos[1], {fills: 0.3})'), hands)).toEqual({ good: 2, check: 0, left: 1 });
  expect(rows()).toEqual([['good', ['jar-new.jpg'], ''], ['good', [], 'It was used for jar-new.jpg.'], ['left', [], NOTHING]]);
  // One whose own picture was not good enough did not lend anything.
  expect(await askLine(lineOf('photos[0].light(0.3); photos[1].light(0)'), hands)).toEqual({ good: 1, check: 0, left: 2 });
});

it('an empty ground is what a line meant that takes the thing away, and nothing where it did not', async () => {
  const { hands } = fresh(), tools = hands.macTools(''), able = { ...hands, macTools: () => ({ ...tools, clear: clearAway }) };
  expect(await askLine(lineOf('photo.only([70, 35, 170, 150]).erase()'), able)).toMatchObject({ left: 0 });
  expect(await askLine(lineOf('photo.change(() => [208, 208, 204, 255])'), able)).toEqual({ ...none, left: 1 });
});

it('a kept recipe is held against the wish that it was made for, and with another knob against none', async () => {
  const { hands, here } = fresh(), one = recipeOn(), run = { is: 'run', name: 'tall', front: null, given: 'photos', out: 'out/words', project: 'shop/creative-gates', sets: [], dryRun: false, json: false } as const satisfies Asked;
  writeFileSync(join(here, 'shop/creative-gates/recipes/tall.recipe.json'), lineRecipeText({ ...one, name: 'tall', wrote: { ...one.wrote, wish: 'A bit lighter, in 4:5' } }));
  expect(await askRunRecipe(run, hands)).toEqual({ ...none, check: 1 });
  expect(whyIn(here)[0]).toMatch(/that is not 4 to 5/u);
  expect(await askRunRecipe({ ...run, sets: [['by', '0.4']], out: 'out/other' }, hands)).toEqual({ ...none, good: 1 });
});

it('a picture that is drawn and never saved is no result, though the line says that it is done; nor is a doubt of the kit an answer', async () => {
  const { hands, here } = fresh(), many = fresh(9);
  await expect(askLine(lineOf("newFile({width: photos.length, height: 60}).draw(); say('Here it is.')"), many.hands)).rejects.toThrow('It drew a picture and did not save it');
  expect(await askLine(lineOf("const page = newFile({width: 60, height: 60}); page.draw(); say('Here it is.')"), hands)).toEqual({ ...none, left: 1 });
  expect(whyIn(here)[0]).toMatch(/^It drew a picture and did not save it/u);
  expect(await askLine(lineOf('await photo'), hands)).toEqual({ ...none, left: 1 });
  expect(await askLine(lineOf("refuse('That is no mug.')"), hands)).toEqual({ ...none, left: 1 });
  expect(whyIn(here)).toEqual(['That is no mug.']);
});
