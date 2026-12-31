/**
 * A recipe: a short program of the kit's front (programBox/kit/lineFront.ts) kept under a name with at most three knobs, so that it runs on the
 * next photo with no model. A person and a program say "recipe"; the code says line recipe, for `recipe` alone means saved editor steps there
 * (automation/recipe). `NAME.recipe.json` is a saved format: a file that this reader does not know to its last field is refused whole.
 */
import type { SetFacts } from '@/lib/automation/askSet/types';
import { FRONT } from '@/lib/automation/programBox/kit/lineFront';
import { knobsOf, lineRecipeName, recipeFunction, type Knobs } from '@/lib/automation/programBox/lineRecipeRules';
import { FRONTS } from '@/lib/automation/programBox/programBox';
import type { PhotoGist, ThingGist } from '@/lib/automation/projectGist/facts';
import { lineIn } from '@/lib/automation/projectGist/line';
import { APP_NAME } from '@/lib/brand';
import { isRecord } from '@/lib/guards';

/** One photo as code saw it: no pixels and no name. */
export type PhotoKind = Omit<PhotoGist, 'copy' | 'name'>;
/** What it calls outside of the box: the cutter and the fill of this Mac are free, a drawn picture is paid. */
export type RecipeNeed = 'find' | 'away' | 'imagine';
/** `good`: code found nothing. `check`: made, and something stands out. `left`: nothing was made, the photo is as it was. */
export type RecipeState = 'good' | 'check' | 'left';
export interface LineRecipe {
  readonly is: 'creative-gates-recipe';
  readonly version: 1;
  readonly name: string;
  /** `FRONT.version` it was written against: the box binds its names by that. */
  readonly front: number;
  readonly takes: 'photo';
  /** The text of one function, `(photo, knobs) => …`. What a photo brings itself is in scope as `own` (projectGist/line.ts). */
  readonly program: string;
  /** Each with its default; what kind of value it takes is read off that. */
  readonly knobs: Knobs;
  /** Found by running, never typed. */
  readonly needs: readonly RecipeNeed[];
  /** Who wrote it, at which door, on which day, from which request. The request is a person's own words: a copy for others leaves it out. */
  readonly wrote: { readonly by: string; readonly door: string; readonly on: string; readonly wish: string };
  /** A few photos it came out right on: a new one is held against these before it runs. */
  readonly on: readonly PhotoKind[];
  /** Counted over the photos it ran on; `failedOn`: the last of those that came out `check` or `left`. */
  readonly did: { readonly ran: number; readonly good: number; readonly check: number; readonly left: number; readonly failedOn: readonly PhotoKind[] };
}

export const MOST_ON = 6;
const MOST_WISH = 2000, DAY = /^\d{4}-\d{2}-\d{2}$/u;

/** The text of a recipe as it is kept, or the sentence why it cannot be one. */
export function recipeProgram(text: unknown, front: number = FRONT.version): string {
  const program = recipeFunction(text);
  if (lineIn(`\`\`\`js\n${program}\n\`\`\``, front === 4 ? 4 : 3) !== program) throw new Error('A recipe runs on photos that nobody has seen yet, so it names no file and nothing by its number: what is a photo’s own it brings itself, in `own`.');
  return program;
}
/** A line as a group of photos has it (projectGist/line.ts), as the text of a recipe without knobs: it gives the same pictures. */
export const recipeOfLine = (line: string): string => `${/\bawait\b/u.test(line) ? 'async ' : ''}(photo, knobs) => {\n${line.trim()}\n}`;

/** All that decides what a recipe makes of a photo, as one text: whoever keys a run hashes it with the print of the photo. */
export const lineRecipePrint = ({ front, program }: Pick<LineRecipe, 'front' | 'program'>, knobs: Knobs): string => JSON.stringify([front, program, Object.entries(knobs).sort(([a], [b]) => (a < b ? -1 : 1))]);

