/**
 * What the box and the app around it both hold a recipe to (lineRecipe/lineRecipe.ts, kit/recipeNames.ts): how it is named, what its knobs take,
 * what its text is, what a project may learn, and under which names all of that lies among the files of the box. Here, and not in the kit or
 * beside the record, so that neither half loads the other.
 */
import { isRecord } from '@/lib/guards';

import { KEPT } from './keptNames';
import { shapeOf } from './kit/fit';
import { plainName } from './kit/keep';
import { readColor } from './kit/pictures';

export const RECIPE_ENDING = '.recipe.json';
export const MOST_PROGRAM = 4000, MOST_KNOBS = 3;
export type Knob = string | number | boolean | readonly [number, number];
export type Knobs = Readonly<Record<string, Knob>>;

const accepts = (take: () => unknown): boolean => { try { take(); return true; } catch { return false; } };
/** A word by the rule of `keep` and `kept` (kit/keep.ts), just as it is written: it is a file's name on a Mac, and a key of a record. */
export const isKeptWord = (name: unknown): name is string => typeof name === 'string' && accepts(() => plainName(name)) && plainName(name) === name && !(name in Object.prototype);
/** The name as it is kept, or the sentence why it cannot be one. It never becomes a name in the box: there it is a key of `recipes` alone. */
export function lineRecipeName(name: unknown): string {
  if (!isKeptWord(name) || /[. ]$/u.test(name) || name.toLowerCase().endsWith(RECIPE_ENDING) || name === 'then') throw new Error(`A recipe is kept under a short name of letters and numbers first, like “white-4x5”, 60 letters at most: not ${typeof name === 'string' ? `“${name.slice(0, 80)}”` : 'that'}.`);
  return name;
}

const MOST_WORDS = 200, KNOB_NAME = /^[a-z][A-Za-z0-9]{0,29}$/u, PICTURE = /\.(?:png|jpe?g|webp|tiff?)$/iu;
export type KnobKind = 'picture' | 'color' | 'size' | 'words' | 'amount' | 'number' | 'yes or no';
const TAKES_A: Readonly<Record<KnobKind, string>> = { picture: "a picture by its file name, like 'logo.png'", color: "a color, written '#rrggbb'", size: "a size: a shape like '4:5' or 'square', or [width, height] in pixels", words: `words, ${MOST_WORDS.toString()} letters at most`, amount: 'an amount from -1 to 1', number: 'a number', 'yes or no': 'true or false' };
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isWords = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '' && value.length <= MOST_WORDS;
/** Whatever the kit takes as a size; a shape by its word only as the kit writes it, for “Square” may be a title. */
const isSize = (value: unknown): boolean => (Array.isArray(value) ? value.length === 2 && value.every(isNumber) : isWords(value) && value === value.trim().toLowerCase()) && accepts(() => shapeOf(value, undefined, 'size'));
const isColor = (value: unknown): boolean => typeof value === 'string' && accepts(() => readColor(value));
/** The kind of a knob, read off its default; null where it is nothing a knob can be. */
export function knobKind(value: unknown): KnobKind | null {
  if (typeof value === 'boolean') return 'yes or no';
  if (typeof value === 'number') return !isNumber(value) ? null : !Number.isInteger(value) && Math.abs(value) <= 1 ? 'amount' : 'number';
  if (!isWords(value)) return isSize(value) ? 'size' : null;
  return PICTURE.test(value) ? 'picture' : isColor(value) ? 'color' : isSize(value) ? 'size' : 'words';
}
const FITS: Readonly<Record<KnobKind, (value: unknown) => boolean>> = { picture: (value) => isWords(value) && PICTURE.test(value), color: isColor, size: isSize, words: isWords, amount: (value) => isNumber(value) && Math.abs(value) <= 1, number: isNumber, 'yes or no': (value) => typeof value === 'boolean' };
const shown = (value: unknown): string => (JSON.stringify(value) ?? String(value)).slice(0, 80);

