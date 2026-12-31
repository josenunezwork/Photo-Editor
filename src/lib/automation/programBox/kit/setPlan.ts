/**
 * What a set verb hands out of the box. A few photos are done at once, in the box their program was written for. Of more, the box only
 * notes the stages and the names, and the host carries them out photo by photo (askSet/runPlan.ts), each alone in a box where the
 * very same words run at once. The types that the set in the box and the host around it share stand here, below both.
 */
import type { CountedAs } from '@/lib/automation/programBox/seenUnit';
import { isRecord } from '@/lib/guards';

import type { KitResult } from './folder';
import type { Picture } from './pictures';

/** Files of the host among the given ones, which only the kit reads. No name that a person's file has begins so. */
export const PLAN = '~plan/', PLAN_FILE = `${PLAN}set.json`, TABLE_FILE = `${PLAN}table.json`;
export const isPlanName = (name: string): boolean => name.startsWith(PLAN);
/** So many photos one box works on at once; more are a plan. */
export const MOST_AT_ONCE = 8;
/** A function leaves the box as its text, so long at most. */
export const MOST_LETTERS = 4000;
/** The program of one photo, all its stages together: a box takes no longer one (`programBytes`, programBox.ts). */
const MOST_PROGRAM = 250_000;

/** One photo as a program is told of it. What needs the mask of its thing is null until that is there. */
export interface ToldRow {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  /** Around the thing: left, top, right, bottom, as every place in a line. */
  readonly box: readonly [number, number, number, number] | null;
  /** The share of the photo's width or height that the thing takes, whichever is larger. */
  readonly fills: number | null;
  /** The share of the photo's height at which the thing stands. */
  readonly foot: number | null;
  /** '#rrggbb' around the thing; before it is cut out, the color all around the edge of the photo. */
  readonly ground: string | null;
  /** Both 0 to 1. */
  readonly brightness: number;
  readonly sharpness: number;
  readonly colors: readonly { readonly name: string; readonly color: string; readonly share: number }[];
  /** Of the photo, never of the thing: code does not know a ring from a mug. */
  readonly kind: 'plain' | 'soft' | 'scene' | 'writing' | 'nothing' | null;
}

export type SetTrait = 'size' | 'foot' | 'middle' | 'ground' | 'shadow' | 'side' | 'tint';
/** The middle of what makes a set, and the size in pixels that most of its photos have. */
export interface SetUsual { readonly size: number; readonly foot: number; readonly center: number; readonly middle: number; readonly ground: readonly [number, number, number]; readonly shadow: number; readonly side: number; readonly tint: { readonly warm: number; readonly green: number }; readonly width: number; readonly height: number }
/** `off`: by how many steps that a person sees side by side this photo is off the usual; over 1 it stands out. `words`: what stands out, the worst first. */
export interface SetStep { readonly off: Readonly<Record<SetTrait, number>>; readonly isOddSize: boolean; readonly words: readonly { readonly trait: SetTrait; readonly words: string }[] }
export interface SetSteps { readonly usual: SetUsual; /** In the order asked; null where no thing was found. */ readonly each: readonly (SetStep | null)[] }
/** Photos that need the same work, the largest group first, with the two on which a line is tried; and the odd ones with why. */
export interface SetGroups { readonly groups: readonly { readonly letter: string; readonly names: readonly string[]; readonly middle: string; readonly hardest: string; readonly hard: string; readonly words: string }[]; readonly odd: readonly { readonly name: string; readonly why: string }[] }
/** What the host knows of a set before its program runs: the file `TABLE_FILE`. `steps` and `groups` are of all its photos together. */
export interface SetTable { readonly rows: readonly ToldRow[]; readonly steps: SetSteps | null; readonly groups: SetGroups | null; readonly mostLarger: number; /** How the boxes of its rows are counted (seenUnit.ts); 3 without a word. */ readonly counted?: CountedAs }

type Plain = null | boolean | number | string | readonly Plain[] | { readonly [key: string]: Plain };
/** What a set verb asks of its kit. */
export type SetAsk<L, Row = ToldRow> =
  | { readonly verb: 'same'; readonly target: unknown }
  | { readonly verb: 'each'; readonly work: (one: L, n: number, row: Row) => unknown }
  | { readonly verb: 'check'; readonly rules: unknown }
  | { readonly verb: 'save'; readonly how: Readonly<Record<string, unknown>> };
