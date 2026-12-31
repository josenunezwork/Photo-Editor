/**
 * What is not there yet, under front 4: a line, a find, what was kept, and whatever a command is still making. A command that is handed one waits
 * for it by itself, so nobody has to write `await`; and what was read ahead of the program is there at once, for the program's own code, too.
 */
import type { PixelKit } from '@/lib/automation/programBox/pixelKit/pixelKit';

import { Found } from './found';
import { measuringAll } from './lineSeen';
import { Mask } from './maskOf';

/** What a command wants in a place: a picture, or a mask. */
export type Slot = 'cover' | 'picture';
/** What is there already of something that has to be waited for otherwise. */
type There = Readonly<Record<Slot, () => unknown>>;
const THERE = new WeakMap<object, There>();
export function isThere<T extends object>(one: T, there: There): T { THERE.set(one, there); return one; }

/** The same of a value: itself, where nothing is known of it. */
export const nowOf = (value: unknown, slot: Slot): unknown => (isObject(value) ? THERE.get(value)?.[slot]() ?? value : value);

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null;
/** A name of something that stands for another: its tools work on that one itself. */
export const ownOf = (from: object, name: PropertyKey): unknown => { const value = Reflect.get(from, name, from) as unknown; return typeof value === 'function' ? (value as (...given: unknown[]) => unknown).bind(from) : value; };
/** A promise as a program gets it: what is known of it already can be asked of it, and else it says how it is waited for. */
export function soon<T>(work: Promise<T>, write: string, there?: T): Promise<T> {
  const made = new Proxy(work, {
    get(target, name) {
      const own = ownOf(target, name);
      if (typeof own === 'function' || typeof name === 'symbol' || name === 'toJSON') return own;
      if (isObject(there) && name in there) return ownOf(there, name);
      throw new Error(`Reading takes a moment: write “${write}”.`);
    },
  });
  return there === undefined ? made : isThere(made, { cover: () => there, picture: () => there });
}

/** The typical color along the edges of a picture: a color wherever one goes, with `color` and `even` beside it. */
export class EdgeColor extends String {
  constructor(readonly color: string, readonly even: number) { super(color); }
}
/** A color as its plain text. */
export const plainColor = (value: unknown): unknown => (value instanceof String ? value.valueOf() : value);

/** A line, as far as this file has to know it. */
interface Waiting { readonly forCode: (slot: Slot) => Promise<unknown> }
const isLine = (value: object): value is Waiting => 'forCode' in value;
/** Something that has to be waited for; no command is ever handed one. */
class Later { constructor(readonly work: Promise<unknown>) {} }
const isPlain = (value: object): boolean => { const kind = Object.getPrototypeOf(value) as unknown; return kind === Object.prototype || kind === null; };
/** Options that hold a picture and no place in one. */
const PICTURES: ReadonlySet<string> = new Set(['picture', 'image', 'photo', 'texture', 'paper', 'coarse', 'fine', 'ground', 'top', 'see']);
/** What a command was given, as it is now. A list or options in which nothing changes stay the very same ones: what is known of a measured box hangs on it. */
function settled(value: unknown, slot: Slot, deep = 2): unknown {
  if (!isObject(value) || ArrayBuffer.isView(value) || value instanceof Mask) return value;
  if (value instanceof String) return value.valueOf();
  const there = THERE.get(value);
  if (there) return there[slot]();
  if (value instanceof Found) return new Later(slot === 'cover' ? value.mask : value.cut());
  if (isLine(value)) return new Later(value.forCode(slot));
  if (typeof (value as { readonly then?: unknown }).then === 'function') return new Later(Promise.resolve(value));
  if (!deep || 'data' in value) return value;
  if (Array.isArray(value)) {
    if (!value.some(isObject)) return value;
    const all = value.map((one) => settled(one, slot, deep - 1));
    return all.some((one) => one instanceof Later) ? new Later(Promise.all(all.map(waited))) : all.some((one, n) => one !== value[n]) ? all : value;
  }
  if (!isPlain(value)) return value;
  const all = Object.entries(value).map(([name, one]) => [name, settled(one, PICTURES.has(name) ? 'picture' : 'cover', deep - 1)] as const);
  if (all.some(([, one]) => one instanceof Later)) return new Later(Promise.all(all.map(async ([name, one]) => [name, await waited(one)] as const)).then((now) => Object.fromEntries(now)));
  return all.some(([name, one]) => one !== (value as Record<string, unknown>)[name]) ? Object.fromEntries(all) : value;
}
const waited = (one: unknown): unknown => (one instanceof Later ? one.work : one);

type Awaiting = <T>(work: Promise<T>, call: string) => Promise<T>;
type Command = (...given: unknown[]) => unknown;
/** A command that waits by itself for what it is handed: it answers at once where all of it is there, and else gives a promise, which goes on in the same way. */
export function patient(command: Command, called: string, awaited: Awaiting, slotOf: (at: number) => Slot = () => 'picture'): Command {
  const itself: Command = (...all) => {
    const given = all.map((one, at) => settled(one, slotOf(at)));
    return given.some((one) => one instanceof Later) ? awaited(Promise.all(given.map(waited)).then((now) => itself(...now)), called) : command(...given);
  };
  return itself;
}