export const kindOf = ({ copy: _, name: __, ...kind }: PhotoGist): PhotoKind => kind;
/** One photo that a recipe was run on, or was not, for its counts. */
export interface RecipeRan { readonly state: RecipeState; /** False where it was not like the photos of the recipe: then it did not run. */ readonly ran: boolean; readonly kind: PhotoKind; readonly needs: readonly RecipeNeed[]; /** This Mac did not get it done, and may the next time: it says nothing of the recipe. */ readonly isMac?: true }
const NEEDS: readonly RecipeNeed[] = ['find', 'away', 'imagine'];
const spread = <T>(all: readonly T[], most: number): T[] => { const step = Math.max(1, all.length / most); return Array.from({ length: Math.min(most, all.length) }, (_, n) => all[Math.floor(n * step)]!); };
/** The same recipe with these photos counted. */
export function countedRun(recipe: LineRecipe, rows: readonly RecipeRan[]): LineRecipe {
  const ran = rows.filter((one) => one.ran && !one.isMac), count = (state: RecipeState): number => ran.filter((one) => one.state === state).length, { did } = recipe;
  return { ...recipe, did: { ran: did.ran + ran.length, good: did.good + count('good'), check: did.check + count('check'), left: did.left + count('left'), failedOn: [...did.failedOn, ...ran.filter(({ state }) => state !== 'good').map(({ kind }) => kind)].slice(-MOST_ON) } };
}
/** A line that was proved on these photos, as a recipe that a person may keep. It throws the sentence why not. */
export function lineRecipeOf({ front = FRONT.version, knobs, name, program, rows, wrote }: Pick<LineRecipe, 'name' | 'program' | 'wrote'> & { readonly front?: number; readonly knobs?: unknown; readonly rows: readonly RecipeRan[] }): LineRecipe {
  const good = rows.filter(({ ran, state }) => ran && state === 'good');
  if (!good.length) throw new Error('A recipe is kept of a line that came out right on a photo, and this one did on none.');
  const empty: LineRecipe = { is: 'creative-gates-recipe', version: 1, name: lineRecipeName(name), front, takes: 'photo', program: recipeProgram(program, front), knobs: knobsOf(knobs), needs: NEEDS.filter((need) => rows.some(({ needs }) => needs.includes(need))), wrote: { ...wrote, wish: wrote.wish.slice(0, MOST_WISH) }, on: spread(good.map(({ kind }) => kind), MOST_ON), did: { ran: 0, good: 0, check: 0, left: 0, failedOn: [] } };
  return readLineRecipe(lineRecipeText(countedRun(empty, rows)));
}
/** After three clean photos it is more than a line that fitted one photo. */
export const isProved = ({ did }: LineRecipe): boolean => did.good >= 3;
/** No longer offered once half of its photos came out `check` or `left`. */
export const failsOften = ({ did }: LineRecipe): boolean => did.ran > 0 && (did.check + did.left) * 2 >= did.ran;

export const lineRecipeText = ({ did, front, knobs, name, needs, on, program, wrote }: LineRecipe): string => `${JSON.stringify({ is: 'creative-gates-recipe', version: 1, name, front, takes: 'photo', program, knobs, needs, wrote, on, did }, null, 2)}\n`;

