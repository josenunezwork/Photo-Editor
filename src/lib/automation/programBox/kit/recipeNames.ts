/**
 * `recipe`, `recipes`, `project` and `brand` for a program in the box. A program may declare a recipe and may note something for the project:
 * both leave the box as kept values (programBox/lineRecipeRules.ts), and neither lasts unless a person keeps it. The recipes, the note and the brand
 * that a program finds were handed in by whoever runs the box: it reads them and can change none of them. The text of a kept recipe is made into
 * a function here, inside the box, and nowhere else.
 */
import { KEPT, outName, type KeptSaid } from '@/lib/automation/programBox/keptNames';
import { BRAND_KEPT, keptFile, knobsOf, LEARNED_KEPT, learnedValue, learnedWith, lineRecipeName, OWN_KEPT, PROJECT_KEPT, RECIPE_KEPT, recipeFunction, withKnobs, type BoxProject, type BoxRecipe, type Brand, type Knobs } from '@/lib/automation/programBox/lineRecipeRules';
import { FRONTS, type Front } from '@/lib/automation/programBox/programBox';
import { isRecord } from '@/lib/guards';

import { quoted, type KitFolder } from './folder';
import { Work } from './photoChain';
import { fileOf } from './photoTools';
import type { Picture } from './pictures';

/** A kept or declared recipe as a program calls it: without a photo it takes `photo`, without knobs their defaults. */
export type RecipeCall = (photo?: unknown, knobs?: unknown) => unknown;
export interface ProjectName {
  readonly note: BoxProject['note'];
  /** The groups of this run, each photo a line of its own. */
  readonly groups: readonly { readonly name: string; readonly photos: readonly unknown[] }[];
  /** A plain value under a key, for the next request of this project; null forgets it. */
  readonly learn: (key: string, what: unknown) => void;
}
export interface RecipeNames { readonly recipe: (name: string, line: unknown, defaults?: unknown) => RecipeCall; readonly recipes: Readonly<Record<string, RecipeCall>>; readonly project: ProjectName | undefined; readonly brand: Brand | undefined }

const makeFunction = (() => undefined).constructor as new (...text: string[]) => (...values: unknown[]) => unknown;
/** Read by whatever prints a value or waits for it; nothing is kept under these. */
const ASKED: ReadonlySet<string> = new Set(['then', 'toJSON']);
const words = (all: unknown): string[] => (Array.isArray(all) ? all.filter((one): one is string => typeof one === 'string') : []);
function frozen<T>(value: T): T { if (typeof value === 'object' && value !== null) { Object.values(value).forEach(frozen); Object.freeze(value); } return value; }

function boxRecipeIn(value: unknown): BoxRecipe | null {
  try { return isRecord(value) && Number.isInteger(value.front) && (value.front as number) >= 1 && (value.front as number) <= Math.max(...FRONTS) ? { program: recipeFunction(value.program), knobs: knobsOf(value.knobs), front: value.front as number } : null; } catch { return null; }
}
function projectIn(value: unknown): BoxProject | null {
  if (!isRecord(value) || !isRecord(value.note) || !Array.isArray(value.groups)) return null;
  const { learned, project, same, stay } = value.note, said = (one: unknown): string => (typeof one === 'string' ? one : '');
  return { note: { project: said(project), same: said(same), stay: said(stay), learned: isRecord(learned) ? learned : {} }, groups: value.groups.flatMap((one: unknown) => (isRecord(one) && typeof one.name === 'string' ? [{ name: one.name, photos: words(one.photos) }] : [])) };
}

/**
 * `namesOf`: the names as a program of that front finds them; it throws for a front that this program cannot give. `front`: the front of the program that runs now. `mayStandIn`: whether it was
 * handed a stand-in for something that is not made yet, as for `keep` (keep.ts).
 */
