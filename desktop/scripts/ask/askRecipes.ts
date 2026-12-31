/**
 * The recipes of a project on the command line: the shelf of lineRecipe/recipeShelf.ts over the files `PROJECT/recipes/NAME.recipe.json`.
 * `recipes` lists them, `show` prints one, and `keep` lays a proposed one there on a person's word. No recipe is written over by another;
 * of a kept one only its counts move, after a run. Nothing is read or written outside of that folder.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { readLineRecipe, type LineRecipe } from '@/lib/automation/lineRecipe/lineRecipe';
import { keepRecipe as keepOn, keptOn, type RecipeShelf } from '@/lib/automation/lineRecipe/recipeShelf';
import { knobKind, RECIPE_ENDING } from '@/lib/automation/programBox/lineRecipeRules';
import { countNoun } from '@/lib/shell/copyFormat';

import type { Counts, Hands } from './askHands';
import { Sentence, type Asked } from './askWords';

const FOLDER = 'recipes', BESIDE = 'creative-gates';
const isFolder = (path: string): boolean => existsSync(path) && statSync(path).isDirectory();
/** What the recipes' own code refuses comes as a sentence for the person. */
export const orSentence = <T,>(work: () => T): T => { try { return work(); } catch (error) { throw error instanceof Sentence || !(error instanceof Error) ? error : new Sentence(error.message); } };

/** The folder that is named, or `creative-gates` beside the photos or where the person stands. */
export function projectOf(here: string, project: string | null, given: string | null): string {
  const beside = given === null ? here : isFolder(resolve(here, given)) ? resolve(here, given) : dirname(resolve(here, given)), found = project === null ? join(beside, BESIDE) : resolve(here, project);
  if (!isFolder(found)) throw new Sentence(project === null ? 'Say where the project keeps its recipes: add --project <folder>.' : `There is no folder at ${found}. Look at the path after --project.`);
  return found;
}
/** A name is one that this shelf listed, or one that passed the rule for a recipe's name: neither can leave the folder. */
export function shelfIn(project: string): RecipeShelf {
  const folder = join(project, FOLDER), fileOf = (name: string): string => join(folder, `${name}${RECIPE_ENDING}`);
  return {
    list: () => Promise.resolve(isFolder(folder) ? readdirSync(folder).filter((file) => file.endsWith(RECIPE_ENDING)).map((file) => file.slice(0, -RECIPE_ENDING.length)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })) : []),
    read: (name) => { try { return Promise.resolve(readFileSync(fileOf(name), 'utf8')); } catch { return Promise.resolve(null); } },
    write: (name, text) => {
      mkdirSync(folder, { recursive: true });
      try { writeFileSync(fileOf(name), text, { flag: 'wx' }); return Promise.resolve(true); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') return Promise.resolve(false); throw error; }
    },
    // Whole or not at all: a run that is stopped here leaves the recipe as it was.
    recount: (name, text) => { const part = `${fileOf(name)}.${process.pid.toString()}.new`; writeFileSync(part, text); renameSync(part, fileOf(name)); return Promise.resolve(); },
  };
}
/** The typed name is not repeated. */
export async function recipeNamed(project: string, name: string): Promise<LineRecipe> {
  const { recipes, refused } = await keptOn(shelfIn(project)), one = recipes.find((recipe) => recipe.name === name), broken = refused.find((recipe) => recipe.name === name);
  if (broken) throw new Sentence(broken.why);
  if (!one) throw new Sentence(`There is no recipe of that name in ${project}. ${recipes.length ? `It has: ${recipes.map((recipe) => recipe.name).join(', ')}.` : 'It has none yet.'}`);
  return one;
}

export const knobsText = (knobs: LineRecipe['knobs']): string => Object.entries(knobs).map(([knob, value]) => `${knob} ${typeof value === 'string' ? value : JSON.stringify(value)} (${knobKind(value) ?? 'a value'})`).join(', ');
const didText = ({ did: { good, ran }, on }: LineRecipe): string => `Made on ${countNoun(on.length, 'photo')}${ran ? `; ${good.toString()} of ${ran.toString()} right` : ''}.`;
const NONE: Counts = { good: 0, check: 0, left: 0 };

export async function tellRecipes({ given, project: named }: Extract<Asked, { is: 'recipes' }>, { here, told }: Hands): Promise<Counts> {
  const project = projectOf(here, named, given), { recipes, refused } = await keptOn(shelfIn(project));
  for (const one of recipes) { told.row({ is: 'recipe', name: one.name, front: one.front, knobs: one.knobs, needs: one.needs, on: one.on.length, did: { ran: one.did.ran, good: one.did.good, check: one.did.check, left: one.did.left } }); told.say(`${one.name}${Object.keys(one.knobs).length ? `: ${knobsText(one.knobs)}` : ''}. ${didText(one)}`); }
  for (const { name, why } of refused) told.say(`${name}${RECIPE_ENDING} is left out. ${why}`);
  if (!recipes.length) told.say(`No recipe is kept in ${project} yet.`);
  told.row({ is: 'sum', word: 'recipes', recipes: recipes.length, refused: refused.map(({ name }) => name), project });
  return NONE;
}

export async function tellRecipe({ given, name, project: named }: Extract<Asked, { is: 'show' }>, { here, told }: Hands): Promise<Counts> {
  const one = await recipeNamed(projectOf(here, named, given), name);
  told.row({ is: 'recipe', name: one.name, front: one.front, program: one.program, knobs: one.knobs, needs: one.needs, wrote: one.wrote, on: one.on.length, did: { ran: one.did.ran, good: one.did.good, check: one.did.check, left: one.did.left } });
  told.say(`${one.name}, written for version ${one.front.toString()} of the lines:`);
  told.say(one.program);
  if (Object.keys(one.knobs).length) told.say(`Its knobs, each with what it is when nothing is set: ${knobsText(one.knobs)}.`);
  told.say(`${one.needs.length ? `Outside of the box it needs: ${one.needs.join(', ')}. ` : ''}${didText(one)}`);
  told.row({ is: 'sum', word: 'show', recipes: 1 });
  return NONE;
}

/** A person's word: what a run proposed becomes a recipe of the project, under the name they give it. */
export async function keepRecipe({ as, file, project: named }: Extract<Asked, { is: 'keep' }>, { here, told }: Hands): Promise<Counts> {
  const from = resolve(here, file), project = resolve(here, named);
  let text: string;
  try { text = readFileSync(from, 'utf8'); } catch { throw new Sentence(`There is no file at ${from} that can be read.`); }
  const proposed = orSentence(() => readLineRecipe(text));
  try { await keepOn(shelfIn(project), { ...proposed, name: as }); } catch (error) { throw error instanceof Error && !('code' in error) ? new Sentence(error.message) : new Sentence(`Nothing can be written to ${project}. Name another folder after --project.`); }
  const to = join(project, FOLDER, `${as}${RECIPE_ENDING}`);
  told.say(`Kept: ${to}`);
  told.row({ is: 'sum', word: 'keep', name: as, file: to });
  return NONE;
}