/** The knobs of a recipe with their defaults, as they are kept; or the sentence why they cannot be. */
export function knobsOf(defaults: unknown): Knobs {
  if (defaults === undefined || defaults === null) return {};
  if (!isRecord(defaults)) throw new Error("The knobs of a recipe are given with their defaults: {ground: '#ffffff', size: '4:5'}.");
  const all = Object.entries(defaults);
  if (all.length > MOST_KNOBS) throw new Error(`A recipe has ${MOST_KNOBS.toString()} knobs at most, and this one names ${all.length.toString()}: fix the others in its line.`);
  for (const [name, value] of all) {
    if (!KNOB_NAME.test(name) || name in Object.prototype) throw new Error(`A knob is called by one short word of letters, like “ground”: not “${name.slice(0, 80)}”.`);
    if (knobKind(value) === null) throw new Error(`The knob “${name}” is ${Object.values(TAKES_A).join('; ')}. Not ${shown(value)}.`);
  }
  return Object.fromEntries(all) as Knobs;
}
/** The defaults with what was given in their place. A value of another kind, or for a knob that is not there, is refused and never left out. */
export function withKnobs(defaults: Knobs, given: unknown = undefined): Knobs {
  if (given === undefined || given === null) return { ...defaults };
  const names = Object.keys(defaults);
  if (!isRecord(given)) throw new Error(`Knobs are given by their names: ${names.length ? `{${names[0]!}: …}` : 'this recipe has none'}.`);
  for (const [name, value] of Object.entries(given)) {
    if (!Object.hasOwn(defaults, name)) throw new Error(`This recipe has no knob “${name.slice(0, 80)}”. ${names.length ? `It has ${names.map((one) => `${one} (${TAKES_A[knobKind(defaults[one])!].split(/[,:]/u, 1)[0]!})`).join(', ')}` : 'It has none'}.`);
    const kind = knobKind(defaults[name])!;
    if (!FITS[kind](value)) throw new Error(`The knob “${name}” takes ${TAKES_A[kind]}, and not ${shown(value)}.`);
  }
  return { ...defaults, ...given as Knobs };
}
/** Knobs as somebody typed them, `ground=#f5f1ea`: a number and a yes or no are read by the kind of their default. */
export function knobsFromText(defaults: Knobs, typed: Readonly<Record<string, string>>): Knobs {
  return withKnobs(defaults, Object.fromEntries(Object.entries(typed).map(([name, text]) => {
    const kind = Object.hasOwn(defaults, name) ? knobKind(defaults[name]) : null, number = Number(text);
    return [name, (kind === 'amount' || kind === 'number') && text.trim() !== '' && Number.isFinite(number) ? number : kind === 'yes or no' && /^(?:yes|true|no|false)$/iu.test(text.trim()) ? /^(?:yes|true)$/iu.test(text.trim()) : text];
  })));
}

const HEAD = /^(?:async\s+)?\(\s*photo\s*(?:,\s*knobs\s*)?\)\s*=>/u;
/** The text of a recipe by its form: one function of the photo and its knobs. It throws the sentence why it is none. */
export function recipeFunction(text: unknown): string {
  const program = typeof text === 'string' ? text.trim() : '';
  if (!HEAD.test(program)) throw new Error("A recipe is one function of the photo and its knobs: (photo, knobs) => photo.find('the mug', own.box).ground(knobs.ground).");
  if (program.length > MOST_PROGRAM) throw new Error(`A recipe has ${MOST_PROGRAM.toString()} letters at most, and this one has ${program.length.toString()}.`);
  return program;
}

/** So much a project learns, and no more: it is told to a model with every later request. */
export const LEARNED = { keys: 40, letters: 2000 } as const;
const DEEPEST = 8;
function isPlain(value: unknown, deep = 0): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || deep >= DEEPEST) return false;
  if (Array.isArray(value)) return value.every((one) => isPlain(one, deep + 1));
  // A picture and a mask are records of numbers, too: by their pixels they are told apart.
  return Object.getPrototypeOf(value) === Object.prototype && !('data' in value && 'width' in value) && Object.values(value).every((one) => isPlain(one, deep + 1));
}
/** One thing a program learned, as it is kept: words, numbers, yes or no, and lists and records of these. It throws the sentence why not: no pixels, nothing that runs, nothing long. */
export function learnedValue(key: unknown, value: unknown): unknown {
  if (!isKeptWord(key)) throw new Error('project.learn(key, what) takes a short key of letters and numbers first, like “badge”.');
  if (!isPlain(value)) throw new Error(`“${key}” cannot be learned: a project learns words, numbers, yes or no, and lists and records of these. Never a picture, a mask or a function.`);
  const text = JSON.stringify(value);
  if (text.length > LEARNED.letters) throw new Error(`“${key}” is too long to be learned: ${LEARNED.letters.toString()} letters at most, and this has ${text.length.toString()}.`);
  return JSON.parse(text) as unknown;
}
/** What was learned before with what is learned now; a key that learned null is forgotten. It throws the sentence why not. */
export function learnedWith(before: Readonly<Record<string, unknown>>, now: Iterable<readonly [string, unknown]>): Record<string, unknown> {
  const all = new Map(Object.entries(before));
  for (const [key, value] of now) { if (value === null || value === undefined) all.delete(key); else all.set(key, learnedValue(key, value)); }
  if (all.size > LEARNED.keys) throw new Error(`A project learns ${LEARNED.keys.toString()} things at most, and this would be ${all.size.toString()}: let one go first, project.learn(key, null).`);
  return Object.fromEntries(all);
}

/** Names under `~kept/` that no program can give (keptNames.ts): a recipe by its name, what a program learned by its key, and one file each for what the photos bring, the project and the brand. */
export const RECIPE_KEPT = '~recipe ', LEARNED_KEPT = '~learned ', OWN_KEPT = '~own', PROJECT_KEPT = '~project', BRAND_KEPT = '~brand';
export const keptFile = (name: string): string => `${KEPT}${name}.json`;
/** A recipe as the box needs it: its text, its knobs, and the front its names are bound by. */
export interface BoxRecipe { readonly program: string; readonly knobs: Knobs; readonly front: number }
/** The note of the project as a program reads it, and the groups of this run by the names of their photos. */
export interface BoxProject { readonly note: { readonly project: string; readonly same: string; readonly stay: string; readonly learned: Readonly<Record<string, unknown>> }; readonly groups: readonly { readonly name: string; readonly photos: readonly string[] }[] }
/** `logo`: a file among the given ones. A writer is told that a brand is there and what it holds, never its values. */
export interface Brand { readonly colors: readonly string[]; readonly fonts: readonly string[]; readonly logo?: string }