export async function recipeNames(folder: KitFolder, namesOf: (front: number) => Readonly<Record<string, unknown>>, { front = 3, mayStandIn = () => false }: { readonly front?: Front; readonly mayStandIn?: () => boolean } = {}): Promise<RecipeNames> {
  const valueOf = async (name: string): Promise<unknown> => {
    const file = keptFile(name), bytes = folder.names.includes(file) ? await folder.read(file) : null;
    if (!(bytes instanceof Uint8Array)) return undefined;
    try { const said = JSON.parse(new TextDecoder().decode(bytes)) as KeptSaid; return said.is === 'value' ? said.value : undefined; } catch { return undefined; }
  };
  let count = 0;
  const leave = (name: string, value: unknown): void => { count += 1; folder.results.push({ kind: 'file', name: outName(name, count, 'json'), bytes: new TextEncoder().encode(JSON.stringify({ is: 'value', value, ...(mayStandIn() ? { mayStandIn: true as const } : {}) } satisfies KeptSaid)) }); };

  const owns = await valueOf(OWN_KEPT), given = (): readonly string[] => words((namesOf(front).files as { readonly photos?: unknown } | undefined)?.photos);
  /** What code measured of the photo that a line is of. Where nobody did, reading it says so. */
  const ownFor = (photo: unknown, called: string): unknown => {
    let file: string | null = null;
    if (photo instanceof Work) { try { file = photo.source.name(); } catch { /* Of several photos, and nobody said which. */ } } else if (isRecord(photo) && 'data' in photo && 'width' in photo) file = fileOf(photo as unknown as Picture);
    file ??= given().length === 1 ? given()[0]! : null;
    const own = file !== null && isRecord(owns) ? owns[file] : undefined;
    return isRecord(own) ? own : new Proxy({}, { get: (_, key) => { if (typeof key === 'symbol' || ASKED.has(key)) return undefined; throw new Error(`${called} reads own.${key}, and nobody measured ${file === null ? 'which photo it runs on' : `“${file}”`} for it: give it one photo, ${called}(open('a.jpg')).`); } });
  };

  /** A recipe from its text, as the next program will have it: with what code measured of each photo as `own`. */
  const callOf = (name: string, one: BoxRecipe): RecipeCall => (photo = namesOf(one.front).photo, knobs = undefined) => {
    const now = withKnobs(one.knobs, knobs), names = namesOf(one.front), called = `recipes['${name}']`;
    let line: unknown;
    try { line = new makeFunction(...Object.keys(names), 'own', `"use strict"; return (${one.program}\n);`)(...Object.values(names), ownFor(photo, called)); } catch (error) { throw new Error(`${called} cannot be read as a line: ${(error as Error).message}`, { cause: error }); }
    try { return (line as (photo: unknown, knobs: Knobs) => unknown)(photo, now); } catch (error) { throw error instanceof ReferenceError ? new Error(`${called}: ${error.message} in it. A recipe is kept as its text alone, so what it needs stands in the line itself or is a knob.`, { cause: error }) : error; }
  };
  const kept = new Map<string, RecipeCall>();
  for (const file of folder.names) {
    if (!file.startsWith(`${KEPT}${RECIPE_KEPT}`) || !file.endsWith('.json')) continue;
    const name = file.slice(KEPT.length + RECIPE_KEPT.length, -5), one = boxRecipeIn(await valueOf(`${RECIPE_KEPT}${name}`));
    try { lineRecipeName(name); } catch { continue; }
    if (one) kept.set(name, callOf(name, one));
  }
  // A kept name is a key here and nothing else: no name of the kit and nothing that every record has can be reached or hidden by it. Only `recipe` adds to them.
  const all = Object.assign(Object.create(null) as Record<string, RecipeCall>, Object.fromEntries(kept)), no = (): false => false;
  const recipes = new Proxy(all, { set: no, defineProperty: no, deleteProperty: no, setPrototypeOf: no, preventExtensions: no, get: (own, name) => { if (typeof name === 'symbol' || Object.hasOwn(own, name) || ASKED.has(name)) return own[name as string]; throw new Error(`No recipe is kept as “${name}”. Kept are: ${quoted(Object.keys(own))}.`); } });

  const recipe: RecipeNames['recipe'] = (name, line, defaults) => {
    const named = lineRecipeName(name);
    if (named in namesOf(front)) throw new Error(`“${named}” is a name of the kit already: a recipe takes a name of its own, like “${named}-set”.`);
    if (typeof line !== 'function') throw new Error("recipe(name, line, knobs) takes the line as a function of the photo and its knobs: recipe('white-4x5', (photo, knobs) => photo.find('the mug', own.box).ground(knobs.ground), {ground: '#ffffff'}).");
    if (front === 4 && Object.prototype.toString.call(line) === '[object AsyncFunction]') throw new Error(`recipe('${named}', …): a recipe is one line of the photo and no async function, for nobody waits for one and nothing of it would be saved. Write it without async and await: recipe('${named}', (photo, knobs) => photo.find('the mug', own.box).background(knobs.ground), {ground: '#ffffff'}). What needs code of your own goes into the line: .own((picture, mask) => picture).`);
    const knobs = knobsOf(defaults), noted: BoxRecipe = { program: recipeFunction(Function.prototype.toString.call(line)), knobs, front };
    leave(`${RECIPE_KEPT}${named}`, noted);
    // By its name it is found in this program, too, as `photos.each('white-4x5')`; one of that name from before gives way, as it will for the next program.
    all[named] = callOf(named, noted);
    return (photo = namesOf(front).photo, now = undefined) => (line as (photo: unknown, knobs: Knobs) => unknown)(photo, withKnobs(knobs, now));
  };

  const told = projectIn(await valueOf(PROJECT_KEPT)), brandSaid = await valueOf(BRAND_KEPT), learned = new Map<string, unknown>();
  const project: ProjectName | undefined = told ? Object.freeze({
    note: frozen(told.note),
    get groups() { const open = namesOf(front).open as (name: string) => unknown; return told.groups.map(({ name, photos }) => ({ name, photos: photos.map((one) => open(one)) })); },
    learn: (key: string, what: unknown) => {
      const value = learnedValue(key, what);
      learnedWith(told.note.learned, [...learned, [key, value]]);
      learned.set(key, value); leave(`${LEARNED_KEPT}${key}`, value);
    },
  }) : undefined;
  const brand: Brand | undefined = isRecord(brandSaid) ? frozen({ colors: words(brandSaid.colors), fonts: words(brandSaid.fonts), ...(typeof brandSaid.logo === 'string' ? { logo: brandSaid.logo } : {}) }) : undefined;
  return { recipe, recipes, project, brand };
}
