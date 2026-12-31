import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import type { ModelAsk, Pixels } from '@/lib/automation/askChain/types';
import { cutByMeasure } from '@/lib/automation/lineRecipe/cutByMeasure';
import { readLineRecipe, type LineRecipe } from '@/lib/automation/lineRecipe/lineRecipe';

import type { Hands } from './askHands';
import { standIn, stateOf, type StandIn } from './askHands.harness';
import { keepAs } from './askKeepAs';
import { askRunRecipe } from './askRunRecipe';
import { COUNT, shop, WISH as SET } from './askSet.harness';
import { askWish } from './askWish';
import type { Asked } from './askWords';

const made: StandIn[] = [];
afterEach(() => { for (const { here } of made.splice(0)) rmSync(here, { recursive: true, force: true }); });
const PROJECT = 'shop/creative-gates', WISH = { is: 'wish', front: 3, given: 'photos/mug.jpg', out: 'out/wish', wish: 'on a warm ground', mend: false, keepAs: 'warm', project: PROJECT, json: false, way: 'key', mostUsd: null, yes: true } as const satisfies Asked;
const recipeIn = (here: string, path: string): LineRecipe => readLineRecipe(readFileSync(join(here, path, 'warm.recipe.json'), 'utf8'));
/** A stand-in whose writer answers with this line, and a person who answers each question at the terminal. */
function shopThat(line: string, answers: readonly string[] | null): StandIn & { readonly hands: Hands; readonly questions: string[]; readonly asks: ModelAsk[] } {
  const questions: string[] = [], asks: ModelAsk[] = [], left = [...answers ?? []], one = standIn({ joined: { keepAs }, terminal: answers && { ask: (question) => { questions.push(question); return Promise.resolve(left.shift() ?? 'n'); } } });
  made.push(one);
  return { ...one, questions, asks, hands: { ...one.hands, macTools: (masks) => ({ ...one.hands.macTools(masks), cutOut: cutByMeasure, cutout: byColor }), askerFor: (...given) => { const asker = one.hands.askerFor(...given); return { ...asker, ask: async (ask, signal) => { asks.push(ask); const got = await asker.ask(ask, signal); return ask.for === 'steer' ? { ...got, text: `\`\`\`js\n${line}\n\`\`\`` } : got; } }; } } };
}
/** The things of the stand-in are darker than their ground: a finder that holds in every part of a photo. */
const byColor = ({ data, height, width }: Pixels): Promise<Uint8Array> => Promise.resolve(Uint8Array.from({ length: width * height }, (_, p) => (data[p * 4]! < 180 ? 255 : 0)));
const ON_GROUND = "photo.find('the mug', [74, 39, 166, 146]).ground('#f5f1ea', {fills: 0.53})";

it('a wish that worked out is proposed as a function with knobs, asked for once the results are there, and kept only after a yes', async () => {
  const no = shopThat(ON_GROUND, ['no']), project = stateOf(join(no.here, PROJECT));
  await askWish(WISH, no.hands);
  expect([no.questions.length, no.questions[0]]).toEqual([1, expect.stringMatching(/Look at what came out .* first\. Keep this recipe in .*\(y\/n\)/u)]);
  expect(stateOf(join(no.here, PROJECT))).toEqual(project);
  const proposed = recipeIn(no.here, 'out/wish/recipes');
  expect(proposed).toMatchObject({ name: 'warm', knobs: { color: '#f5f1ea', share: 0.53 }, wrote: { door: 'wish', wish: WISH.wish }, did: { ran: 1, good: 1 } });
  expect(proposed.program).toContain("photo.find('the mug', own.box).ground(knobs.color, {fills: knobs.share})");
  const yes = shopThat(ON_GROUND, ['y']);
  await askWish(WISH, yes.hands);
  expect(recipeIn(yes.here, `${PROJECT}/recipes`).program).toBe(proposed.program);
  // It runs on the folder with no model, and another ground is a knob.
  const before = yes.asked.askers;
  expect(await askRunRecipe({ is: 'run', name: 'warm', front: null, given: 'photos', out: 'out/run', project: PROJECT, sets: [['color', '#ffffff']], dryRun: false, json: false }, yes.hands)).toMatchObject({ good: 2 });
  expect(yes.asked.askers).toBe(before);
});

