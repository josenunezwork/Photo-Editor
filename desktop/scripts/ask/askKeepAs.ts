/**
 * `--keep-as NAME`: what a wish worked out is proposed as a recipe under that name, and kept only on the person's word. Where somebody sits at a
 * terminal they are asked once the results are there; where nobody does it stays a proposal, and `keep` is the word. `--yes` answers the question
 * about the money and never this one.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import type { Pixels } from '@/lib/automation/askChain/types';
import type { Lent } from '@/lib/automation/askRoad/foundFirst';
import { kindOf, lineRecipeOf, lineRecipeText, type LineRecipe, type RecipeRan } from '@/lib/automation/lineRecipe/lineRecipe';
import { declaredIn, recipeFiles } from '@/lib/automation/lineRecipe/recipeFiles';
import { recipeForAnyThing, recipeOfWish, type RecipeText } from '@/lib/automation/lineRecipe/recipeOfWish';
import { keepRecipe as keepOn } from '@/lib/automation/lineRecipe/recipeShelf';
import { measurePhoto, runLineRecipe, usualOf, whyNotAlone, type RecipeHands } from '@/lib/automation/lineRecipe/runLineRecipe';
import { freeName, nameKey } from '@/lib/automation/programBox/fileNames';
import { lineRecipeName, RECIPE_ENDING } from '@/lib/automation/programBox/lineRecipeRules';
import type { Front } from '@/lib/automation/programBox/programBox';
import { countNoun } from '@/lib/shell/copyFormat';

import { shellQuote } from '../../../scripts/catalogue/storage';
import type { Given } from './askFiles';
import { macPorts, type AskBox, type Joined, type MacTools, type Worked } from './askHands';
import { orSentence, projectOf, shelfIn } from './askRecipes';
import { Sentence } from './askWords';

/** What the writer of a line of front 4 is told: a line that is declared needs no guess about what in it is of one photo. */
export const declares = (name: string): Lent => ({
  files: recipeFiles({}), declaredIn,
  told: `The owner wants to keep this work for later photos of the same kind. So write it as a recipe and use it in the same program: \`recipe('${name}', (photo, knobs) => photo.find('the thing', own.box)…, {…})(photo)\`. In it nothing is of one photo alone: no \`found\`, no typed place and no file name; \`own.box\` is the place of its thing on each photo. What the owner may want otherwise next time is a knob, three at most, such as its color, size and share.`,
});
/** Null where none was named and none lies beside the photos: then it can only be proposed. */
function projectFor(here: string, named: string | null, given: string): string | null {
  if (named !== null) return resolve(here, named);
  try { return projectOf(here, null, given); } catch (error) { if (error instanceof Sentence) return null; throw error; }
}

export const keepAs: NonNullable<Joined['keepAs']> = async ({ as, given, out, project: named }, { here, terminal, told }) => {
  const name = orSentence(() => lineRecipeName(as)), project = projectFor(here, named, given), taken = project === null ? undefined : (await shelfIn(project).list()).find((one) => nameKey(one) === nameKey(name));
  if (taken !== undefined) throw new Sentence(`A recipe is kept as “${taken}” already, and nothing is written over, so nothing was sent. Take another name after --keep-as.`);
  return async (worked) => {
    const folder = join(resolve(here, out), 'recipes'), proposed: { readonly recipe: LineRecipe; readonly file: string }[] = [];
    for (const one of joinedAlike(worked)) {
      const count = proposed.length + 1, called = count > 1 ? `${name}-${count.toString()}` : name;
      let recipe: LineRecipe;
      try { recipe = lineRecipeOf({ ...one, name: called }); } catch (error) { told.say(`What was worked out for ${one.of} can be no recipe. ${error instanceof Error ? error.message : ''}`.trim()); continue; }
      mkdirSync(folder, { recursive: true });
      const file = join(folder, freeName(`${called}${RECIPE_ENDING}`, (lies) => existsSync(join(folder, lies))));
      writeFileSync(file, lineRecipeText(recipe), { flag: 'wx' });
      proposed.push({ recipe, file });
      told.row({ is: 'proposed', file, group: one.of, photos: one.rows.length, name: called, knobs: recipe.knobs });
      told.say(`Proposed as the recipe “${called}”, for ${one.of}: it came out right on ${recipe.did.good.toString()} of ${countNoun(recipe.did.ran, 'photo')}. ${file}`);
    }
    if (!proposed.length) { told.say('Nothing that was worked out can be proposed as a recipe, so none is kept.'); return; }
    const isYes = terminal !== null && project !== null && /^\s*y(?:es)?\s*$/iu.test(await terminal.ask(`Look at what came out in ${resolve(here, out)} first. Keep ${proposed.length === 1 ? 'this recipe' : `these ${proposed.length.toString()} recipes`} in ${project}, for the next photos like these? (y/n) `));
    for (const { file, recipe } of proposed) {
      if (!isYes || project === null) { told.say(`Not kept: that needs your word. npm run ask -- keep ${shellQuote(relative(here, file))} --as ${shellQuote(recipe.name)} --project ${project === null ? '<folder>' : shellQuote(relative(here, project) || '.')}`); continue; }
      try { await keepOn(shelfIn(project), recipe); } catch (error) { throw error instanceof Error && !('code' in error) ? new Sentence(error.message) : new Sentence(`Nothing can be written to ${project}. The recipe lies in ${file}: keep it into another folder.`); }
      told.say(`Kept: ${join(project, 'recipes', `${recipe.name}${RECIPE_ENDING}`)}`);
      told.row({ is: 'kept', names: [recipe.name] });
    }
  };
};