/** The same as it leaves the box: plain values, and a function as its text. */
export type SetStage =
  | { readonly verb: 'same'; readonly target: Plain }
  | { readonly verb: 'each'; readonly work: string }
  | { readonly verb: 'check'; readonly rules: Plain }
  | { readonly verb: 'save'; readonly how: Plain; /** A function of a row and its number that gives the name of its file. */ readonly name?: string };
/** `after`: the stage whose results these go on from; null for the photos themselves. `photos`: each with its number in the set that the verb was said of. */
export type PlanStage = SetStage & { readonly after: number | null; readonly photos: readonly (readonly [name: string, n: number])[] };
export interface SetPlan { readonly is: 'creative-gates-set-plan'; readonly version: 1; readonly stages: readonly PlanStage[] }

/** The kit that a set of photos is made with, as the plan and the host expect it. */
export interface SetKit<L, Row = ToldRow> {
  factsOf(one: L): Promise<Row>;
  thumbOf(one: L): Promise<Picture>;
  stepsOf(lines: readonly L[]): Promise<SetSteps>;
  groupsOf(lines: readonly L[]): Promise<SetGroups>;
  /** A thing that would be enlarged more than so many times is named and not made. */
  readonly mostLarger: number;
  /** The one door of `same`, `each`, `check` and `save`: the lines that go on from it. */
  plan(stage: SetAsk<L, Row>, lines: readonly L[]): readonly L[];
}

const isPlain = (value: unknown, deep = 0): value is Plain => value === null || typeof value === 'boolean' || typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))
  || (deep < 12 && Array.isArray(value) && value.every((one) => isPlain(one, deep + 1)))
  || (deep < 12 && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype && Object.values(value).every((one) => one === undefined || isPlain(one, deep + 1)));
