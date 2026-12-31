/**
 * The recipes of a project as files on the command line: `PROJECT/recipes/NAME.recipe.json`. `recipes` lists them, `show` prints one, and `keep`
 * lays a proposed one there under a name that was free. No name is ever written over, and nothing is read or written outside of that folder.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { isRecord } from '@/lib/guards';
import { countNoun } from '@/lib/shell/copyFormat';

import type { Counts, Hands, KeptRecipe, RecipeRow } from './askHands';
import { Sentence, type Asked } from './askWords';

const ENDING = '.recipe.json', FOLDER = 'recipes', BESIDE = 'creative-gates';
/** The rule of `keep` in a program (kit/keep.ts): letters and numbers first, 60 at most, and nothing that could leave the folder. */
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,59}$/u;
const isFolder = (path: string): boolean => existsSync(path) && statSync(path).isDirectory();
const count = (value: unknown): number => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0);

/** A stand-in until the reader of lineRecipe is joined: it takes what this command tells and runs, and refuses whole what is no version 1. */
export function recipeIn(text: string): RecipeRow | null {
  let one: unknown;
  try { one = JSON.parse(text); } catch { return null; }
  if (!isRecord(one) || one.is !== 'creative-gates-recipe' || one.version !== 1 || typeof one.name !== 'string' || !NAME.test(one.name) || typeof one.front !== 'number') return null;
  if (typeof one.program !== 'string' || !one.program.trim() || one.program.length > 4000 || !isRecord(one.knobs) || Object.keys(one.knobs).length > 3) return null;
  const did = isRecord(one.did) ? one.did : {};
  return { name: one.name, front: one.front, program: one.program, knobs: one.knobs, needs: Array.isArray(one.needs) ? one.needs.filter((need) => typeof need === 'string') : [], on: Array.isArray(one.on) ? one.on.length : 0, ran: count(did.ran), good: count(did.good) };
}

/** The folder that is named, or `creative-gates` beside the photos or where the person stands. */
export function projectOf(here: string, project: string | null, given: string | null): string {
  const beside = given === null ? here : isFolder(resolve(here, given)) ? resolve(here, given) : dirname(resolve(here, given)), found = project === null ? join(beside, BESIDE) : resolve(here, project);
  if (!isFolder(found)) throw new Sentence(project === null ? 'Say where the project keeps its recipes: add --project <folder>.' : `There is no folder at ${found}. Look at the path after --project.`);
  return found;
}
/** Every recipe of a project by its name, and the files there that are none. */
export function recipesIn(project: string, { joined: { readRecipe } }: Pick<Hands, 'joined'>): { readonly kept: KeptRecipe[]; readonly unread: string[] } {
  const folder = join(project, FOLDER), files = isFolder(folder) ? readdirSync(folder).filter((name) => name.endsWith(ENDING)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })) : [], kept: KeptRecipe[] = [], unread: string[] = [];
  for (const file of files) { const text = readFileSync(join(folder, file), 'utf8'), one = readRecipe(text); if (one && `${one.name}${ENDING}` === file) kept.push({ ...one, text }); else unread.push(file); }
  return { kept, unread };
}
/** The typed name is not repeated. */
export function recipeNamed(project: string, name: string, hands: Pick<Hands, 'joined'>): KeptRecipe {
  const { kept } = recipesIn(project, hands), one = kept.find((recipe) => recipe.name === name);
  if (!one) throw new Sentence(`There is no recipe of that name in ${project}. ${kept.length ? `It has: ${kept.map((recipe) => recipe.name).join(', ')}.` : 'It has none yet.'}`);
  return one;
}

const knobsText = (knobs: RecipeRow['knobs']): string => Object.entries(knobs).map(([knob, value]) => `${knob} ${typeof value === 'string' ? value : JSON.stringify(value)}`).join(', ');
const didText = ({ good, on, ran }: RecipeRow): string => `Made on ${countNoun(on, 'photo')}${ran ? `; ${good.toString()} of ${ran.toString()} right` : ', not run since'}.`;
const NONE: Counts = { good: 0, check: 0, left: 0 };

export function tellRecipes({ given, project: named }: Extract<Asked, { is: 'recipes' }>, hands: Hands): Counts {
  const { here, told } = hands, project = projectOf(here, named, given), { kept, unread } = recipesIn(project, hands);
  for (const { text: _text, ...one } of kept) { told.row({ is: 'recipe', ...one }); told.say(`${one.name}${Object.keys(one.knobs).length ? `: ${knobsText(one.knobs)}` : ''}. ${didText(one)}`); }
  for (const file of unread) told.say(`${file} is no recipe that can be read here, so it is left out.`);
  if (!kept.length) told.say(`No recipe is kept in ${project} yet.`);
  told.row({ is: 'sum', word: 'recipes', recipes: kept.length, unread, project });
  return NONE;
}

export function tellRecipe({ given, name, project: named }: Extract<Asked, { is: 'show' }>, hands: Hands): Counts {
  const { here, told } = hands, { text: _text, ...one } = recipeNamed(projectOf(here, named, given), name, hands);
  told.row({ is: 'recipe', ...one });
  told.say(`${one.name}, written for version ${one.front.toString()} of the lines:`);
  told.say(one.program);
  if (Object.keys(one.knobs).length) told.say(`Its knobs, each with what it is when nothing is set: ${knobsText(one.knobs)}.`);
  told.say(`${one.needs.length ? `Outside of the box it needs: ${one.needs.join(', ')}. ` : ''}${didText(one)}`);
  told.row({ is: 'sum', word: 'show', recipes: 1 });
  return NONE;
}

/** A person's word: what a run proposed becomes a recipe of the project. */
export function keepRecipe({ as, file, project: named }: Extract<Asked, { is: 'keep' }>, hands: Hands): Counts {
  const { here, joined, told } = hands, from = resolve(here, file), project = resolve(here, named);
  if (!NAME.test(as)) throw new Sentence('A recipe is called by a short name, letters and numbers first, like white-4x5. Choose such a name after --as.');
  let text: string;
  try { text = readFileSync(from, 'utf8'); } catch { throw new Sentence(`There is no file at ${from} that can be read.`); }
  if (!joined.readRecipe(text)) throw new Sentence(`${from} is no recipe that can be read here, so nothing was kept.`);
  const to = join(project, FOLDER, `${as}${ENDING}`);
  try { mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, `${JSON.stringify({ ...JSON.parse(text) as object, name: as }, null, 1)}\n`, { flag: 'wx' }); } catch (error) {
    throw new Sentence((error as NodeJS.ErrnoException).code === 'EEXIST' ? `There is a recipe of that name in ${project} already, and it was not changed. Choose another name after --as.` : `Nothing can be written to ${project}. Name another folder after --project.`);
  }
  told.say(`Kept: ${to}`);
  told.row({ is: 'sum', word: 'keep', name: as, file: to });
  return NONE;
}