it('--yes is no word for a recipe: where nobody sits at a terminal it stays a proposal, with the command that keeps it', async () => {
  const { hands, here, said } = shopThat(ON_GROUND, null), project = stateOf(join(here, PROJECT));
  await askWish({ ...WISH, mostUsd: 0.5 }, hands);
  expect([stateOf(join(here, PROJECT)), existsSync(join(here, 'out/wish/recipes/warm.recipe.json'))]).toEqual([project, true]);
  expect(said.join('\n')).toContain(`npm run ask -- keep out/wish/recipes/warm.recipe.json --as warm --project ${PROJECT}`);
});

it('a name that is taken or is none stops before anything is sent', async () => {
  const { asked, hands, here } = shopThat(ON_GROUND, ['y']);
  for (const [as, why] of [['White-4x5', /already.*nothing was sent/u], ['../warm', /short name/u]] as const) await expect(askWish({ ...WISH, keepAs: as }, hands)).rejects.toThrow(why);
  expect([asked.askers, asked.boxes, existsSync(join(here, 'out'))]).toEqual([0, 0, false]);
});

it('a line that is of its photos alone is not proposed, and what it made stays', async () => {
  const { hands, here, said } = shopThat("open('mug.jpg').light(0.3)", ['y']);
  expect(await askWish(WISH, hands)).toMatchObject({ good: 1 });
  expect([existsSync(join(here, 'out/wish/recipes')), said.some((one) => one.includes('holds for these photos alone'))]).toEqual([false, true]);
});

it('in front 4 the writer is told to declare it, and what its program declares is the recipe', async () => {
  const { asks, hands, here } = shopThat("recipe('warm', (photo, knobs) => photo.light(knobs.by), {by: 0.3})(photo)", ['y']);
  await askWish({ ...WISH, front: 4 }, hands);
  expect(asks.find((one) => one.for === 'steer')!.words).toContain("recipe('warm', (photo, knobs) =>");
  expect(recipeIn(here, `${PROJECT}/recipes`)).toMatchObject({ front: 4, program: '(photo, knobs) => photo.light(knobs.by)', knobs: { by: 0.3 } });
});

it('a set keeps its line under the name, with the counts of what was looked at; unlike things that need the same work have one recipe', async () => {
  const half = Math.ceil(COUNT / 2), one = shop({ over: { joined: { keepAs }, terminal: { ask: () => Promise.resolve('y') } } });
  let lines = 0;
  const hands: Hands = { ...one.hands, askerFor: (...given) => { const asker = one.hands.askerFor(...given); return { ...asker, ask: async (ask, signal) => {
    const got = await asker.ask(ask, signal);
    if (got.text.includes('"groups"')) return { ...got, text: JSON.stringify({ project: 'things', same: '', stay: 'the things', matters: ['ground'], groups: [{ name: 'mugs', photos: Array.from({ length: half }, (_, n) => n + 1), work: 'a warm ground' }, { name: 'jars', photos: Array.from({ length: COUNT - half }, (_, n) => half + n + 1), work: 'a warm ground' }] }) };
    return got.text.startsWith('```js') ? { ...got, text: `\`\`\`js\nphoto.find('the ${(lines += 1) === 1 ? 'mug' : 'jar'}', own.box).ground('#f5f1ea', {fills: 0.1})\n\`\`\`` } : got;
  } }; } };
  expect(await askWish({ ...SET, keepAs: 'warm', project: PROJECT }, hands)).toEqual({ good: COUNT, check: 0, left: 0 });
  expect(readdirSync(join(one.here, PROJECT, 'recipes')).sort()).toEqual(['warm.recipe.json', 'white-4x5.recipe.json']);
  expect(recipeIn(one.here, `${PROJECT}/recipes`)).toMatchObject({ knobs: { color: '#f5f1ea', share: 0.1 }, did: { ran: COUNT, good: COUNT }, wrote: { door: 'set' } });
  expect(recipeIn(one.here, `${PROJECT}/recipes`).program).toContain("photo.find('the thing', own.box)");
});