const plainOf = (value: unknown, verb: string): Plain => {
  if (!isPlain(value)) throw new Error(`${verb} takes plain values here: numbers, words, colors and lists of them. So many photos are made one by one after this program, and nothing else can be handed on to them.`);
  return value;
};
const IS_WRITTEN = /^(?:async\b\s*)?(?:function\b|\(|[\p{L}_$][\p{L}\p{N}_$]*\s*=>)/u;
/** A function as it was written. One that is not written in place has no text that could run again. */
function textOf(work: unknown, verb: string): string {
  const text = typeof work === 'function' ? Function.prototype.toString.call(work) : '';
  if (!IS_WRITTEN.test(text) || text.includes('[native code]')) throw new Error(`${verb} takes a function written in place: photos.${verb === 'each' ? 'each((one) => one.light(0.2))' : "save({name: (row, n) => 'photo-' + n})"}.`);
  if (text.length > MOST_LETTERS) throw new Error(`The function of ${verb} is ${text.length.toString()} letters long, and ${MOST_LETTERS.toString()} are the most that is handed on to each photo.`);
  return text;
}

const isLater = (value: unknown): value is PromiseLike<unknown> => typeof value === 'object' && value !== null && 'then' in value && typeof value.then === 'function';
/** A verb as it is noted. What can be refused is refused where it is written, and not when the program has ended; only a value that is still being reckoned is waited for. */
function stageOf<L, Row>(ask: SetAsk<L, Row>): SetStage | Promise<SetStage> {
  if (ask.verb === 'each') return { verb: 'each', work: textOf(ask.work, 'each') };
  if (ask.verb === 'save') { const { name, ...how } = ask.how, isWork = typeof name === 'function'; return { verb: 'save', how: plainOf(isWork ? how : ask.how, 'save'), ...(isWork ? { name: textOf(name, 'save') } : {}) }; }
  const { verb } = ask, value = ask.verb === 'same' ? ask.target : ask.rules, made = (plain: unknown): SetStage => (verb === 'same' ? { verb, target: plainOf(plain, verb) } : { verb, rules: plainOf(plain, verb) });
  return isLater(value) ? Promise.resolve(value).then(made) : made(value);
}

interface Noted { readonly after: number | null; readonly photos: (readonly [string, number])[]; readonly stage: Promise<SetStage> }
export interface PlanDoor<L, Row = ToldRow> {
  readonly plan: SetKit<L, Row>['plan'];
  /** What was noted, asked when the program has ended; null where everything was done in this box. */
  readonly noted: () => Promise<SetPlan | null>;
}
/** `count`: all photos of this program. `here`: does a stage at once, on the lines of this box. */
export function planDoor<L extends object, Row = ToldRow>({ count, here, nameOf }: { readonly count: number; readonly nameOf: (line: L) => string; readonly here: SetKit<L, Row>['plan'] }): PlanDoor<L, Row> {
  const stages: Noted[] = [], made = new WeakMap<object, { readonly name: string; readonly stage: number }>();
  /** Stands for what a stage will make of one photo. Nothing is there yet, so every use of it but a further verb of the set is refused. */
  const notYet = (name: string, stage: number): L => {
    const one = new Proxy({}, { get: (_, key) => { if (typeof key === 'symbol' || key === 'then') return undefined; throw new Error(`These are ${count.toString()} photos, and more than ${MOST_AT_ONCE.toString()} are made one by one after this program, so “${name}” is not made yet and has no “${key}”. Say what is to be done with each of them in the set's own words: photos.each((one) => one.${key}(…)).`); } }) as L;
    made.set(one, { name, stage });
    return one;
  };
  return {
    plan(ask, lines) {
      if (count <= MOST_AT_ONCE) return here(ask, lines);
      const stage = Promise.resolve(stageOf(ask)), byAfter = new Map<number | null, Noted>();
      stage.catch(() => undefined);
      return lines.map((line, n) => {
        const before = made.get(line), name = before?.name ?? nameOf(line), after = before?.stage ?? null, own = byAfter.get(after) ?? { after, photos: [], stage };
        if (!byAfter.has(after)) { byAfter.set(after, own); stages.push(own); }
        if (own.photos.some(([other]) => other === name)) throw new Error(`“${name}” stands twice in this set: each photo goes through a step once.`);
        own.photos.push([name, n]);
        return notYet(name, stages.indexOf(own));
      });
    },
    noted: async () => (stages.length ? { is: 'creative-gates-set-plan', version: 1, stages: await Promise.all(stages.map(async ({ after, photos, stage }) => ({ ...await stage, after, photos }))) } : null),
  };
}

export const planResult = (plan: SetPlan): KitResult => ({ kind: 'file', name: PLAN_FILE, bytes: new TextEncoder().encode(JSON.stringify(plan)) });

/** It stays in the folder of the photos, wherever that is. */
const isInFolder = (name: string): boolean => !name.includes('\\') && name.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MOST_LETTERS;
function stageIn(said: unknown, n: number): PlanStage | null {
  if (!isRecord(said) || !Array.isArray(said.photos) || !(said.after === null || (Number.isInteger(said.after) && (said.after as number) >= 0 && (said.after as number) < n))) return null;
  const photos = (said.photos as readonly unknown[]).flatMap((one): [string, number][] => (Array.isArray(one) && one.length === 2 && typeof one[0] === 'string' && isInFolder(one[0]) && Number.isInteger(one[1]) && (one[1] as number) >= 0 ? [[one[0], one[1] as number]] : []));
  if (!photos.length || photos.length !== said.photos.length || new Set(photos.map(([name]) => name)).size !== photos.length) return null;
  const rest = { after: said.after as number | null, photos };
  if (said.verb === 'same' && isPlain(said.target)) return { verb: 'same', target: said.target, ...rest };
  if (said.verb === 'each' && isText(said.work)) return { verb: 'each', work: said.work, ...rest };
  if (said.verb === 'check' && isPlain(said.rules)) return { verb: 'check', rules: said.rules, ...rest };
  if (said.verb === 'save' && isPlain(said.how) && (said.name === undefined || isText(said.name))) return { verb: 'save', how: said.how, ...(said.name === undefined ? {} : { name: said.name }), ...rest };
  return null;
}
/** Whether the program of every photo (`programFor`) stays short enough for a box, reckoned without writing one: a chain is written out anew for each of its ends. */
function areShort(stages: readonly PlanStage[]): boolean {
  const lengths: number[] = [], all = new Map<string, number>(), goesOn = new Set<string>();
  for (const { after, photos, ...stage } of stages) {
    const before = after === null ? 0 : lengths[after]!, length = before + JSON.stringify(stage).length;
    lengths.push(length);
    for (const [name] of photos) {
      const key = `${String(after)} ${name}`, sum = (all.get(name) ?? 0) + length - (goesOn.has(key) ? 0 : before);
      if (sum > MOST_PROGRAM) return false;
      goesOn.add(key); all.set(name, sum);
    }
  }
  return true;
}
/** A plan as the host reads it. A program wrote it, so nothing in it counts unchecked: one stage that cannot be read refuses all of it, and so does a photo that is not among `given`. */
export function planIn(text: string, given?: readonly string[]): SetPlan | null {
  let said: unknown;
  try { said = JSON.parse(text); } catch { return null; }
  if (!isRecord(said) || said.is !== 'creative-gates-set-plan' || said.version !== 1 || !Array.isArray(said.stages) || !said.stages.length) return null;
  const stages = (said.stages as readonly unknown[]).map(stageIn);
  if (!stages.every((one): one is PlanStage => one !== null)) return null;
  const known = given && new Set(given);
  if ((known && !stages.every(({ photos }) => photos.every(([name]) => known.has(name)))) || !areShort(stages)) return null;
  // A stage goes on only from what the stage before it made of the same photo.
  const inStage = stages.map(({ photos }) => new Set(photos.map(([name]) => name)));
  return stages.every(({ after, photos }) => after === null || photos.every(([name]) => inStage[after]!.has(name))) ? { is: 'creative-gates-set-plan', version: 1, stages } : null;
}
/** The plan among what a program gave back, and everything else: the plan is no file for a person. */
export function planAmong<Result extends { readonly kind: string; readonly bytes: Uint8Array }>(results: readonly Result[], given?: readonly string[]): { readonly plan: SetPlan | null; readonly others: readonly Result[] } {
  const isOne = (one: Result): boolean => one.kind === 'file' && 'name' in one && one.name === PLAN_FILE, own = results.find(isOne);
  return { plan: own ? planIn(new TextDecoder().decode(own.bytes), given) : null, others: results.filter((one) => !isOne(one)) };
}
export const photosIn = ({ stages }: SetPlan): string[] => [...new Set(stages.flatMap(({ photos }) => photos.map(([name]) => name)))];

/** The rules that this photo is to be held against once it is made. */
export const rulesFor = ({ stages }: SetPlan, name: string): unknown[] => stages.flatMap((stage) => (stage.verb === 'check' && stage.photos.some(([own]) => own === name) ? [stage.rules] : []));
/** The plan as the program of one photo; '' where it is only checked, which is the host's to do (askSet/runPlan.ts). The program is written for a box that holds this photo alone: there `photos` is a set of one, and its number is the one it had among all. */
export function programFor({ stages }: SetPlan, name: string): string {
  const numberIn = (stage: number): string | null => stages[stage]!.photos.find(([own]) => own === name)?.[1].toString() ?? null, mine = stages.flatMap(({ verb }, n) => (verb === 'check' || numberIn(n) === null ? [] : [n]));
  /** What a stage goes on from: a check makes nothing. */
  const before = (n: number): number | null => { let at = stages[n]!.after; while (at !== null && stages[at]!.verb === 'check') at = stages[at]!.after; return at; };
  const call = (n: number): string => {
    const stage = stages[n]!, at = numberIn(n)!;
    if (stage.verb === 'same') return `.same(${JSON.stringify(stage.target)})`;
    if (stage.verb === 'each') return `.each((one, n, row) => (${stage.work})(one, ${at}, row))`;
    if (stage.verb === 'check') return '';
    return `.save(${stage.name === undefined ? JSON.stringify(stage.how) : `{...${JSON.stringify(stage.how)}, name: (row, n) => (${stage.name})(row, ${at})}`})`;
  };
  const chain = (end: number): string => { const calls: string[] = []; for (let n: number | null = end; n !== null; n = before(n)) calls.push(call(n)); return `photos${calls.reverse().join('')}`; }, goOn = new Set(mine.map(before));
  // What no later stage goes on from is what the photo comes to.
  return mine.filter((n) => !goOn.has(n)).map((n) => `${chain(n)};`).join('\n');
}

const COUNTED: ReadonlySet<unknown> = new Set<CountedAs>([3, 4, 'own', 'recipe 3', 'recipe 4']);
const isRow = (one: unknown): one is ToldRow => isRecord(one) && typeof one.name === 'string' && typeof one.width === 'number' && typeof one.height === 'number' && typeof one.brightness === 'number' && typeof one.sharpness === 'number' && Array.isArray(one.colors);
/** The table as the kit reads it; null where it is not the host's. */
export function tableIn(bytes: Uint8Array): SetTable | null {
  let said: unknown;
  try { said = JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; }
  if (!isRecord(said) || said.is !== 'creative-gates-set-table' || said.version !== 1 || !Array.isArray(said.rows) || !said.rows.every(isRow) || typeof said.mostLarger !== 'number') return null;
  return { rows: said.rows, steps: isRecord(said.steps) ? said.steps as unknown as SetSteps : null, groups: isRecord(said.groups) ? said.groups as unknown as SetGroups : null, mostLarger: said.mostLarger, ...(COUNTED.has(said.counted) ? { counted: said.counted as CountedAs } : {}) };
}
export const tableBytes = (table: SetTable): Uint8Array<ArrayBuffer> => new TextEncoder().encode(JSON.stringify({ is: 'creative-gates-set-table', version: 1, ...table }));