/** Of the deep floor: what takes masks alone, what takes one first (`invert` of a whole photo is still its negative, for that one has no mask), and what takes a second picture. In every other place behind the first one a mask is meant. */
const ALL_COVERS: ReadonlySet<string> = new Set(['union', 'intersect', 'subtract']);
const FIRST_COVER: ReadonlySet<string> = new Set(['bounds', 'count', 'coverage', 'components', 'grow', 'shrink', 'soften', 'close', 'fillHoles', 'biggest', 'centroid', 'symmetry', 'longAxis', 'invert']);
const SECOND_PICTURE: ReadonlySet<string> = new Set(['composite', 'multiply', 'screen', 'difference', 'same', 'alike', 'joinDetail', 'warp', 'unwarp']);
const slotIn = (first: string) => (at: number): Slot => (ALL_COVERS.has(first) || (at === 0 ? FIRST_COVER.has(first) : !(at === 1 && SECOND_PICTURE.has(first)) && first !== 'multiply' && first !== 'screen') ? 'cover' : 'picture');
/** How far a rim fades out where nobody says it: what `feather()` of a line has, in the pixels of the mask. */
const softOf = (mask: unknown): number => { const { height = 0, width = 0 } = isObject(mask) ? mask as { readonly width?: number; readonly height?: number } : {}; return Math.max(1, Math.round(Math.max(width, height) * SOFT_SHARE)); }, SOFT_SHARE = 0.004;
/** `px` under front 4: each of its functions waits for what it is handed, knows its boxes on a line (lineSeen.ts), and the color of an edge is a color. */
export function patientPixels(kit: PixelKit, awaited: Awaiting): PixelKit {
  const measured = measuringAll(kit), all = Object.create(null) as Record<string, unknown>, own = Object.entries(Object.getOwnPropertyDescriptors(kit)), firsts = new Map<unknown, string>(own.filter(([, { enumerable }]) => enumerable).map(([name, { value }]) => [value, name]));
  for (const [name, { enumerable, value }] of own) {
    if (typeof value !== 'function') continue;
    const first = firsts.get(value) ?? name, plain = measured[name] as unknown as Command, command: Command = first !== 'soften' ? plain : (mask, by, ...more) => plain(mask, by ?? softOf(mask), ...more);
    Object.defineProperty(all, name, { enumerable, value: patient(first === 'borderColor' ? (...given) => { const { color, even } = command(...given) as { readonly color: string; readonly even: number }; return new EdgeColor(color, even); } : command, `px.${name}`, awaited, slotIn(first)) });
  }
  return new Proxy(Object.freeze(all), { get: (its, name) => (Object.hasOwn(its, name) ? its[name as string] : Reflect.get(kit, name, kit) as unknown) }) as unknown as PixelKit;
}

/** What a step was given may be on its way still: a promise that is no line. */
const isAway = (value: unknown): boolean => isObject(value) && !(value instanceof Found) && !isLine(value) && !THERE.has(value) && !(value instanceof Mask) && !ArrayBuffer.isView(value) && typeof (value as { readonly then?: unknown }).then === 'function';
/** Steps whose first word is a color, and options that hold one: there three numbers are one, as `px` gives and takes them. */
export const COLOR_FIRST: ReadonlySet<string> = new Set(['color', 'ground', 'outline', 'glow', 'part']);
const COLORS: ReadonlySet<string> = new Set(['color', 'ground']), BYTE = 255;
export const inHex = (value: unknown): unknown => (Array.isArray(value) && value.length === 3 && value.every((one) => typeof one === 'number' && one >= 0 && one <= BYTE) ? `#${(value as number[]).map((one) => Math.round(one).toString(16).padStart(2, '0')).join('')}` : value);
/** For a step of a line: what is there already stands in place of its promise, and a color is its text. Lines stay lines, for a step knows more of them. */
export function atOnce(value: unknown, deep = 1): unknown {
  if (!isObject(value) || ArrayBuffer.isView(value) || value instanceof Mask || value instanceof Found || isLine(value)) return value;
  if (value instanceof String) return value.valueOf();
  const there = THERE.get(value);
  if (there) return there.cover();
  if (!deep || 'data' in value || (!Array.isArray(value) && !isPlain(value))) return value;
  if (Array.isArray(value)) { const all = value.map((one) => atOnce(one, deep - 1)); return all.some((one, n) => one !== value[n]) ? all : value; }
  const all = Object.entries(value).map(([name, one]) => [name, atOnce(COLORS.has(name) ? inHex(one) : one, deep - 1)] as const);
  return all.some(([name, one]) => one !== (value as Record<string, unknown>)[name]) ? Object.fromEntries(all) : value;
}
export const isOnItsWay = (value: unknown): boolean => isAway(value) || (Array.isArray(value) ? value.some(isAway) : isObject(value) && isPlain(value) && !('data' in value) && Object.values(value).some(isAway));
/** The same when all of it has come. Lines in it stay lines, which `await` would make pictures of; so nothing goes in here but what is on its way. */
export async function arrived(value: unknown): Promise<unknown> {
  if (isAway(value)) return plainColor(await value);
  const all: (readonly [name: string, one: unknown])[] = [];
  for (const [name, one] of Object.entries(value as object) as [string, unknown][]) all.push([name, isAway(one) ? plainColor(await one) : one]);
  return Array.isArray(value) ? all.map(([, one]) => one) : Object.fromEntries(all);
}
