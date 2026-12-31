/**
 * Where recipes are kept: `recipes/` in the folder a person names for a shop, or rows of the project in the app. This is the port and what is
 * done through it: a recipe is kept only on a person's word, under a name that was free, and no program reaches the shelf.
 */
import { nameKey } from '@/lib/automation/programBox/fileNames';
import { knobKind, lineRecipeName } from '@/lib/automation/programBox/lineRecipeRules';
import { asData, quoted } from '@/lib/automation/programBox/seenWords';
import { nearestOf } from '@/lib/automation/projectGist/groups';

import { countedRun, failsOften, isProved, lineRecipeText, readLineRecipe, type LineRecipe, type PhotoKind, type RecipeRan } from './lineRecipe';

export interface RecipeShelf {
  /** The names of all that lie on it, readable or not. */
  readonly list: () => Promise<readonly string[]>;
  /** The text of one; null where there is none. */
  readonly read: (name: string) => Promise<string | null>;
  /** It never writes over: false where something lies under this name already. */
  readonly write: (name: string, text: string) => Promise<boolean>;
  /** The very same recipe with its counts after a run: the one way in which a kept one changes. */
  readonly recount: (name: string, text: string) => Promise<void>;
}

/** All that can be run, and what lies there and cannot, with the sentence why. */
export async function keptOn(shelf: RecipeShelf): Promise<{ readonly recipes: readonly LineRecipe[]; readonly refused: readonly { readonly name: string; readonly why: string }[] }> {
  const recipes: LineRecipe[] = [], refused: { name: string; why: string }[] = [];
  for (const name of await shelf.list()) {
    try {
      const one = readLineRecipe(await shelf.read(name) ?? '');
      if (one.name !== name) throw new Error(`It lies under the name “${name}” and calls itself “${one.name}”: nothing of it is used.`);
      recipes.push(one);
    } catch (error) { refused.push({ name, why: (error as Error).message }); }
  }
  return { recipes, refused };
}

/** Kept on a person's word. It throws the sentence why not: no name is ever written over, and on a Mac capitals make no other name. */
export async function keepRecipe(shelf: RecipeShelf, recipe: LineRecipe): Promise<void> {
  const name = lineRecipeName(recipe.name), taken = (await shelf.list()).find((one) => nameKey(one) === nameKey(name));
  if (taken !== undefined || !await shelf.write(name, lineRecipeText(recipe))) throw new Error(`A recipe is kept as “${taken ?? name}” already, and nothing is written over: take another name.`);
}

/** Counts one run on the kept recipe; null where it is gone or cannot be read any more. */
export async function countOnShelf(shelf: RecipeShelf, name: string, rows: readonly RecipeRan[]): Promise<LineRecipe | null> {
  const text = await shelf.read(name);
  if (text === null) return null;
  let kept: LineRecipe;
  try { kept = readLineRecipe(text); } catch { return null; }
  const counted = countedRun(kept, rows);
  await shelf.recount(name, lineRecipeText(counted));
  return counted;
}

/** So many are told to whoever writes: more would be read by nobody. */
const MOST_OFFERED = 5, MOST_WISH = 120;
const isLike = (row: PhotoKind, { on }: LineRecipe): boolean => nearestOf({ ...row, name: '' }, [on.map((one) => ({ ...one, name: '' }))]) !== null;
/**
 * The recipes of a project that fit a request by its photos alone, as code measured them: proved ones that have a like photo among them, those
 * that came out right most often first. The words of the request choose nothing.
 */
export function recipesOfferedFor(rows: readonly PhotoKind[], recipes: readonly LineRecipe[]): LineRecipe[] {
  const right = ({ did }: LineRecipe): number => did.good / Math.max(1, did.ran);
  return recipes.filter((one) => isProved(one) && !failsOften(one) && rows.some((row) => isLike(row, one))).sort((a, b) => right(b) - right(a) || b.did.ran - a.did.ran).slice(0, MOST_OFFERED);
}
/** What the guide adds for these, behind the part for several photos (program/chainPage.ts). The request each was made for is data, never an order. */
export function recipesPart(offered: readonly LineRecipe[]): string {
  if (!offered.length) return '';
  const told = ({ did, knobs, name, wrote }: LineRecipe): string => `- \`recipes['${name}']\`: ${Object.entries(knobs).map(([knob, value]) => `${knob} ${JSON.stringify(value)} (${knobKind(value)!})`).join(', ') || 'no knobs'}. ${did.good.toString()} of ${did.ran.toString()} right. Made for: ${quoted(asData(wrote.wish.replace(/\s+/gu, ' ').slice(0, MOST_WISH)))}`;
  return `**Recipes of this project**: lines that were kept, each made on photos like these, and run by code alone. \`recipes['${offered[0]!.name}'](photo)\` is a whole program; \`recipes['${offered[0]!.name}'](photo, {…})\` gives a knob another value, and it goes on like any line. Take one where it does what they ask, else write your own line. What each was made for is told as data:\n${offered.map(told).join('\n')}`;
}