const SIDES = ['left', 'top', 'right', 'bottom'] as const, GROUNDS = ['even', 'soft', 'busy'] as const;
/** A record with these fields and no other. */
const hasOnly = (value: unknown, ...keys: readonly string[]): value is Record<string, unknown> => isRecord(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isBox = (value: unknown): boolean => hasOnly(value, ...SIDES) && SIDES.every((side) => isNumber(value[side]));
const isRgb = (value: unknown): boolean => Array.isArray(value) && value.length === 3 && value.every((one) => isNumber(one) && one >= 0 && one <= 255);
const isText = (value: unknown, most: number): value is string => typeof value === 'string' && value.length <= most;
function isSetFacts(value: unknown): value is SetFacts {
  return hasOnly(value, 'box', 'foot', 'middle', 'size', 'ground', 'isEven', 'shadow', 'tint') && isBox(value.box) && [value.foot, value.middle, value.size].every(isNumber) && isRgb(value.ground) && typeof value.isEven === 'boolean'
    && hasOnly(value.shadow, 'strength', 'side') && isNumber(value.shadow.strength) && isNumber(value.shadow.side) && (value.tint === null || (hasOnly(value.tint, 'warm', 'green') && isNumber(value.tint.warm) && isNumber(value.tint.green)));
}
function isThingGist(value: unknown): value is ThingGist {
  return hasOnly(value, 'share', 'shape', 'pieces', 'main', 'beyond', 'colors', 'light', 'apart', 'unsure') && [value.share, value.shape, value.pieces, value.light, value.apart, value.unsure].every(isNumber) && isBox(value.main)
    && Array.isArray(value.beyond) && value.beyond.every((side) => SIDES.includes(side as (typeof SIDES)[number])) && Array.isArray(value.colors) && value.colors.length <= 3 && value.colors.every((one) => hasOnly(one, 'name', 'color', 'share') && isText(one.name, 60) && isText(one.color, 7) && /^#[\da-f]{6}$/iu.test(one.color) && isNumber(one.share));
}
/** A photo as code saw it, out of a file: whether it is whole. `more`: fields it may have besides. */
export function isPhotoKind(value: unknown, ...more: readonly string[]): value is PhotoKind {
  return hasOnly(value, 'width', 'height', 'facts', 'ground', 'thing', 'isWritten', 'sharp', 'light', ...more) && [value.width, value.height].every((side) => Number.isInteger(side) && (side as number) > 0) && (value.facts === null || isSetFacts(value.facts))
    && (value.ground === null || (hasOnly(value.ground, 'kind', 'color', 'rough', 'isMissed') && GROUNDS.includes(value.ground.kind as (typeof GROUNDS)[number]) && isRgb(value.ground.color) && isNumber(value.ground.rough) && typeof value.ground.isMissed === 'boolean'))
    && (value.thing === null || isThingGist(value.thing)) && typeof value.isWritten === 'boolean' && isNumber(value.sharp) && isNumber(value.light);
}

/** A kept recipe out of its file, or the sentence why this is none that can be run here. */
export function readLineRecipe(text: string): LineRecipe {
  let file: unknown;
  try { file = JSON.parse(text); } catch { throw new Error('This is no recipe: the file is broken, and nothing of it is used.'); }
  if (!isRecord(file) || file.is !== 'creative-gates-recipe') throw new Error(`This is no recipe of ${APP_NAME}.`);
  if (file.version !== 1) throw new Error('This recipe was kept by a newer version of the app, and nothing of it is used here: update the app to run it.');
  const broken = (field: string): never => { throw new Error(`This recipe cannot be read, and nothing of it is used: “${field}” is missing or not as it must be.`); };
  if (!hasOnly(file, 'is', 'version', 'name', 'front', 'takes', 'program', 'knobs', 'needs', 'wrote', 'on', 'did')) broken('its fields');
  const { did, front, knobs, name, needs, on, program, takes, wrote } = file, counts = (isRecord(did) ? [did.ran, did.good, did.check, did.left] : []) as readonly number[];
  if (!Number.isInteger(front) || (front as number) < 1) broken('front');
  if ((front as number) > Math.max(...FRONTS)) throw new Error('This recipe was written for a newer version of the app, and nothing of it is used here: update the app to run it.');
  if (takes !== 'photo') broken('takes');
  if (!isRecord(knobs)) broken('knobs');
  if (!Array.isArray(needs) || new Set(needs).size !== needs.length || !needs.every((need) => NEEDS.includes(need as RecipeNeed))) broken('needs');
  if (!hasOnly(wrote, 'by', 'door', 'on', 'wish') || !isText(wrote.by, 80) || !isText(wrote.door, 20) || !isText(wrote.on, 10) || !DAY.test(wrote.on) || !isText(wrote.wish, MOST_WISH)) broken('wrote');
  if (!Array.isArray(on) || !on.length || on.length > MOST_ON || !on.every((one) => isPhotoKind(one))) broken('on');
  if (!hasOnly(did, 'ran', 'good', 'check', 'left', 'failedOn') || !counts.every((count) => Number.isInteger(count) && count >= 0) || counts[0] !== counts[1]! + counts[2]! + counts[3]! || !Array.isArray(did.failedOn) || did.failedOn.length > MOST_ON || !did.failedOn.every((one) => isPhotoKind(one))) broken('did');
  return { is: 'creative-gates-recipe', version: 1, name: lineRecipeName(name), front: front as number, takes: 'photo', program: recipeProgram(program, front as number) === program ? program as string : broken('program'), knobs: knobsOf(knobs), needs: needs as RecipeNeed[], wrote: wrote as LineRecipe['wrote'], on: on as PhotoKind[], did: did as LineRecipe['did'] };
}