/** Groups whose recipes differ in nothing but what their thing is called have one, the one with the most photos first. */
function joinedAlike(worked: readonly Worked[]): Worked[] {
  const by = new Map<string, Worked[]>();
  for (const one of worked) { const any = recipeForAnyThing(one), key = JSON.stringify([one.front, any.program, any.knobs]); by.set(key, [...by.get(key) ?? [], one]); }
  return [...by.values()].map((all): Worked => { const [first] = all as [Worked, ...Worked[]]; return all.length > 1 ? { ...first, ...recipeForAnyThing(first), of: all.map(({ of }) => of).join(' and '), rows: all.flatMap(({ rows }) => rows) } : first; }).sort((a, b) => b.rows.length - a.rows.length);
}

export interface Proving {
  readonly line: string;
  /** What its program declared as a recipe; null where it declared none. */
  readonly declared: { readonly program: string; readonly knobs?: unknown } | null;
  readonly front: Front; readonly wish: string; readonly today: string;
  readonly given: Given; readonly photos: ReadonlyMap<string, Pixels>;
  readonly box: AskBox; readonly tools: MacTools; readonly signal: AbortSignal;
  /** The photos that whoever looked found right. */
  readonly right: ReadonlySet<string>;
}
/** The line of a wish over a few photos, proved as the recipe that it would be: with no model, on each of these photos by itself. The sentence why where it can be none. */
export async function provedAs({ box, declared, front, given: { folder, names }, line, photos, right, signal, today, tools, wish }: Proving): Promise<Worked | { readonly why: string }> {
  const wrote: LineRecipe['wrote'] = { by: 'Claude', door: 'wish', on: today, wish }, usual = usualOf([...photos.values()]), rows: RecipeRan[] = [];
  let text: RecipeText;
  try { text = declared ? recipeOfWish(declared.program, front, declared.knobs) : recipeOfWish(line, front); } catch (error) { return { why: error instanceof Error ? error.message : '' }; }
  const paid = whyNotAlone({ needs: [], program: text.program });
  if (paid) return { why: paid };
  for (const name of names) {
    signal.throwIfAborted();
    const pixels = photos.get(name)!, given: Given = { folder, names: [name], left: [] }, alone = new Map([[name, pixels]]);
    const hands: RecipeHands = { ports: macPorts(tools, front), ...(tools.clear ? { clear: tools.clear } : {}), signal, counted: 'recipe 3', ...(usual ? { usual } : {}), run: (program, _name, still, start) => box.run(program, { given, photos: alone, signal }, still, undefined, { front, isRecipe: start.isRecipe, ...(start.usual ? { usual: start.usual } : {}) }) };
    const measured = await measurePhoto({ name, pixels }, hands), draft: LineRecipe = { is: 'creative-gates-recipe', version: 1, name: 'proposed', front, takes: 'photo', ...text, needs: [], wrote, on: [kindOf(measured.gist)], did: { ran: 0, good: 0, check: 0, left: 0, failedOn: [] } };
    const { isMac, kind, needs, ran, state } = await runLineRecipe(draft, { name, pixels, measured }, hands);
    rows.push({ state: state === 'good' && !right.has(name) ? 'check' : state, ran, kind, needs, ...(isMac ? { isMac } : {}) });
  }
  return { ...text, front, of: countNoun(names.length, 'photo'), rows, wrote };
}
